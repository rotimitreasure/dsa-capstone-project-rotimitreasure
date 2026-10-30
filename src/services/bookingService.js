// USE CASES for bookings: book, pay, cancel. No HTTP in this file.
// The repository and the payment gateway are handed in, not imported.

const { randomBytes } = require("node:crypto");
const { DomainError } = require("../errors");
const { assertTransition } = require("../bookingStateMachine");
const { bookingView } = require("./views");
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

  // A booking can only be used by the person who made it.
  async function loadOwnedBooking(userId, reference) {
    const found = await repository.findBookingByReference(reference);
    if (!found) throw new DomainError("BOOKING_NOT_FOUND");
    if (found.booking.ownerId !== userId) throw new DomainError("FORBIDDEN");
    return found;
  }

  return {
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
      const booking = event.book(userId, tierId, quantity, reference, userId);
      await repository.saveEvent(event);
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

      booking.moveTo("PAID");
      await repository.saveEvent(event);
      return bookingView(event, booking);
    },

    // Unpaid bookings only for now. Refunds for paid bookings come later.
    async cancelBooking(userId, reference) {
      const { event, booking } = await loadOwnedBooking(userId, reference);
      if (booking.status === "PAID") throw new DomainError("INVALID_STATE");
      event.cancelBooking(booking.reference); // frees the seats; the state machine decides first
      await repository.saveEvent(event);
      return bookingView(event, booking);
    },
  };
}

module.exports = { createBookingService };
