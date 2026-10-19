// Strict ISO date parsing, shared by event creation and event search.
// new Date("2026-02-31") quietly becomes March 3, and new Date(null) is 1970.
// Neither is a "real date", so we check the calendar ourselves.

const ISO_START = /^(\d{4})-(\d{2})-(\d{2})(T|$)/;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

function isDateOnly(value) {
  return typeof value === "string" && DATE_ONLY.test(value);
}

// Returns milliseconds since 1970 (UTC), or NaN if it is not a real ISO date.
// A date-only string such as "2026-12-05" means midnight UTC.
function parseIsoDate(value) {
  if (typeof value !== "string") return NaN;
  const match = ISO_START.exec(value);
  if (!match) return NaN;
  const [, year, month, day] = match.map(Number);
  const check = new Date(Date.UTC(year, month - 1, day));
  const realDay =
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day;
  if (!realDay) return NaN;
  return Date.parse(value);
}

module.exports = { isDateOnly, parseIsoDate, MS_PER_DAY };
