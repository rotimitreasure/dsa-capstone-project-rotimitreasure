// USE CASES for bookings: book, pay, cancel (with a refund), and read.
// No HTTP in this file. The repository, the payment gateway and the clock are
// handed in, not imported, so tests can swap them.

const { randomBytes } = require("node:crypto");
const { DomainError } = require("../errors");
const { assertTransition } = require("../bookingStateMachine");
const { bookingView, myBookingView } = require("./views");
const { requireObject } = require("./eventService");
const { calculateRefund } = require("../refundPolicy");
const { signTicket } = require("../lib/ticketToken");
const { createClock } = require("../lib/clock");

function randomReference() {
  return `BK-${randomBytes(5).toString("hex").toUpperCase()}`;
}

function createBookingService({
  repository,
  paymentGateway,
  generateReference = randomReference,
  clock = createClock(),
  holdSeconds = 600, // how long an unpaid booking keeps its seats
  ticketSecret = null, // signs the QR code; without it no ticket code is made
}) {
  async function freshReference() {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const reference = generateReference();
      if (!(await repository.findBookingByReference(reference))) return reference;
    }
    throw new Error("could not create a unique booking reference"); // astronomically unlikely
  }

  // A booking can only be read, paid or cancelled by the person who made it.
  // Someone else's booking is FORBIDDEN (the user story says so). To hide that
  // the reference exists at all, change it to BOOKING_NOT_FOUND here: this is
  // the only place that decides.
  async function loadOwnedBooking(userId, reference) {
    const found = await repository.findBookingByReference(reference);
    if (!found) throw new DomainError("BOOKING_NOT_FOUND");
    if (found.booking.ownerId !== userId) throw new DomainError("FORBIDDEN");
    return found;
  }

  // The QR code is only made for a booking that is paid (or already used).
  function withTicket(view, booking) {
    if (!ticketSecret || (booking.status !== "PAID" && booking.status !== "CHECKED_IN")) return view;
    const issuedAt = Math.floor(clock.now().getTime() / 1000);
    return { ...view, ticketCode: signTicket({ reference: booking.reference, issuedAt }, ticketSecret) };
  }

  const mine = (event, booking) => withTicket(myBookingView(event, booking, clock.now()), booking);

  // An unpaid booking whose hold has run out is cancelled now (the maintenance
  // job does the same on a timer, this is for the person who is faster than it).
  async function expireIfDue(event, booking) {
    if (booking.status === "PENDING" && booking.expiresAt && new Date(booking.expiresAt) <= clock.now()) {
      try {
        await repository.cancelBooking(event, booking, { reason: "EXPIRED" });
      } catch (error) {
        if (error.code !== "ALREADY_CANCELLED" && error.code !== "INVALID_TRANSITION") throw error;
      }
      return true;
    }
    return false;
  }

  return {
    // S13: one booking, only for its owner.
    async getBooking(userId, reference) {
      const { event, booking } = await loadOwnedBooking(userId, reference);
      return mine(event, booking);
    },

    // S13: only MY bookings, newest first.
    async listMyBookings(userId) {
      const found = await repository.listBookingsByOwner(userId);
      return found.map(({ event, booking }) => mine(event, booking));
    },

    // S06
    async createBooking(userId, input) {
      const { eventId, tierId, quantity } = requireObject(input);
      if (typeof eventId !== "string" || typeof tierId !== "string") {
        throw new DomainError("VALIDATION");
      }
      const event = await repository.getEvent(eventId);
      // A draft event does not exist for attendees.
      if (!event || event.status !== "PUBLISHED") throw new DomainError("NOT_FOUND");

      const reference = await freshReference();
      // 1. check the request and work out the price (no seats are taken here)
      const booking = event.prepareBooking(userId, tierId, quantity, reference, userId);
      booking.expiresAt = new Date(clock.now().getTime() + holdSeconds * 1000).toISOString();
      // 2. take the seats. The repository does this atomically and throws
      //    SOLD_OUT if someone else got them first. Never check seats here:
      //    this copy of the event may already be out of date.
      await repository.createBooking(event, booking);
      return bookingView(event, booking, clock.now());
    },

    // S07: pay with a mock payment token.
    async payBooking(userId, reference, input) {
      const { event, booking } = await loadOwnedBooking(userId, reference);
      const { paymentToken } = requireObject(input);
      if (typeof paymentToken !== "string" || paymentToken === "") {
        throw new DomainError("VALIDATION");
      }

      // S10: a booking whose hold has run out can never be paid.
      if (await expireIfDue(event, booking)) throw new DomainError("BOOKING_EXPIRED");
      if (booking.status === "CANCELLED" && booking.cancelReason === "EXPIRED") throw new DomainError("BOOKING_EXPIRED");

      // Ask the state machine BEFORE charging. A cancelled booking, or one that
      // is already paid, is refused here, so the card is never charged for it.
      assertTransition(booking.status, "PAID");

      const result = await paymentGateway.charge({
        amountKobo: booking.totalKobo,
        reference: booking.reference,
        token: paymentToken,
      });
      if (!result.ok) throw new DomainError("PAYMENT_DECLINED", { reason: result.reason });

      // Compare-and-set: it only works if the booking is still PENDING and its
      // hold has not run out. If it fails AFTER the card was charged, the money
      // goes straight back, so nobody pays for a booking they did not get.
      let paid;
      try {
        paid = await repository.changeBookingStatus(event, booking, "PAID");
      } catch (error) {
        await paymentGateway.refund({ reference: booking.reference, amountKobo: booking.totalKobo });
        const latest = await repository.findBookingByReference(booking.reference);
        if (latest?.booking.status === "CANCELLED" && latest.booking.cancelReason === "EXPIRED") {
          throw new DomainError("BOOKING_EXPIRED");
        }
        throw error;
      }
      return mine(event, paid);
    },

    // S09: what would cancelling give back? Shown BEFORE the person confirms.
    async refundPreview(userId, reference) {
      const { event, booking } = await loadOwnedBooking(userId, reference);
      if (booking.status === "CANCELLED" || booking.status === "REFUNDED") throw new DomainError("ALREADY_CANCELLED");
      if (booking.status === "CHECKED_IN") throw new DomainError("INVALID_STATE");
      if (booking.status === "PENDING") {
        return { reference, totalKobo: booking.totalKobo, percent: 100, refundKobo: 0, nothingPaid: true };
      }
      const { percent, refundCents } = calculateRefund({
        amountCents: booking.totalKobo, startsAt: event.startsAt, now: clock.now(),
      });
      return { reference, totalKobo: booking.totalKobo, percent, refundKobo: refundCents, nothingPaid: false };
    },

    // S09: an unpaid booking is simply cancelled; a paid one is refunded by the
    // policy. Either way the seats are released exactly once, and cancelling a
    // second time is refused.
    async cancelBooking(userId, reference) {
      const { event, booking } = await loadOwnedBooking(userId, reference);
      if (booking.status === "CANCELLED" || booking.status === "REFUNDED") throw new DomainError("ALREADY_CANCELLED");
      if (booking.status === "CHECKED_IN") throw new DomainError("INVALID_STATE");

      if (booking.status === "PENDING") {
        const cancelled = await repository.cancelBooking(event, booking);
        return mine(event, cancelled);
      }

      // PAID: work out the refund first (an event that has started throws EVENT_STARTED).
      const { refundCents } = calculateRefund({
        amountCents: booking.totalKobo, startsAt: event.startsAt, now: clock.now(),
      });
      // The compare-and-set in the repository is what makes this safe: two
      // cancels at once, and only one of them gets past it.
      const cancelled = await repository.refundBooking(event, booking, { refundKobo: refundCents });
      if (refundCents > 0) {
        const result = await paymentGateway.refund({ reference: booking.reference, amountKobo: refundCents });
        if (!result.ok) throw new DomainError("REFUND_FAILED", { reason: result.reason });
      }
      return mine(event, cancelled);
    },
  };
}

module.exports = { createBookingService };
