// The DATA layer in memory. It offers the same methods as sqlite.js.
// Used for quick experiments and as the reference the SQLite version is
// compared with in the tests.
//
// An Event already holds its own tiers and bookings, so we store whole events.
// Everything here is synchronous inside each method (no `await` in the middle),
// so in memory the check-and-take of a seat cannot be interrupted.

class MemoryRepository {
  constructor() {
    this.events = new Map(); // eventId -> Event
  }

  async saveEvent(event) {
    this.events.set(event.id, event);
    return event;
  }

  async getEvent(eventId) {
    return this.events.get(eventId) ?? null;
  }

  async listEvents() {
    return [...this.events.values()];
  }

  // Returns { event, booking } or null.
  async findBookingByReference(reference) {
    for (const event of this.events.values()) {
      const booking = event.bookings.get(reference);
      if (booking) return { event, booking };
    }
    return null;
  }

  // Takes the seats and stores the booking, or throws SOLD_OUT.
  async createBooking(event, booking) {
    return event.commitBooking(booking);
  }

  // Cancels a booking and gives its seats back, exactly once.
  async cancelBooking(event, booking) {
    return event.cancelBooking(booking.reference);
  }

  // Moves a booking to a new status. The state machine refuses illegal moves.
  async changeBookingStatus(event, booking, newStatus) {
    if (newStatus === "CANCELLED") return this.cancelBooking(event, booking);
    return booking.moveTo(newStatus);
  }

  // A read-only check of the numbers, for tests and the demo.
  async auditTier(tierId) {
    for (const event of this.events.values()) {
      const tier = event.ticketTiers.get(tierId);
      if (!tier) continue;
      const live = [...event.bookings.values()].filter((b) => b.tierId === tierId && b.status !== "CANCELLED");
      return {
        capacity: tier.capacity,
        soldColumn: tier.sold,
        bookedSeats: live.reduce((total, b) => total + b.quantity, 0),
        bookings: live.length,
      };
    }
    return null;
  }

  async close() {}
}

function createMemoryRepository() {
  return new MemoryRepository();
}

module.exports = { MemoryRepository, createMemoryRepository };
