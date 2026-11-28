const test = require("node:test");
const assert = require("node:assert/strict");
const { startTestServer, assertError, eventFields } = require("./apiTestKit");

// Part 2 of the API tests: S06, S07, cancelling, the whole story, error shape.
const kit = startTestServer();
const { api, gateway, makePublished, book, tierAvailable } = kit;
test.before(kit.start);
test.after(kit.stop);

// ---- S06: book tickets ------------------------------------------------------------------------

test("S06: booking 2 of 3 seats gives a PENDING booking priced in whole kobo and leaves 1 seat (201)", async () => {
  const { eventId, tierId } = await makePublished({ capacity: 3 });
  const res = await book(eventId, tierId, 2);
  assert.equal(res.status, 201);
  const booking = res.json.booking;
  assert.equal(booking.status, "PENDING");
  assert.equal(booking.quantity, 2);
  assert.equal(booking.totalKobo, 1000000);
  assert.match(booking.reference, /^BK-[0-9A-F]{10}$/);
  assert.equal(booking.eventId, eventId);
  assert.equal(await tierAvailable(eventId, tierId), 1);
});

test("S06: asking for more seats than are left is 409 SOLD_OUT and nothing changes", async () => {
  const { eventId, tierId } = await makePublished({ capacity: 3 });
  await book(eventId, tierId, 2);
  assertError(await book(eventId, tierId, 2, "att-2"), 409, "SOLD_OUT");
  assert.equal(await tierAvailable(eventId, tierId), 1);
});

test("S06: a quantity of 0, negative, fractional, text or over 10 is 400 VALIDATION", async () => {
  const { eventId, tierId } = await makePublished({ capacity: 50 });
  for (const bad of [0, -1, 1.5, 11, "2", null, undefined]) {
    assertError(await book(eventId, tierId, bad), 400, "VALIDATION");
  }
  assert.equal(await tierAvailable(eventId, tierId), 50);
  assert.equal((await book(eventId, tierId, 1)).status, 201);
  assert.equal((await book(eventId, tierId, 10)).status, 201);
});

test("S06: an unknown tier or event is 404, and a DRAFT event cannot be booked", async () => {
  const { eventId, tierId } = await makePublished();
  assertError(await book(eventId, "no-such-tier", 1), 404, "TICKET_TIER_NOT_FOUND");
  assertError(await book("no-such-event", tierId, 1), 404, "NOT_FOUND");
  await api("POST", `/api/events/${eventId}/unpublish`, { user: "org-1" });
  assertError(await book(eventId, tierId, 1), 404, "NOT_FOUND");
});

test("S06: eventId and tierId are required text", async () => {
  assertError(await api("POST", "/api/bookings", { user: "att-1", body: { quantity: 1 } }), 400, "VALIDATION");
  assertError(await api("POST", "/api/bookings", { user: "att-1", body: { eventId: 5, tierId: 6, quantity: 1 } }), 400, "VALIDATION");
});

// ---- S07: pay ----------------------------------------------------------------------------------------

const pay = (reference, token, user = "att-1") =>
  api("POST", `/api/bookings/${reference}/pay`, { user, body: token === undefined ? {} : { paymentToken: token } });

async function pendingBooking(quantity = 2) {
  const { eventId, tierId } = await makePublished({ capacity: 5 });
  const res = await book(eventId, tierId, quantity);
  return { eventId, tierId, reference: res.json.booking.reference };
}

test("S07: paying a pending booking with a good card makes it PAID and shows the reference", async () => {
  const { reference } = await pendingBooking();
  const res = await pay(reference, "tok_success");
  assert.equal(res.status, 200);
  assert.equal(res.json.booking.status, "PAID");
  assert.equal(res.json.booking.reference, reference);
});

test("S07: a declined card is 402 PAYMENT_DECLINED, the booking stays PENDING, and the attendee can try again", async () => {
  const { reference } = await pendingBooking();
  const before = gateway.charges.length;
  assertError(await pay(reference, "tok_declined"), 402, "PAYMENT_DECLINED");
  assertError(await pay(reference, "tok_anything_else"), 402, "PAYMENT_DECLINED");
  assert.equal(gateway.charges.length, before, "nothing was charged");
  const retry = await pay(reference, "tok_success");
  assert.equal(retry.status, 200);
  assert.equal(retry.json.booking.status, "PAID");
});

test("S07: paying a CANCELLED booking is 409 INVALID_TRANSITION and the card is NOT charged", async () => {
  const { reference } = await pendingBooking();
  await api("POST", `/api/bookings/${reference}/cancel`, { user: "att-1" });
  const before = gateway.charges.length;
  assertError(await pay(reference, "tok_success"), 409, "INVALID_TRANSITION");
  assert.equal(gateway.charges.length, before);
});

test("S07: paying a PAID booking again is refused and the card is charged only ONCE", async () => {
  const { reference } = await pendingBooking();
  const before = gateway.charges.length;
  assert.equal((await pay(reference, "tok_success")).status, 200);
  assertError(await pay(reference, "tok_success"), 409, "INVALID_TRANSITION");
  assert.equal(gateway.charges.length, before + 1);
});

test("S07: only the person who made the booking can pay it (403 FORBIDDEN, no charge)", async () => {
  const { reference } = await pendingBooking();
  const before = gateway.charges.length;
  assertError(await pay(reference, "tok_success", "att-2"), 403, "FORBIDDEN");
  assert.equal(gateway.charges.length, before);
});

test("S07: the gateway is charged the booking total and never sees anything but a token", async () => {
  const { reference } = await pendingBooking(2);
  await pay(reference, "tok_success");
  const charge = gateway.charges.at(-1);
  assert.deepEqual(Object.keys(charge).sort(), ["amountKobo", "chargeId", "reference"]);
  assert.equal(charge.amountKobo, 1000000);
  assert.equal(charge.reference, reference);
});

test("S07: a missing payment token is 400, an unknown reference is 404, no user is 401", async () => {
  const { reference } = await pendingBooking();
  assertError(await pay(reference, undefined), 400, "VALIDATION");
  assertError(await pay(reference, ""), 400, "VALIDATION");
  assertError(await pay("BK-NOPE", "tok_success"), 404, "BOOKING_NOT_FOUND");
  assertError(await api("POST", `/api/bookings/${reference}/pay`, { body: { paymentToken: "tok_success" } }), 401, "UNAUTHENTICATED");
});

// ---- cancel an unpaid booking ----------------------------------------------------------------------------

test("cancel: an unpaid booking is cancelled and its seats are released", async () => {
  const { eventId, tierId, reference } = await pendingBooking(2);
  assert.equal(await tierAvailable(eventId, tierId), 3);
  const res = await api("POST", `/api/bookings/${reference}/cancel`, { user: "att-1" });
  assert.equal(res.status, 200);
  assert.equal(res.json.booking.status, "CANCELLED");
  assert.equal(await tierAvailable(eventId, tierId), 5);
});

test("cancel: a PAID booking is refunded (Build 8), its seats are released once, and a second cancel is 409", async () => {
  const { eventId, tierId, reference } = await pendingBooking(2);
  await pay(reference, "tok_success");
  assert.equal(await tierAvailable(eventId, tierId), 3); // 5 seats, 2 booked
  const cancelled = await api("POST", `/api/bookings/${reference}/cancel`, { user: "att-1" });
  assert.equal(cancelled.status, 200, cancelled.text);
  assert.equal(cancelled.json.booking.status, "REFUNDED"); // the event is 30 days away: 100% back
  assert.equal(cancelled.json.booking.refundKobo, cancelled.json.booking.totalKobo);
  assert.equal(await tierAvailable(eventId, tierId), 5);
  assertError(await api("POST", `/api/bookings/${reference}/cancel`, { user: "att-1" }), 409, "ALREADY_CANCELLED");
  assert.equal(await tierAvailable(eventId, tierId), 5); // not released a second time
});

test("cancel: cancelling twice is 409, another user is 403, an unknown reference is 404", async () => {
  const { reference } = await pendingBooking();
  assertError(await api("POST", `/api/bookings/${reference}/cancel`, { user: "att-2" }), 403, "FORBIDDEN");
  assert.equal((await api("POST", `/api/bookings/${reference}/cancel`, { user: "att-1" })).status, 200);
  assertError(await api("POST", `/api/bookings/${reference}/cancel`, { user: "att-1" }), 409, "ALREADY_CANCELLED");
  assertError(await api("POST", "/api/bookings/BK-NOPE/cancel", { user: "att-1" }), 404, "BOOKING_NOT_FOUND");
});

// ---- the whole story, start to finish ---------------------------------------------------------------------

test("end to end: create, add tier, publish, search, book, decline, pay", async () => {
  const eventId = (await api("POST", "/api/events", { user: "org-9", body: eventFields({ title: "End To End Gala" }) })).json.event.id;
  const tierId = (await api("POST", `/api/events/${eventId}/tiers`, { user: "org-9", body: { name: "VIP", priceKobo: 250000, capacity: 2 } })).json.tier.id;
  await api("POST", `/api/events/${eventId}/publish`, { user: "org-9" });

  const found = await api("GET", "/api/events?q=gala&sortBy=price");
  assert.deepEqual(found.json.events.map((e) => e.id), [eventId]);
  assert.equal(found.json.events[0].cheapestPriceKobo, 250000);

  const booking = (await book(eventId, tierId, 2, "att-9")).json.booking;
  assertError(await book(eventId, tierId, 1, "att-8"), 409, "SOLD_OUT");
  assertError(await pay(booking.reference, "tok_declined", "att-9"), 402, "PAYMENT_DECLINED");
  const paid = await pay(booking.reference, "tok_success", "att-9");
  assert.equal(paid.json.booking.status, "PAID");
  assert.equal(paid.json.booking.totalKobo, 500000);
});

// ---- the error shape is the same everywhere -------------------------------------------------------------------

test("an unknown API path and the wrong method keep the same error shape", async () => {
  assertError(await api("GET", "/api/nothing"), 404, "NOT_FOUND");
  assertError(await api("DELETE", "/api/events"), 405, "METHOD_NOT_ALLOWED");
  assertError(await api("DELETE", "/api/bookings"), 405, "METHOD_NOT_ALLOWED");
});
  