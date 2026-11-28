const test = require("node:test");
const assert = require("node:assert/strict");
const { calculateRefund } = require("./refundPolicy");

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const start = "2026-12-20T18:00:00.000Z";
const before = (ms) => new Date(new Date(start).getTime() - ms);
const refund = (ms, amountCents = 10000) => calculateRefund({ amountCents, startsAt: start, now: before(ms) });

test("10 days before: 100% back", () => assert.deepEqual(refund(10 * DAY), { percent: 100, refundCents: 10000 }));
test("EXACTLY 7 days before belongs to the better tier: 100%", () => assert.equal(refund(7 * DAY).percent, 100));
test("6 days 23 hours before: only 50%", () => assert.deepEqual(refund(7 * DAY - HOUR), { percent: 50, refundCents: 5000 }));
test("3 days before: 50%", () => assert.equal(refund(3 * DAY).percent, 50));
test("EXACTLY 2 days before belongs to the better tier: 50%", () => assert.equal(refund(2 * DAY).percent, 50));
test("1 day 23 hours before: nothing back", () => assert.deepEqual(refund(2 * DAY - HOUR), { percent: 0, refundCents: 0 }));
test("1 day before: nothing back", () => assert.equal(refund(DAY).refundCents, 0));
test("one millisecond before the start: still allowed, 0%", () => assert.equal(refund(1).percent, 0));

test("an event that has started (or starts right now) throws EVENT_STARTED", () => {
  assert.throws(() => refund(0), { code: "EVENT_STARTED" });
  assert.throws(() => refund(-HOUR), { code: "EVENT_STARTED" });
});

test("cents are rounded DOWN, so we never give back more than the rule says", () => {
  assert.equal(refund(3 * DAY, 1001).refundCents, 500); // 50% of 1001 = 500.5
  assert.equal(refund(10 * DAY, 1).refundCents, 1);
  assert.equal(refund(3 * DAY, 1).refundCents, 0);
});

test("a free booking refunds 0, and bad input is VALIDATION, not a wrong number", () => {
  assert.equal(refund(10 * DAY, 0).refundCents, 0);
  for (const amountCents of [-1, 1.5, "100", NaN, null]) {
    assert.throws(() => calculateRefund({ amountCents, startsAt: start, now: before(DAY) }), { code: "VALIDATION" });
  }
  assert.throws(() => calculateRefund({ amountCents: 100, startsAt: "not a date", now: new Date() }), { code: "VALIDATION" });
});

test("it is a pure function: the same input always gives the same answer", () => {
  const input = { amountCents: 12345, startsAt: start, now: before(5 * DAY) };
  assert.deepEqual(calculateRefund(input), calculateRefund(input));
});
