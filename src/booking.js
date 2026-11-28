const { assertTransition } = require("./bookingStateMachine");

class Booking {
  constructor(reference, attendeeName, tierId, quantity, totalKobo, ownerId = null) {
    this.reference = reference;
    this.attendeeName = attendeeName;
    this.tierId = tierId;
    this.quantity = quantity;
    this.totalKobo = totalKobo;
    this.ownerId = ownerId; // the user who made the booking: only they may pay or cancel it
    this.status = "PENDING";
    this.expiresAt = null; // an ISO time: an unpaid booking only holds its seats until then
    this.refundKobo = 0; // money handed back when it was cancelled
    this.checkedInAt = null; // when staff scanned it at the door
    this.cancelReason = null; // "USER" or "EXPIRED"
  }

  // Every status change goes through the state machine, so an illegal move
  // (for example paying a cancelled booking) throws INVALID_TRANSITION.
  moveTo(newStatus) {
    assertTransition(this.status, newStatus);
    this.status = newStatus;
    return this;
  }
}

module.exports = {
  Booking
};
