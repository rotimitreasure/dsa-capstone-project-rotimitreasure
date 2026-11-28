// The refund policy as ONE pure function: same input, same output, nothing
// outside it changes.
//
//   7 days or more before the start  -> 100% back
//   2 days or more before the start  ->  50% back
//   less than 2 days                 ->   0% back (the seats are still released)
//   the event has started            -> EVENT_STARTED (nothing can be cancelled)
//
// An exact boundary belongs to the BETTER tier: exactly 7 days is 100%,
// exactly 2 days is 50%. Money is whole cents/kobo, so we round DOWN.

const { DomainError } = require("./errors");

const DAY_MS = 24 * 60 * 60 * 1000;

const asTime = (value) => (value instanceof Date ? value.getTime() : new Date(value).getTime());

function refundPercent(startsAt, now) {
  const start = asTime(startsAt);
  const current = asTime(now);
  if (Number.isNaN(start) || Number.isNaN(current)) throw new DomainError("VALIDATION");
  const untilStart = start - current;
  if (untilStart <= 0) throw new DomainError("EVENT_STARTED");
  if (untilStart >= 7 * DAY_MS) return 100;
  if (untilStart >= 2 * DAY_MS) return 50;
  return 0;
}

function calculateRefund({ amountCents, startsAt, now }) {
  if (!Number.isSafeInteger(amountCents) || amountCents < 0) throw new DomainError("VALIDATION");
  const percent = refundPercent(startsAt, now);
  return { percent, refundCents: Math.floor((amountCents * percent) / 100) };
}

module.exports = { calculateRefund, refundPercent };
