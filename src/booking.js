class Booking {
  constructor(reference, attendeeName, tierId, quantity, totalKobo) {
    this.reference = reference;
    this.attendeeName = attendeeName;
    this.tierId = tierId;
    this.quantity = quantity;
    this.totalKobo = totalKobo;
    this.status = "PENDING";
  }
}

module.exports = {
  Booking
};