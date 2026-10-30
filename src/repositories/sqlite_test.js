const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { openDatabase } = require("../db/connection");
const { createSqliteRepository } = require("./sqlite");
const { createMemoryRepository } = require("./memory");
const { buildEvent, buildTier } = require("../eventRules");

// Tests for things only the SQLite repository has to get right.

const memoryDb = () => openDatabase(":memory:");

async function world(repository, { capacity = 3, title = "Gala", organizerId = "org-1" } = {}) {
  const event = buildEvent({ title, city: "Lagos", venue: "Hall", startsAt: "2026-12-05T17:00:00Z", organizerId });
  const tier = buildTier({ name: "General", priceKobo: 500000, capacity });
  event.addTicketTier(tier);
  await repository.saveEvent(event);
  return { eventId: event.id, tierId: tier.id };
}
const book = async (repository, eventId, tierId, reference, quantity = 1, owner = "ada") => {
  const event = await repository.getEvent(eventId);
  const booking = event.prepareBooking(owner, tierId, quantity, reference, owner);
  await repository.createBooking(event, booking);
  return booking;
};

test("an event comes back from the database with all its fields and tiers in order", async () => {
  const repository = createSqliteRepository(memoryDb());
  const event = buildEvent({ title: "Gala", city: "Lagos", venue: "Hall", startsAt: "2026-12-05T17:00:00Z", organizerId: "org-1" });
  event.addTicketTier(buildTier({ name: "General", priceKobo: 500000, capacity: 10 }));
  event.addTicketTier(buildTier({ name: "VIP", priceKobo: 900000, capacity: 2 }));
  event.status = "PUBLISHED";
  await repository.saveEvent(event);
  const back = await repository.getEvent(event.id);
  assert.equal(back.name, "Gala");
  assert.equal(back.city, "Lagos");
  assert.equal(back.venue, "Hall");
  assert.equal(back.startsAt, "2026-12-05T17:00:00.000Z");
  assert.equal(back.organizerId, "org-1");
  assert.equal(back.status, "PUBLISHED");
  assert.deepEqual([...back.ticketTiers.values()].map((t) => [t.name, t.priceKobo, t.capacity, t.sold]),
    [["General", 500000, 10, 0], ["VIP", 900000, 2, 0]]);
});

test("saving an OLD copy of an event never wipes out seats or bookings taken since", async () => {
  const repository = createSqliteRepository(memoryDb());
  const { eventId, tierId } = await world(repository, { capacity: 5 });
  const stale = await repository.getEvent(eventId); // a picture of the past
  await book(repository, eventId, tierId, "BK-1", 3);
  stale.status = "PUBLISHED"; // the organizer publishes using the old copy
  await repository.saveEvent(stale);
  const now = await repository.getEvent(eventId);
  assert.equal(now.status, "PUBLISHED");
  assert.equal(now.ticketTiers.get(tierId).sold, 3, "seats are still taken");
  assert.equal(now.bookings.size, 1, "the booking is still there");
});

test("a change made from an OLD copy of a booking is refused (compare-and-set)", async () => {
  const repository = createSqliteRepository(memoryDb());
  const { eventId, tierId } = await world(repository, { capacity: 5 });
  await book(repository, eventId, tierId, "BK-1", 2);
  const event = await repository.getEvent(eventId);
  const stale = (await repository.findBookingByReference("BK-1")).booking; // PENDING
  await repository.changeBookingStatus(event, stale, "PAID"); // someone else pays first
  // Both of these still believe the booking is PENDING:
  await assert.rejects(() => repository.changeBookingStatus(event, stale, "PAID"), { code: "INVALID_TRANSITION" });
  await assert.rejects(() => repository.cancelBooking(event, stale), { code: "INVALID_TRANSITION" });
  assert.equal((await repository.auditTier(tierId)).soldColumn, 2, "seats were not released");
});

test("two cancellations at the same moment release the seats only once", async () => {
  const repository = createSqliteRepository(memoryDb());
  const { eventId, tierId } = await world(repository, { capacity: 5 });
  await book(repository, eventId, tierId, "BK-1", 2);
  const event = await repository.getEvent(eventId);
  const copy = (await repository.findBookingByReference("BK-1")).booking;
  const results = await Promise.allSettled([
    repository.cancelBooking(event, copy),
    repository.cancelBooking(event, copy),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.deepEqual(results.filter((r) => r.status === "rejected").map((r) => r.reason.code), ["ALREADY_CANCELLED"]);
  assert.deepEqual(await repository.auditTier(tierId), { capacity: 5, soldColumn: 0, bookedSeats: 0, bookings: 0 });
});

test("a failed booking is rolled back completely (seats are given back)", async () => {
  const repository = createSqliteRepository(memoryDb());
  const { eventId, tierId } = await world(repository, { capacity: 5 });
  await book(repository, eventId, tierId, "BK-1", 1);
  await assert.rejects(() => book(repository, eventId, tierId, "BK-1", 2), { code: "DUPLICATE_BOOKING_REFERENCE" });
  assert.deepEqual(await repository.auditTier(tierId), { capacity: 5, soldColumn: 1, bookedSeats: 1, bookings: 1 });
});

test("SQL injection: dangerous text is stored as plain text and nothing is damaged", async () => {
  const db = memoryDb();
  const repository = createSqliteRepository(db);
  const evil = "x'); DROP TABLE events; --";
  const { eventId, tierId } = await world(repository, { title: evil, organizerId: evil });
  await book(repository, eventId, tierId, "BK-1", 1, evil);
  const back = await repository.getEvent(eventId);
  assert.equal(back.name, evil);
  assert.equal(back.organizerId, evil);
  assert.equal((await repository.findBookingByReference("BK-1")).booking.ownerId, evil);
  assert.equal(await repository.findBookingByReference("x' OR '1'='1"), null);
  assert.equal(await repository.getEvent("' OR '1'='1"), null);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'events'").get().n, 1);
  assert.equal((await repository.listEvents()).length, 1);
});

test("the source code never builds SQL by joining text", () => {
  const source = fs.readFileSync(path.join(__dirname, "sqlite.js"), "utf8");
  // A back-tick SQL string with ${...} inside it, or "SELECT" + variable, would be a hole.
  const sqlStrings = source.match(/`[^`]*(SELECT|INSERT|UPDATE|DELETE)[^`]*`/gi) || [];
  for (const sql of sqlStrings) assert.ok(!sql.includes("${"), `values must use ?, found: ${sql.slice(0, 60)}`);
  assert.ok(!/(SELECT|INSERT|UPDATE|DELETE)[^;\n]*"\s*\+/i.test(source), "no SQL joined with +");
});

test("data survives closing and reopening the database file (a restart)", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "restart-"));
  const file = path.join(dir, "tickets.db");
  try {
    const first = createSqliteRepository(openDatabase(file));
    const { eventId, tierId } = await world(first, { capacity: 4 });
    await book(first, eventId, tierId, "BK-1", 2);
    await first.close();

    const second = createSqliteRepository(openDatabase(file));
    const event = await second.getEvent(eventId);
    assert.equal(event.name, "Gala");
    assert.equal(event.ticketTiers.get(tierId).sold, 2);
    assert.equal((await second.findBookingByReference("BK-1")).booking.quantity, 2);
    assert.deepEqual(await second.auditTier(tierId), { capacity: 4, soldColumn: 2, bookedSeats: 2, bookings: 1 });
    await second.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the memory repository keeps working too (same results for the same steps)", async () => {
  const sqlite = createSqliteRepository(memoryDb());
  const memory = createMemoryRepository();
  const results = [];
  for (const repository of [sqlite, memory]) {
    const { eventId, tierId } = await world(repository, { capacity: 2 });
    await book(repository, eventId, tierId, "BK-1", 2);
    const sold = await book(repository, eventId, tierId, "BK-2", 1).catch((error) => error.code);
    results.push([sold, await repository.auditTier(tierId)]);
  }
  assert.deepEqual(results[0], results[1]);
});
