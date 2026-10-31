// ALL data access for the website lives in THIS file. Pages never call fetch.
//
// For Build 6 the functions read fake data from mockData.js, but they behave
// like the real API in docs/api-examples.md: same answers, same errors,
// returned as promises. In Build 7 only this file changes (mock -> fetch).
//
//   listEvents(criteria)  -> { events: [...] }     (search, filter, sort)
//   getEvent(id)          -> { event: {..., tiers: [...]} }
//   createBooking({ eventId, tierId, quantity }) -> { booking }
//   pay(reference, paymentToken)  -> { booking }
//   cancelBooking(reference)      -> { booking }
// Errors are thrown as ApiError with .status and .code, like the real error body
//   { "error": { "code": "SOLD_OUT", "message": "..." } }

import { createMockData } from "./mockData.js";
import { MAX_PER_BOOKING } from "./rules.js";

export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

// The same status codes and messages as the real server.
const ERRORS = {
  VALIDATION: [400, "The request was not valid"],
  NOT_FOUND: [404, "Not found"],
  TICKET_TIER_NOT_FOUND: [404, "Ticket tier not found"],
  BOOKING_NOT_FOUND: [404, "Booking not found"],
  SOLD_OUT: [409, "Not enough tickets left"],
  INVALID_STATE: [409, "That is not allowed in the current state"],
  INVALID_TRANSITION: [409, "That booking cannot move to that status"],
  ALREADY_CANCELLED: [409, "The booking is already cancelled"],
  PAYMENT_DECLINED: [402, "The payment was declined"],
};

function fail(code) {
  const [status, message] = ERRORS[code];
  throw new ApiError(status, code, message);
}

const isSet = (value) => value !== undefined && value !== null && value !== "";
const available = (tier) => tier.capacity - tier.sold;

// "Pretend card company": turns a card number into a token. A real company's
// own script does this, so the card number never reaches OUR server.
// Only two test cards are refused; everything else works.
export function tokenizeCard(cardNumber) {
  const digits = String(cardNumber).replace(/[\s-]/g, "");
  return digits === "4000000000000002" || digits === "4000000000009995" ? "tok_declined" : "tok_success";
}

// Real calendar check, same rule as the server ("2026-02-31" is not a date).
function parseIsoDate(value) {
  if (typeof value !== "string") return NaN;
  const match = /^(\d{4})-(\d{2})-(\d{2})(T|$)/.exec(value);
  if (!match) return NaN;
  const [, year, month, day] = match.map(Number);
  const check = new Date(Date.UTC(year, month - 1, day));
  const real = check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day;
  return real ? Date.parse(value) : NaN;
}

function summarize(event) {
  const prices = event.tiers.map((tier) => tier.priceKobo);
  return {
    id: event.id, title: event.title, city: event.city, venue: event.venue,
    startsAt: event.startsAt, status: event.status,
    cheapestPriceKobo: prices.length ? Math.min(...prices) : null,
    seatsLeft: event.tiers.reduce((total, tier) => total + available(tier), 0),
  };
}

function view(event) {
  return {
    id: event.id, title: event.title, city: event.city, venue: event.venue,
    startsAt: event.startsAt, status: event.status, organizerId: event.organizerId,
    tiers: event.tiers.map((tier) => ({
      id: tier.id, name: tier.name, priceKobo: tier.priceKobo,
      capacity: tier.capacity, sold: tier.sold, available: available(tier),
    })),
  };
}

const text = (a, b) => (String(a).toLowerCase() < String(b).toLowerCase() ? -1 : String(a).toLowerCase() > String(b).toLowerCase() ? 1 : 0);
const tieBreak = (a, b) => text(a.title, b.title) || text(a.id, b.id);
const COMPARATORS = {
  date: (a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt) || tieBreak(a, b),
  price: (a, b) => {
    const x = a.cheapestPriceKobo;
    const y = b.cheapestPriceKobo;
    if (x === null && y === null) return tieBreak(a, b);
    if (x === null) return 1; // no price goes last
    if (y === null) return -1;
    return x - y || tieBreak(a, b);
  },
  availability: (a, b) => b.seatsLeft - a.seatsLeft || tieBreak(a, b), // most seats first
};

export function createApi({ data = createMockData(), delayMs = 250 } = {}) {
  const bookings = new Map(); // reference -> { eventId, tierId, quantity, totalKobo, status }

  // A real network call takes time. The delay lets us see loading states.
  const wait = () => (delayMs > 0 ? new Promise((resolve) => setTimeout(resolve, delayMs)) : Promise.resolve());
  const findEvent = (id) => data.events.find((event) => event.id === id && event.status === "PUBLISHED");
  const bookingView = (reference) => ({ reference, ...bookings.get(reference) });

  function newReference() {
    const bytes = crypto.getRandomValues(new Uint8Array(5));
    return "BK-" + [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("").toUpperCase();
  }

  return {
    async listEvents(criteria = {}) {
      await wait();
      const { q, city, from, to, sortBy } = criteria ?? {};
      let { maxPriceKobo, onlyAvailable } = criteria ?? {};
      if (typeof maxPriceKobo === "string" && /^\d+$/.test(maxPriceKobo)) maxPriceKobo = Number(maxPriceKobo);
      if (onlyAvailable === "true") onlyAvailable = true;
      if (onlyAvailable === "false") onlyAvailable = false;

      // Check every criterion first, like the server does.
      if (isSet(q) && typeof q !== "string") fail("VALIDATION");
      if (isSet(city) && typeof city !== "string") fail("VALIDATION");
      const fromMs = isSet(from) ? parseIsoDate(from) : null;
      const toMs = isSet(to) ? parseIsoDate(to) : null;
      if (Number.isNaN(fromMs) || Number.isNaN(toMs)) fail("VALIDATION");
      const toLimit = toMs !== null && /^\d{4}-\d{2}-\d{2}$/.test(to) ? toMs + 86400000 - 1 : toMs; // a date means the WHOLE day
      if (isSet(maxPriceKobo) && (!Number.isInteger(maxPriceKobo) || maxPriceKobo < 0)) fail("VALIDATION");
      if (isSet(onlyAvailable) && typeof onlyAvailable !== "boolean") fail("VALIDATION");
      const compare = COMPARATORS[isSet(sortBy) ? sortBy : "date"];
      if (!Object.hasOwn(COMPARATORS, isSet(sortBy) ? sortBy : "date")) fail("VALIDATION");

      const query = isSet(q) ? q.trim().toLowerCase() : "";
      const wantedCity = isSet(city) ? city.trim().toLowerCase() : "";
      const events = data.events
        .filter((event) => event.status === "PUBLISHED")
        .map(summarize)
        .filter((e) => !query || e.title.toLowerCase().includes(query) || e.venue.toLowerCase().includes(query))
        .filter((e) => !wantedCity || e.city.trim().toLowerCase() === wantedCity)
        .filter((e) => fromMs === null || Date.parse(e.startsAt) >= fromMs)
        .filter((e) => toLimit === null || Date.parse(e.startsAt) <= toLimit)
        .filter((e) => !isSet(maxPriceKobo) || (e.cheapestPriceKobo !== null && e.cheapestPriceKobo <= maxPriceKobo))
        .filter((e) => onlyAvailable !== true || e.seatsLeft > 0)
        .sort(compare);
      return { events };
    },

    async getEvent(id) {
      await wait();
      const event = findEvent(id);
      if (!event) fail("NOT_FOUND");
      return { event: view(event) };
    },

    async createBooking({ eventId, tierId, quantity } = {}) {
      await wait();
      if (typeof eventId !== "string" || typeof tierId !== "string") fail("VALIDATION");
      const event = findEvent(eventId);
      if (!event) fail("NOT_FOUND");
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_PER_BOOKING) fail("VALIDATION");
      const tier = event.tiers.find((candidate) => candidate.id === tierId);
      if (!tier) fail("TICKET_TIER_NOT_FOUND");
      if (available(tier) < quantity) fail("SOLD_OUT");

      tier.sold += quantity; // the seats are taken
      const reference = newReference();
      bookings.set(reference, { eventId, tierId, quantity, totalKobo: tier.priceKobo * quantity, status: "PENDING" });
      return { booking: bookingView(reference) };
    },

    async pay(reference, paymentToken) {
      await wait();
      const booking = bookings.get(reference);
      if (!booking) fail("BOOKING_NOT_FOUND");
      if (typeof paymentToken !== "string" || paymentToken === "") fail("VALIDATION");
      if (booking.status !== "PENDING") fail("INVALID_TRANSITION"); // cancelled or already paid: never charge
      if (paymentToken !== "tok_success") fail("PAYMENT_DECLINED"); // the booking stays PENDING
      booking.status = "PAID";
      return { booking: bookingView(reference) };
    },

    async cancelBooking(reference) {
      await wait();
      const booking = bookings.get(reference);
      if (!booking) fail("BOOKING_NOT_FOUND");
      if (booking.status === "CANCELLED") fail("ALREADY_CANCELLED");
      if (booking.status === "PAID") fail("INVALID_STATE");
      const event = data.events.find((candidate) => candidate.id === booking.eventId);
      event.tiers.find((tier) => tier.id === booking.tierId).sold -= booking.quantity; // seats come back
      booking.status = "CANCELLED";
      return { booking: bookingView(reference) };
    },
  };
}

// The one shared copy the pages use.
const api = createApi();
export const { listEvents, getEvent, createBooking, pay, cancelBooking } = api;
