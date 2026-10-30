const { Booking } = require("./booking");
const { WaitlistQueue } = require("./waitlist");
const { DomainError } = require("./errors");

class TicketTier {
  constructor(id, name, priceKobo, capacity) {
    if (!Number.isInteger(priceKobo) || priceKobo < 0) {
      throw new DomainError("INVALID_PRICE");
    }

    if (!Number.isInteger(capacity) || capacity <= 0) {
      throw new DomainError("INVALID_CAPACITY");
    }

    this.id = id;
    this.name = name;
    this.priceKobo = priceKobo;
    this.capacity = capacity;
    this.sold = 0;
  }

  get available() {
    return this.capacity - this.sold;
  }
}

class Event {
  constructor(id, name, details = {}) {
    this.id = id;
    this.name = name;
    this.city = details.city || null;
    this.venue = details.venue || "";
    this.startsAt = details.startsAt || null; // ISO string
    this.organizerId = details.organizerId || null; // who created it (x-user-id until Build 7)
    this.status = "DRAFT"; // becomes "PUBLISHED" through EventCatalog.publishEvent
    this.ticketTiers = new Map();
    this.bookings = new Map();
    this.waitlists = new Map();
  }

  addTicketTier(tier) {
  if (this.ticketTiers.has(tier.id)) {
    throw new DomainError("DUPLICATE_TICKET_TIER");
  }

  this.ticketTiers.set(tier.id, tier);
}

getTicketTier(tierId) {
  return this.ticketTiers.get(tierId);
}

  book(attendeeName, tierId, quantity, reference, ownerId = null) {
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) {
      throw new DomainError("VALIDATION");
    }

    const tier = this.ticketTiers.get(tierId);

    if (!tier) {
      throw new DomainError("TICKET_TIER_NOT_FOUND");
    }

    if (this.bookings.has(reference)) {
      throw new DomainError("DUPLICATE_BOOKING_REFERENCE");
    }

    if (tier.available < quantity) {
      throw new DomainError("SOLD_OUT");
    }

    const totalKobo = tier.priceKobo * quantity;

    tier.sold += quantity;

    const booking = new Booking(
      reference,
      attendeeName,
      tierId,
      quantity,
      totalKobo,
      ownerId
    );

    this.bookings.set(reference, booking);

    return booking;
  }

  joinWaitlist(attendeeName, tierId, quantity) {
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) {
      throw new DomainError("VALIDATION");
    }

    const tier = this.ticketTiers.get(tierId);

    if (!tier) {
      throw new DomainError("TICKET_TIER_NOT_FOUND");
    }

    let queue = this.waitlists.get(tierId);

    if (!queue) {
      queue = new WaitlistQueue();
      this.waitlists.set(tierId, queue);
    }

    const entry = {
      attendeeName,
      tierId,
      quantity
    };

    queue.enqueue(entry);

    return entry;
  }

  cancelBooking(reference) {
    const booking = this.bookings.get(reference);

    if (!booking) {
      throw new DomainError("BOOKING_NOT_FOUND");
    }

    if (booking.status === "CANCELLED") {
      throw new DomainError("ALREADY_CANCELLED");
    }

    const tier = this.ticketTiers.get(booking.tierId);

    // The state machine decides first. If the move is illegal (for example the
    // booking was already refunded), this throws BEFORE any seats are released.
    booking.moveTo("CANCELLED");
    tier.sold -= booking.quantity;

    return booking;
  }

  findBooking(reference) {
    return this.bookings.get(reference);
  }

  getNextWaitlistPerson(tierId) {
    const queue = this.waitlists.get(tierId);

    if (!queue) {
      return null;
    }

    return queue.peek();
  }
}

module.exports = {
  Event,
  TicketTier
};