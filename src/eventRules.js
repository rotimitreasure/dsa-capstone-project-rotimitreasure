// The rules for building and publishing events. No storage here: these
// functions only create objects and check them. Both EventCatalog and the
// services use them, so each rule is written once.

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

// S02: everything is checked BEFORE anything is created.
function buildEvent({ title, city, venue = "", startsAt, organizerId = null } = {}) {
  const cleanTitle = requireText(title);
  const cleanCity = requireText(city);
  if (typeof venue !== "string") throw new DomainError("VALIDATION");
  const ms = parseIsoDate(startsAt); // null, 0 and "2026-02-31" are NOT real dates
  if (Number.isNaN(ms)) throw new DomainError("VALIDATION");

  return new Event(randomUUID(), cleanTitle, {
    city: cleanCity,
    venue: venue.trim(),
    startsAt: new Date(ms).toISOString(),
    organizerId,
  });
}

// S03
function buildTier({ name, priceKobo, capacity } = {}) {
  const cleanName = requireText(name);
  if (!Number.isInteger(priceKobo) || priceKobo < 0) throw new DomainError("VALIDATION");
  if (!Number.isInteger(capacity) || capacity < 1) throw new DomainError("VALIDATION");
  return new TicketTier(randomUUID(), cleanName, priceKobo, capacity);
}

// S04
function markPublished(event) {
  if (event.status === "PUBLISHED") throw new DomainError("INVALID_STATE");
  if (event.ticketTiers.size === 0) throw new DomainError("INVALID_STATE");
  event.status = "PUBLISHED";
  return event;
}

function markDraft(event) {
  if (event.status !== "PUBLISHED") throw new DomainError("INVALID_STATE");
  event.status = "DRAFT";
  return event;
}

// A summary is a small, flat COPY of an event, made for searching and sorting.
// Changing a summary never changes the event itself.
function summarizeEvent(event) {
  const tiers = [...event.ticketTiers.values()];
  return {
    id: event.id,
    title: event.name,
    city: event.city,
    venue: event.venue,
    startsAt: event.startsAt,
    status: event.status,
    imageUrl: event.imageVersion ? `/api/events/${encodeURIComponent(event.id)}/image?v=${encodeURIComponent(event.imageVersion)}` : null,
    cheapestPriceKobo: tiers.length ? Math.min(...tiers.map((tier) => tier.priceKobo)) : null,
    seatsLeft: tiers.reduce((total, tier) => total + tier.available, 0),
  };
}

module.exports = { buildEvent, buildTier, markPublished, markDraft, summarizeEvent };
