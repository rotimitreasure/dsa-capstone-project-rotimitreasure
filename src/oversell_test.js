const test = require("node:test");
const assert = require("node:assert/strict");
const { openDatabase } = require("./db/connection");
const { SqliteRepository } = require("./repositories/sqlite");
const { NaiveSqliteRepository } = require("../scripts/naiveSqliteRepository");
const { createMockPaymentGateway } = require("./lib/mockPaymentGateway");
const { createEventService } = require("./services/eventService");
const { createBookingService } = require("./services/bookingService");
const { startTestServer, assertError } = require("./http/apiTestKit");

// Many people ask for the same seats AT THE SAME MOMENT (Promise.all).
// If the seat-taking code is not atomic, these tests fail.

async function setup(RepositoryClass, capacity) {
  const repository = new RepositoryClass(openDatabase(":memory:"));
  const events = createEventService({ repository });
  const bookings = createBookingService({ repository, paymentGateway: createMockPaymentGateway() });
  const event = await events.createEvent("org", { title: "Concert", city: "Lagos", startsAt: "2026-12-05T17:00:00Z" });
  const tier = await events.addTier("org", event.id, { name: "General", priceKobo: 500000, capacity });
  await events.publishEvent("org", event.id);
  const request = (user, quantity = 1) => bookings.createBooking(user, { eventId: event.id, tierId: tier.id, quantity });
  return { repository, bookings, event, tier, request };
}

async function stampede(request, people, quantity = 1) {
  const results = await Promise.allSettled(Array.from({ length: people }, (_, i) => request(`person-${i}`, quantity)));
  return {
    won: results.filter((r) => r.status === "fulfilled").map((r) => r.value),
    refused: results.filter((r) => r.status === "rejected").map((r) => r.reason.code),
  };
}

test("50 people ask for the LAST seat at the same moment: exactly one wins", async () => {
  const { repository, tier, request } = await setup(SqliteRepository, 1);
  const { won, refused } = await stampede(request, 50);
  assert.equal(won.length, 1);
  assert.equal(refused.length, 49);
  assert.ok(refused.every((code) => code === "SOLD_OUT"), `unexpected errors: ${[...new Set(refused)]}`);
  assert.deepEqual(await repository.auditTier(tier.id), { capacity: 1, soldColumn: 1, bookedSeats: 1, bookings: 1 });
});

test("50 people ask for 5 seats: exactly 5 win", async () => {
  const { repository, tier, request } = await setup(SqliteRepository, 5);
  const { won, refused } = await stampede(request, 50);
  assert.equal(won.length, 5);
  assert.ok(refused.every((code) => code === "SOLD_OUT"));
  assert.deepEqual(await repository.auditTier(tier.id), { capacity: 5, soldColumn: 5, bookedSeats: 5, bookings: 5 });
});

test("20 people each ask for 3 of 10 seats: 3 win, 9 seats sold, never 10+", async () => {
  const { repository, tier, request } = await setup(SqliteRepository, 10);
  const { won, refused } = await stampede(request, 20, 3);
  assert.equal(won.length, 3);
  assert.ok(refused.every((code) => code === "SOLD_OUT"));
  assert.deepEqual(await repository.auditTier(tier.id), { capacity: 10, soldColumn: 9, bookedSeats: 9, bookings: 3 });
});

test("every winner gets a different booking reference", async () => {
  const { request } = await setup(SqliteRepository, 20);
  const { won } = await stampede(request, 20);
  assert.equal(won.length, 20);
  assert.equal(new Set(won.map((booking) => booking.reference)).size, 20);
});

test("cancelling everything at the same moment frees each seat once, never below 0", async () => {
  const { repository, bookings, tier, request } = await setup(SqliteRepository, 3);
  const { won } = await stampede(request, 3);
  assert.equal(won.length, 3);
  const cancels = [];
  won.forEach((booking, i) => {
    const owner = `person-${i}`;
    // each booking is cancelled TWICE at once
    cancels.push(bookings.cancelBooking(owner, booking.reference), bookings.cancelBooking(owner, booking.reference));
  });
  const results = await Promise.allSettled(cancels);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 3);
  assert.ok(results.filter((r) => r.status === "rejected").every((r) => r.reason.code === "ALREADY_CANCELLED"));
  assert.deepEqual(await repository.auditTier(tier.id), { capacity: 3, soldColumn: 0, bookedSeats: 0, bookings: 0 });
  // and the freed seats can be sold again
  assert.equal((await stampede(request, 10)).won.length, 3);
});

test("PROOF THE TEST WORKS: the naive 'read, check, write' version really does oversell", async () => {
  const { repository, tier, request } = await setup(NaiveSqliteRepository, 1);
  const { won } = await stampede(request, 50);
  const audit = await repository.auditTier(tier.id);
  assert.ok(won.length > 1, "the naive version should let several people win the one seat");
  assert.ok(audit.bookedSeats > audit.capacity, "more seats were booked than exist");
  assert.equal(audit.soldColumn, 1, "and the 'sold' column hides it (it still says 1)");
});

// ---- the same thing through the real HTTP server ------------------------------------

const kit = startTestServer();
test.before(kit.start);
test.after(kit.stop);

test("50 HTTP requests for the last seat: one 201, forty-nine 409 SOLD_OUT", async () => {
  const { eventId, tierId } = await kit.makePublished({ capacity: 1 });
  const responses = await Promise.all(
    Array.from({ length: 50 }, (_, i) => kit.book(eventId, tierId, 1, `visitor-${i}`))
  );
  assert.equal(responses.filter((r) => r.status === 201).length, 1);
  const others = responses.filter((r) => r.status !== 201);
  assert.equal(others.length, 49);
  others.forEach((response) => assertError(response, 409, "SOLD_OUT"));
  assert.deepEqual(await kit.repository.auditTier(tierId), { capacity: 1, soldColumn: 1, bookedSeats: 1, bookings: 1 });
});
