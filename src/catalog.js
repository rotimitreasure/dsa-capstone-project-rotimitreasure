// The list of all events: creating them, adding tiers, publishing, and the
// public list. Your Event class still owns booking, cancelling and waitlists.

const { randomUUID } = require("node:crypto");
const { Event, TicketTier } = require("./event");
const { DomainError } = require("./errors");
const { parseIsoDate } = require("./dates");

function requireText(value) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new DomainError("VALIDATION");
  }
  return value.trim();
}

class EventCatalog {
  constructor() {
    this.events = new Map(); // eventId -> Event
  }

  getEvent(eventId) {
    const event = this.events.get(eventId);
    if (!event) throw new DomainError("NOT_FOUND");
    return event;
  }

  // S02: everything is checked BEFORE anything is saved.
  createEvent({ title, city, venue = "", startsAt } = {}) {
    const cleanTitle = requireText(title);
    const cleanCity = requireText(city);
    const ms = parseIsoDate(startsAt); // null, 0 and "2026-02-31" are NOT real dates
    if (Number.isNaN(ms)) throw new DomainError("VALIDATION");

    const event = new Event(randomUUID(), cleanTitle, {
      city: cleanCity,
      venue: String(venue).trim(),
      startsAt: new Date(ms).toISOString(),
    });
    this.events.set(event.id, event);
    return event;
  }

  // S03: the event must exist (NOT_FOUND), then the tier is checked (VALIDATION).
  addTier(eventId, { name, priceKobo, capacity } = {}) {
    const event = this.getEvent(eventId);
    const cleanName = requireText(name);
    if (!Number.isInteger(priceKobo) || priceKobo < 0) throw new DomainError("VALIDATION");
    if (!Number.isInteger(capacity) || capacity < 1) throw new DomainError("VALIDATION");

    const tier = new TicketTier(randomUUID(), cleanName, priceKobo, capacity);
    event.addTicketTier(tier);
    return tier;
  }

  // S04
  publishEvent(eventId) {
    const event = this.getEvent(eventId);
    if (event.status === "PUBLISHED") throw new DomainError("INVALID_STATE");
    if (event.ticketTiers.size === 0) throw new DomainError("INVALID_STATE");
    event.status = "PUBLISHED";
    return event;
  }

  unpublishEvent(eventId) {
    const event = this.getEvent(eventId);
    if (event.status !== "PUBLISHED") throw new DomainError("INVALID_STATE");
    event.status = "DRAFT";
    return event;
  }

  // A summary is a small, flat COPY of an event, made for searching and sorting.
  // Changing a summary never changes the event itself.
  summarize(event) {
    const tiers = [...event.ticketTiers.values()];
    return {
      id: event.id,
      title: event.name,
      city: event.city,
      venue: event.venue,
      startsAt: event.startsAt,
      status: event.status,
      cheapestPriceKobo: tiers.length ? Math.min(...tiers.map((tier) => tier.priceKobo)) : null,
      seatsLeft: tiers.reduce((total, tier) => total + tier.available, 0),
    };
  }

  // Drafts are hidden unless the caller asks for them (publishedOnly: false).
  listEventSummaries({ publishedOnly = true } = {}) {
    const summaries = [];
    for (const event of this.events.values()) {
      if (publishedOnly && event.status !== "PUBLISHED") continue;
      summaries.push(this.summarize(event));
    }
    return summaries;
  }
}

module.exports = { EventCatalog };
