const test = require("node:test");
const assert = require("node:assert/strict");
const { load } = require("./frontend_kit");

// ---- format.js ---------------------------------------------------------------------

test("formatPrice: one function turns kobo into naira", async () => {
  const { formatPrice } = await load("format.js");
  assert.equal(formatPrice(250000), "₦2,500");
  assert.equal(formatPrice(0), "₦0");
  assert.equal(formatPrice(100), "₦1");
  assert.equal(formatPrice(99), "₦0.99");
  assert.equal(formatPrice(250050), "₦2,500.50");
  assert.equal(formatPrice(250005), "₦2,500.05");
  assert.equal(formatPrice(100000000), "₦1,000,000");
  assert.equal(formatPrice(123456789), "₦1,234,567.89");
});

test("formatPrice refuses anything that is not a whole number of kobo", async () => {
  const { formatPrice } = await load("format.js");
  for (const bad of [12.5, -1, "5000", NaN, null, undefined, Infinity, 1e21]) {
    assert.throws(() => formatPrice(bad), TypeError, String(bad));
  }
});

test("formatDate shows Nigerian time, and handles a bad date", async () => {
  const { formatDate } = await load("format.js");
  const text = formatDate("2026-12-05T17:00:00.000Z"); // 17:00 UTC = 6 pm in Lagos
  assert.match(text, /5 Dec 2026/);
  assert.match(text, /6:00\s?pm/i);
  assert.match(formatDate("2026-12-05T17:00:00.000Z", "UTC"), /5:00\s?pm/i);
  assert.equal(formatDate("not a date"), "Date to be confirmed");
});

test("formatCountdown shows minutes and seconds, never below 0", async () => {
  const { formatCountdown } = await load("format.js");
  assert.equal(formatCountdown(600), "10:00");
  assert.equal(formatCountdown(599), "9:59");
  assert.equal(formatCountdown(59), "0:59");
  assert.equal(formatCountdown(61), "1:01");
  assert.equal(formatCountdown(0), "0:00");
  assert.equal(formatCountdown(-5), "0:00");
  assert.equal(formatCountdown(9.7), "0:09");
});

test("describeAvailability gives words, not just a number", async () => {
  const { describeAvailability } = await load("format.js");
  assert.equal(describeAvailability(0), "Sold out");
  assert.equal(describeAvailability(-3), "Sold out");
  assert.equal(describeAvailability(1), "Only 1 left");
  assert.equal(describeAvailability(10), "Only 10 left");
  assert.equal(describeAvailability(11), "11 seats left");
});

// ---- rules.js ------------------------------------------------------------------------

test("maxQuantity is never above 10 and never above the seats left", async () => {
  const { maxQuantity } = await load("rules.js");
  assert.equal(maxQuantity(100), 10);
  assert.equal(maxQuantity(10), 10);
  assert.equal(maxQuantity(3), 3);
  assert.equal(maxQuantity(0), 0);
  for (const odd of [-4, undefined, 2.5, "7", null]) assert.equal(maxQuantity(odd), 0, String(odd));
});

test("checkQuantity accepts 1 to 10 and never more than the seats left", async () => {
  const { checkQuantity } = await load("rules.js");
  assert.deepEqual(checkQuantity("2", 50), { ok: true, quantity: 2 });
  assert.deepEqual(checkQuantity(" 3 ", 50), { ok: true, quantity: 3 });
  assert.deepEqual(checkQuantity("10", 50), { ok: true, quantity: 10 });
  assert.deepEqual(checkQuantity("3", 3), { ok: true, quantity: 3 }); // exactly the seats left
  assert.match(checkQuantity("11", 50).message, /at most 10/);
  assert.match(checkQuantity("0", 50).message, /at least 1/);
  assert.equal(checkQuantity("4", 3).message, "Only 3 tickets are left.");
  assert.equal(checkQuantity("2", 1).message, "Only 1 ticket is left.");
  for (const bad of ["", "abc", "-1", "1.5", "1e1", null, undefined]) {
    assert.equal(checkQuantity(bad, 50).ok, false, String(bad));
  }
});

test("parseMaxPriceNaira turns naira into kobo, and refuses anything else", async () => {
  const { parseMaxPriceNaira } = await load("rules.js");
  assert.deepEqual(parseMaxPriceNaira(""), { ok: true, kobo: undefined });
  assert.deepEqual(parseMaxPriceNaira("5000"), { ok: true, kobo: 500000 });
  assert.deepEqual(parseMaxPriceNaira(" 5000 "), { ok: true, kobo: 500000 });
  assert.deepEqual(parseMaxPriceNaira("0"), { ok: true, kobo: 0 });
  for (const bad of ["abc", "12.5", "-5", "5,000", "1234567890"]) {
    assert.equal(parseMaxPriceNaira(bad).ok, false, bad);
  }
});

test("validateCard: one message per wrong field, nothing for a good card", async () => {
  const { validateCard } = await load("rules.js");
  const now = new Date(2026, 9, 30); // 30 October 2026
  const good = { name: "Ada Obi", number: "4242 4242 4242 4242", expiry: "12/30", cvc: "123" };
  assert.deepEqual(validateCard(good, now), {});
  assert.deepEqual(validateCard({ ...good, number: "4242-4242-4242-4242" }, now), {});
  assert.deepEqual(Object.keys(validateCard({}, now)).sort(), ["cvc", "expiry", "name", "number"]);
  assert.ok(validateCard({ ...good, name: "   " }, now).name);
  assert.ok(validateCard({ ...good, number: "4242 4242 4242" }, now).number); // 12 digits
  assert.ok(validateCard({ ...good, number: "42424242424242424242" }, now).number); // 20 digits
  assert.ok(validateCard({ ...good, number: "4242 abcd 4242 4242" }, now).number);
  for (const bad of ["13/30", "1/30", "12/2030", "00/30", "ab/cd"]) assert.ok(validateCard({ ...good, expiry: bad }, now).expiry, bad);
  assert.equal(validateCard({ ...good, expiry: "09/26" }, now).expiry, "This card has expired.");
  assert.equal(validateCard({ ...good, expiry: "01/20" }, now).expiry, "This card has expired.");
  assert.deepEqual(validateCard({ ...good, expiry: "10/26" }, now), {}); // this month is still fine
  assert.ok(validateCard({ ...good, cvc: "12" }, now).cvc);
  assert.ok(validateCard({ ...good, cvc: "12345" }, now).cvc);
  assert.deepEqual(validateCard({ ...good, cvc: "1234" }, now), {});
});

test("a seat hold lasts 10 minutes and a booking at most 10 tickets", async () => {
  const { HOLD_SECONDS, MAX_PER_BOOKING } = await load("rules.js");
  assert.equal(HOLD_SECONDS, 600);
  assert.equal(MAX_PER_BOOKING, 10);
});
