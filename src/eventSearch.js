// Search, filter and sort over event summaries.
// Pure functions: a list goes in, a NEW list comes out, nothing is changed.
//
// A "summary" looks like (see EventCatalog.listEventSummaries):
//   { id, title, city, venue, startsAt, status, cheapestPriceKobo, seatsLeft }
// cheapestPriceKobo is null when the event has no ticket tiers.

const { DomainError } = require("./errors");
const { mergeSort } = require("./sorting");
const { isDateOnly, parseIsoDate, MS_PER_DAY } = require("./dates");

const isSet = (value) => value !== undefined && value !== null;

function requireList(summaries) {
  if (!Array.isArray(summaries)) throw new DomainError("VALIDATION");
}

function requireText(value) {
  if (typeof value !== "string") throw new DomainError("VALIDATION");
  return value.trim().toLowerCase();
}

// "from" date-only -> start of that day. "to" date-only -> END of that day,
// so an event at 5 PM on 2026-12-05 is still inside "to = 2026-12-05".
// Date-only values are read as UTC. Full timestamps are used exactly as given.
function parseBoundary(value, isEnd) {
  const ms = parseIsoDate(value);
  if (Number.isNaN(ms)) throw new DomainError("VALIDATION");
  return isEnd && isDateOnly(value) ? ms + MS_PER_DAY - 1 : ms;
}

function filterEvents(summaries, criteria = {}) {
  requireList(summaries);
  const { q, city, from, to, maxPriceKobo, onlyAvailable } = criteria || {};

  // Check every criterion first, so a bad one is rejected even for an empty list.
  const query = isSet(q) ? requireText(q) : "";
  const wantedCity = isSet(city) ? requireText(city) : "";
  const fromMs = isSet(from) ? parseBoundary(from, false) : null;
  const toMs = isSet(to) ? parseBoundary(to, true) : null;
  if (isSet(maxPriceKobo) && (!Number.isInteger(maxPriceKobo) || maxPriceKobo < 0)) {
    throw new DomainError("VALIDATION");
  }
  if (isSet(onlyAvailable) && typeof onlyAvailable !== "boolean") {
    throw new DomainError("VALIDATION");
  }

  return summaries.filter((event) => {
    if (query) {
      // Match the title OR the venue, not text that spans both.
      const inTitle = event.title.toLowerCase().includes(query);
      const inVenue = (event.venue || "").toLowerCase().includes(query);
      if (!inTitle && !inVenue) return false;
    }
    if (wantedCity && event.city.trim().toLowerCase() !== wantedCity) return false;

    if (fromMs !== null || toMs !== null) {
      const when = Date.parse(event.startsAt);
      if (fromMs !== null && when < fromMs) return false;
      if (toMs !== null && when > toMs) return false;
    }

    if (isSet(maxPriceKobo)) {
      // No tiers means no price, so the event is left out of price filters.
      if (!isSet(event.cheapestPriceKobo)) return false;
      if (event.cheapestPriceKobo > maxPriceKobo) return false;
    }

    if (onlyAvailable === true && !(event.seatsLeft > 0)) return false;
    return true;
  });
}

// ---- sorting -------------------------------------------------------------

function compareText(a, b) {
  const x = String(a).toLowerCase();
  const y = String(b).toLowerCase();
  if (x < y) return -1;
  if (x > y) return 1;
  return 0;
}

// Every sort ends with the same tie-breakers: title, then id.
// That makes the order the same every time, whatever order the list arrived in.
const tieBreak = (a, b) => compareText(a.title, b.title) || compareText(a.id, b.id);

const COMPARATORS = new Map([
  ["date", (a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt) || tieBreak(a, b)],
  [
    "price",
    (a, b) => {
      const x = a.cheapestPriceKobo;
      const y = b.cheapestPriceKobo;
      if (!isSet(x) && !isSet(y)) return tieBreak(a, b);
      if (!isSet(x)) return 1; // no price goes last
      if (!isSet(y)) return -1;
      return x - y || tieBreak(a, b);
    },
  ],
  ["availability", (a, b) => b.seatsLeft - a.seatsLeft || tieBreak(a, b)], // most seats first
]);

function sortEvents(summaries, sortBy) {
  requireList(summaries);
  const compare = COMPARATORS.get(sortBy);
  if (!compare) throw new DomainError("VALIDATION");
  return mergeSort(summaries, compare);
}

function searchEvents(summaries, criteria = {}, sortBy = "date") {
  return sortEvents(filterEvents(summaries, criteria), sortBy);
}

module.exports = { filterEvents, sortEvents, searchEvents };
