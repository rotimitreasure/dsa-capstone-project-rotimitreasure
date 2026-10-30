const test = require("node:test");
const assert = require("node:assert/strict");
const { createMemoryRepository } = require("./memory");
const { buildEvent, buildTier } = require("../eventRules");

test("an event can be saved, read back and listed", async () => {
  const repository = createMemoryRepository();
  const event = buildEvent({ title: "Gala", city: "Lagos", startsAt: "2026-12-05T17:00:00Z" });
  await repository.saveEvent(event);
  assert.equal(await repository.getEvent(event.id), event);
  assert.deepEqual(await repository.listEvents(), [event]);
});

test("an unknown event is null, not an error", async () => {
  const repository = createMemoryRepository();
  assert.equal(await repository.getEvent("nope"), null);
  assert.equal(await repository.getEvent(undefined), null);
  assert.deepEqual(await repository.listEvents(), []);
});

test("a booking is found by reference, across events", async () => {
  const repository = createMemoryRepository();
  const a = buildEvent({ title: "A", city: "Lagos", startsAt: "2026-12-05T17:00:00Z" });
  const b = buildEvent({ title: "B", city: "Abuja", startsAt: "2026-12-06T17:00:00Z" });
  const tier = buildTier({ name: "General", priceKobo: 100, capacity: 5 });
  b.addTicketTier(tier);
  const booking = b.book("ada", tier.id, 1, "BK-77", "ada");
  await repository.saveEvent(a);
  await repository.saveEvent(b);
  const found = await repository.findBookingByReference("BK-77");
  assert.equal(found.event, b);
  assert.equal(found.booking, booking);
  assert.equal(await repository.findBookingByReference("BK-NOPE"), null);
});
