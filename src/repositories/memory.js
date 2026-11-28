// The DATA layer in memory. It offers the same methods as sqlite.js.
// Used for quick experiments and as the reference the SQLite version is
// compared with in the tests.
//
// An Event already holds its own tiers and bookings, so we store whole events.
// Everything here is synchronous inside each method (no `await` in the middle),
// so in memory the check-and-take of a seat cannot be interrupted.

const { DomainError } = require("../errors");

class MemoryRepository {
  constructor() {
    this.events = new Map(); // eventId -> Event
    this.users = new Map(); // userId -> { id, email, passwordHash, role }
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

  // ---- users ----

  async createUser({ id, email, passwordHash, role }) {
    if ([...this.users.values()].some((user) => user.email === email)) throw new DomainError("EMAIL_TAKEN");
    this.users.set(id, { id, email, passwordHash, role });
    return { id, email, role };
  }

  async findUserByEmail(email) {
    return [...this.users.values()].find((user) => user.email === email) ?? null;
  }

  async findUserById(id) {
    return this.users.get(id) ?? null;
  }

  // A person's own bookings, newest first: [{ event, booking }, ...]
  async listBookingsByOwner(ownerId) {
    const found = [];
    for (const event of this.events.values()) {
      for (const booking of event.bookings.values()) {
        if (booking.ownerId === ownerId) found.push({ event, booking });
      }
    }
    return found.reverse();
  }

  // A read-only check of the numbers, for tests and the demo.
  async auditTier(tierId) {
    for (const event of this.events.values()) {
      const tier = event.ticketTiers.get(tierId);
      if (!tier) continue;
      const live = [...event.bookings.values()].filter((b) => b.tierId === tierId && b.status !== "CANCELLED" && b.status !== "REFUNDED");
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
