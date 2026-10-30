// The DATA layer for Build 4: events, their tiers and their bookings, kept in
// memory. Every method is async, so a real database (Build 5) can replace this
// file without changing the services.
//
// An Event already holds its own tiers and bookings, so we store whole events.

class MemoryRepository {
  constructor() {
    this.events = new Map(); // eventId -> Event
  }

  // Services call this after every change. In memory it only stores the
  // reference, but a database would write the change here.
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
}

function createMemoryRepository() {
  return new MemoryRepository();
}

module.exports = { MemoryRepository, createMemoryRepository };
