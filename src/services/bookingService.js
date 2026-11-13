// USE CASES for bookings: book, pay, cancel. No HTTP in this file.
// The repository and the payment gateway are handed in, not imported.

const { randomBytes } = require("node:crypto");
const { DomainError } = require("../errors");
const { assertTransition } = require("../bookingStateMachine");
const { bookingView, myBookingView } = require("./views");
const { requireObject } = require("./eventService");

function randomReference() {
  return `BK-${randomBytes(5).toString("hex").toUpperCase()}`;
}

function createBookingService({ repository, paymentGateway, generateReference = randomReference }) {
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

  return {
    // S13: one booking, only for its owner.
    async getBooking(userId, reference) {
      const { event, booking } = await loadOwnedBooking(userId, reference);
      return myBookingView(event, booking);
    },

    // S13: only MY bookings, newest first.
    async listMyBookings(userId) {
      const found = await repository.listBookingsByOwner(userId);
      return found.map(({ event, booking }) => myBookingView(event, booking));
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
      // 2. take the seats. The repository does this atomically and throws
      //    SOLD_OUT if someone else got them first. Never check seats here:
      //    this copy of the event may already be out of date.
      await repository.createBooking(event, booking);
      return bookingView(event, booking);
    },

    // S07: pay with a mock payment token.
    async payBooking(userId, reference, input) {
      const { event, booking } = await loadOwnedBooking(userId, reference);
      const { paymentToken } = requireObject(input);
      if (typeof paymentToken !== "string" || paymentToken === "") {
        throw new DomainError("VALIDATION");
      }

      // Ask the state machine BEFORE charging. A cancelled booking, or one that
      // is already paid, is refused here, so the card is never charged for it.
      assertTransition(booking.status, "PAID");

      const result = await paymentGateway.charge({
        amountKobo: booking.totalKobo,
        reference: booking.reference,
        token: paymentToken,
      });
      if (!result.ok) throw new DomainError("PAYMENT_DECLINED", { reason: result.reason });

      // Compare-and-set: it only works if the booking is still PENDING.
      const paid = await repository.changeBookingStatus(event, booking, "PAID");
      return bookingView(event, paid);
    },

    // Unpaid bookings only for now. Refunds for paid bookings come later.
    async cancelBooking(userId, reference) {
      const { event, booking } = await loadOwnedBooking(userId, reference);
      if (booking.status === "CANCELLED") throw new DomainError("ALREADY_CANCELLED");
      if (booking.status === "PAID") throw new DomainError("INVALID_STATE");
      // The repository gives the seats back, exactly once, and the state
      // machine refuses illegal moves (for example a refunded booking).
      const cancelled = await repository.cancelBooking(event, booking);
      return bookingView(event, cancelled);
    },
  };
}

module.exports = { createBookingService };
