const test = require("node:test");
const assert = require("node:assert/strict");
const { createMemoryRepository } = require("./memory");
const { createSqliteRepository } = require("./sqlite");
const { openDatabase } = require("../db/connection");
const { buildEvent, buildTier } = require("../eventRules");
const { Booking } = require("../booking");

// ONE set of tests, run against BOTH repositories. If they pass for both, the
// services can use either one without noticing the difference.
const REPOSITORIES = [
  ["memory", () => createMemoryRepository()],
  ["sqlite", () => createSqliteRepository(openDatabase(":memory:"))],
];

async function world(repository, capacity = 3) {
  const event = buildEvent({ title: "Gala", city: "Lagos", startsAt: "2026-12-05T17:00:00Z", organizerId: "org-1" });
  const tier = buildTier({ name: "General", priceKobo: 500000, capacity });
  event.addTicketTier(tier);
  await repository.saveEvent(event);
  // Take a fresh copy, exactly like a service does.
  return { event: await repository.getEvent(event.id), tierId: tier.id };
}
const prepare = (event, tierId, reference, quantity = 1, owner = "ada") =>
  event.prepareBooking(owner, tierId, quantity, reference, owner);

for (const [name, make] of REPOSITORIES) {
  test(`[${name}] an event is saved, read back, listed, and unknown ids give null`, async () => {
    const repository = make();
    const { event } = await world(repository);
    assert.equal((await repository.getEvent(event.id)).name, "Gala");
    assert.deepEqual((await repository.listEvents()).map((e) => e.id), [event.id]);
    assert.equal(await repository.getEvent("nope"), null);
    assert.equal(await repository.getEvent(undefined), null);
    assert.equal(await repository.findBookingByReference("BK-NOPE"), null);
    assert.equal(await repository.auditTier("nope"), null);
  });

  test(`[${name}] createBooking takes the seats and the booking can be found again`, async () => {
    const repository = make();
    const { event, tierId } = await world(repository, 3);
    await repository.createBooking(event, prepare(event, tierId, "BK-1", 2));
    assert.deepEqual(await repository.auditTier(tierId), { capacity: 3, soldColumn: 2, bookedSeats: 2, bookings: 1 });
    const found = await repository.findBookingByReference("BK-1");
    assert.equal(found.booking.quantity, 2);
    assert.equal(found.booking.status, "PENDING");
    assert.equal(found.booking.totalKobo, 1000000);
    assert.equal(found.booking.ownerId, "ada");
    assert.equal(found.event.id, event.id);
  });

  test(`[${name}] asking for more seats than are left is SOLD_OUT and nothing changes`, async () => {
    const repository = make();
    const { event, tierId } = await world(repository, 3);
    await repository.createBooking(event, prepare(event, tierId, "BK-1", 2));
    const fresh = await repository.getEvent(event.id);
    await assert.rejects(() => repository.createBooking(fresh, prepare(fresh, tierId, "BK-2", 2)), { code: "SOLD_OUT" });
    assert.deepEqual(await repository.auditTier(tierId), { capacity: 3, soldColumn: 2, bookedSeats: 2, bookings: 1 });
    assert.equal(await repository.findBookingByReference("BK-2"), null);
  });

  test(`[${name}] the last seat can be taken exactly, but not one more`, async () => {
    const repository = make();
    const { event, tierId } = await world(repository, 2);
    await repository.createBooking(event, prepare(event, tierId, "BK-1", 2));
    const fresh = await repository.getEvent(event.id);
    await assert.rejects(() => repository.createBooking(fresh, prepare(fresh, tierId, "BK-2", 1)), { code: "SOLD_OUT" });
    assert.equal((await repository.auditTier(tierId)).soldColumn, 2);
  });

  test(`[${name}] a repeated booking reference is DUPLICATE_BOOKING_REFERENCE and no seats are lost`, async () => {
    const repository = make();
    const { event, tierId } = await world(repository, 5);
    await repository.createBooking(event, prepare(event, tierId, "BK-1", 1));
    const clash = new Booking("BK-1", "bayo", tierId, 2, 1000000, "bayo");
    await assert.rejects(() => repository.createBooking(event, clash), { code: "DUPLICATE_BOOKING_REFERENCE" });
    assert.deepEqual(await repository.auditTier(tierId), { capacity: 5, soldColumn: 1, bookedSeats: 1, bookings: 1 });
  });

  test(`[${name}] cancelling gives the seats back once, and cancelling again is ALREADY_CANCELLED`, async () => {
    const repository = make();
    const { event, tierId } = await world(repository, 3);
    const booking = prepare(event, tierId, "BK-1", 2);
    await repository.createBooking(event, booking);
    const cancelled = await repository.cancelBooking(event, booking);
    assert.equal(cancelled.status, "CANCELLED");
    assert.deepEqual(await repository.auditTier(tierId), { capacity: 3, soldColumn: 0, bookedSeats: 0, bookings: 0 });
    const again = (await repository.findBookingByReference("BK-1")).booking;
    await assert.rejects(() => repository.cancelBooking(event, again), { code: "ALREADY_CANCELLED" });
    assert.equal((await repository.auditTier(tierId)).soldColumn, 0, "seats are not released twice");
  });

  test(`[${name}] a booking moves PENDING -> PAID, and illegal moves are INVALID_TRANSITION`, async () => {
    const repository = make();
    const { event, tierId } = await world(repository);
    await repository.createBooking(event, prepare(event, tierId, "BK-1"));
    const loaded = (await repository.findBookingByReference("BK-1")).booking;
    const paid = await repository.changeBookingStatus(event, loaded, "PAID");
    assert.equal(paid.status, "PAID");
    assert.equal((await repository.findBookingByReference("BK-1")).booking.status, "PAID");
    await assert.rejects(() => repository.changeBookingStatus(event, paid, "PENDING"), { code: "INVALID_TRANSITION" });
    await assert.rejects(() => repository.changeBookingStatus(event, paid, "PAID"), { code: "INVALID_TRANSITION" });
  });

  test(`[${name}] a cancelled booking cannot be paid, and its seats stay free`, async () => {
    const repository = make();
    const { event, tierId } = await world(repository, 3);
    const booking = prepare(event, tierId, "BK-1", 2);
    await repository.createBooking(event, booking);
    const cancelled = await repository.cancelBooking(event, booking);
    await assert.rejects(() => repository.changeBookingStatus(event, cancelled, "PAID"), { code: "INVALID_TRANSITION" });
    assert.equal((await repository.auditTier(tierId)).soldColumn, 0);
  });
}

// Builds 8 and 9 (refunds, waitlist offers, expiry, check-in) need atomic SQL, so they
// live only in the SQLite repository: the one the real server uses. The memory
// repository stays the small reference for the Build 4 rules, so SQLite must offer
// EVERY method memory has (plus its own extras).
test("the SQLite repository offers every method the memory repository has", () => {
  const names = (repository) =>
    Object.getOwnPropertyNames(Object.getPrototypeOf(repository)).filter((n) => n !== "constructor").sort();
  const sqlite = names(createSqliteRepository(openDatabase(":memory:")));
  for (const name of names(createMemoryRepository())) assert.ok(sqlite.includes(name), `SQLite is missing ${name}`);
});
