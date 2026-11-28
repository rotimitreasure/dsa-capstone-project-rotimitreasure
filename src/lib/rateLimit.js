// A small rate limiter: at most `max` attempts per `windowMs` for each key
// (for example "login:203.0.113.7"). It lives in the memory of ONE server,
// which is fine for this project; with several servers you would share it.

const { DomainError } = require("../errors");

function createRateLimiter({ max, windowMs, now = () => Date.now() }) {
  if (!Number.isInteger(max) || max < 1) throw new Error("max must be a whole number, 1 or more");
  const hits = new Map(); // key -> [timestamps inside the window]

  function prune(current) {
    for (const [key, times] of hits) {
      if (times.length === 0 || current - times[times.length - 1] >= windowMs) hits.delete(key);
    }
  }

  return {
    // Counts this attempt, or throws RATE_LIMITED.
    hit(key) {
      const current = now();
      if (hits.size > 5000) prune(current); // never grow without limit
      const recent = (hits.get(key) ?? []).filter((time) => current - time < windowMs);
      if (recent.length >= max) {
        hits.set(key, recent);
        const retryAfterSeconds = Math.max(1, Math.ceil((recent[0] + windowMs - current) / 1000));
        throw new DomainError("RATE_LIMITED", { retryAfterSeconds });
      }
      recent.push(current);
      hits.set(key, recent);
    },
    reset() { hits.clear(); },
  };
}

module.exports = { createRateLimiter };
