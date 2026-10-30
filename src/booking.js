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
