const test = require("node:test");
const assert = require("node:assert/strict");
const { createRateLimiter } = require("./rateLimit");

test("allows `max` attempts, then RATE_LIMITED with a retry time", () => {
  let now = 1000;
  const limiter = createRateLimiter({ max: 3, windowMs: 60_000, now: () => now });
  for (let i = 0; i < 3; i += 1) limiter.hit("login:1.2.3.4");
  assert.throws(() => limiter.hit("login:1.2.3.4"), (error) => error.code === "RATE_LIMITED" && error.details.retryAfterSeconds === 60);
  now += 30_000;
  assert.throws(() => limiter.hit("login:1.2.3.4"), (error) => error.details.retryAfterSeconds === 30);
});

test("the window slides: after it passes, attempts work again", () => {
  let now = 0;
  const limiter = createRateLimiter({ max: 2, windowMs: 1000, now: () => now });
  limiter.hit("k"); limiter.hit("k");
  assert.throws(() => limiter.hit("k"), { code: "RATE_LIMITED" });
  now = 1001;
  limiter.hit("k");
});

test("each key (each address, each kind of attempt) has its own count", () => {
  const limiter = createRateLimiter({ max: 1, windowMs: 60_000 });
  limiter.hit("login:a");
  limiter.hit("login:b");
  limiter.hit("checkin:a");
  assert.throws(() => limiter.hit("login:a"), { code: "RATE_LIMITED" });
});

test("a bad limit is refused", () => {
  assert.throws(() => createRateLimiter({ max: 0, windowMs: 1000 }), /max/);
});
