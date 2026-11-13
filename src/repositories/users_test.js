const test = require("node:test");
const assert = require("node:assert/strict");
const { createMemoryRepository } = require("./memory");
const { createSqliteRepository } = require("./sqlite");
const { openDatabase } = require("../db/connection");
const { buildEvent, buildTier } = require("../eventRules");

// Users and "my bookings", on BOTH repositories.
const REPOSITORIES = [
  ["memory", () => createMemoryRepository()],
  ["sqlite", () => createSqliteRepository(openDatabase(":memory:"))],
];
const ADA = { id: "u-ada", email: "ada@example.com", passwordHash: "scrypt$hash-a", role: "attendee" };
const BAYO = { id: "u-bayo", email: "bayo@example.com", passwordHash: "scrypt$hash-b", role: "organizer" };

for (const [name, make] of REPOSITORIES) {
  test(`[${name}] a user is saved and found by email and by id`, async () => {
    const repository = make();
    assert.deepEqual(await repository.createUser(ADA), { id: "u-ada", email: "ada@example.com", role: "attendee" });
    assert.equal((await repository.findUserByEmail("ada@example.com")).passwordHash, "scrypt$hash-a");
    assert.equal((await repository.findUserById("u-ada")).email, "ada@example.com");
    assert.equal((await repository.findUserById("u-ada")).role, "attendee");
  });

  test(`[${name}] unknown users are null, and odd values do not crash`, async () => {
    const repository = make();
    for (const value of ["nobody@example.com", undefined, null, 5, {}]) {
      assert.equal(await repository.findUserByEmail(value), null);
      assert.equal(await repository.findUserById(value), null);
    }
  });

  test(`[${name}] two users cannot share an email (EMAIL_TAKEN)`, async () => {
    const repository = make();
    await repository.createUser(ADA);
    await assert.rejects(() => repository.createUser({ ...BAYO, email: "ada@example.com" }), { code: "EMAIL_TAKEN" });
    assert.equal(await repository.findUserById("u-bayo"), null, "the second user was not saved");
  });

  test(`[${name}] my bookings: only mine, newest first, and none for a stranger`, async () => {
    const repository = make();
    await repository.createUser(ADA);
    await repository.createUser(BAYO);
    const event = buildEvent({ title: "Gala", city: "Lagos", startsAt: "2026-12-05T17:00:00Z", organizerId: "u-bayo" });
    const tier = buildTier({ name: "General", priceKobo: 500000, capacity: 10 });
    event.addTicketTier(tier);
    await repository.saveEvent(event);
    const fresh = await repository.getEvent(event.id);
    for (const [reference, owner] of [["BK-1", "u-ada"], ["BK-2", "u-bayo"], ["BK-3", "u-ada"]]) {
      await repository.createBooking(fresh, fresh.prepareBooking(owner, tier.id, 1, reference, owner));
    }
    const mine = await repository.listBookingsByOwner("u-ada");
    assert.deepEqual(mine.map((found) => found.booking.reference), ["BK-3", "BK-1"]);
    assert.equal(mine[0].event.id, event.id);
    assert.deepEqual((await repository.listBookingsByOwner("u-bayo")).map((f) => f.booking.reference), ["BK-2"]);
    for (const stranger of ["u-nobody", undefined, null, 5]) assert.deepEqual(await repository.listBookingsByOwner(stranger), []);
  });
}
