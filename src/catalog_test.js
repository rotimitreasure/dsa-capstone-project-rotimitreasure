const test = require("node:test");
const assert = require("node:assert/strict");
const { EventCatalog } = require("./catalog");

const validEvent = {
  title: "Lagos Tech Meetup",
  city: "Lagos",
  venue: "Yaba Hub",
  startsAt: "2026-12-05T17:00:00.000Z",
};

function eventWithTier(catalog, capacity = 3) {
  const event = catalog.createEvent(validEvent);
  const tier = catalog.addTier(event.id, { name: "General", priceKobo: 500000, capacity });
  return { event, tier };
}

// ---- S02: create an event ------------------------------------------------

test("S02: a valid event is saved as a draft with a new id and is not on the public list", () => {
  const catalog = new EventCatalog();
  const a = catalog.createEvent(validEvent);
  const b = catalog.createEvent(validEvent);
  assert.equal(a.status, "DRAFT");
  assert.ok(a.id);
  assert.notEqual(a.id, b.id);
  assert.equal(catalog.events.size, 2);
  assert.deepEqual(catalog.listEventSummaries(), []);
});

test("S02: a missing title or city is rejected with VALIDATION and nothing is saved", () => {
  const catalog = new EventCatalog();
  assert.throws(() => catalog.createEvent({ ...validEvent, title: "" }), { code: "VALIDATION" });
  assert.throws(() => catalog.createEvent({ ...validEvent, title: "   " }), { code: "VALIDATION" });
  assert.throws(() => catalog.createEvent({ ...validEvent, title: undefined }), { code: "VALIDATION" });
  assert.throws(() => catalog.createEvent({ ...validEvent, city: "" }), { code: "VALIDATION" });
  assert.throws(() => catalog.createEvent({ ...validEvent, city: undefined }), { code: "VALIDATION" });
  assert.equal(catalog.events.size, 0);
});

test("S02: a date that is not a real date is rejected with VALIDATION and nothing is saved", () => {
  const catalog = new EventCatalog();
  for (const bad of ["not-a-date", "", undefined, null, 0, "2026-13-01", "2026-02-31"]) {
    assert.throws(
      () => catalog.createEvent({ ...validEvent, startsAt: bad }),
      { code: "VALIDATION" },
      `startsAt = ${String(bad)}`
    );
  }
  assert.equal(catalog.events.size, 0);
});

// ---- S03: ticket tiers ---------------------------------------------------

test("S03: a tier is saved with 0 sold and all seats left", () => {
  const catalog = new EventCatalog();
  const event = catalog.createEvent(validEvent);
  const tier = catalog.addTier(event.id, { name: "General", priceKobo: 500000, capacity: 100 });
  assert.equal(tier.name, "General");
  assert.equal(tier.priceKobo, 500000);
  assert.equal(tier.sold, 0);
  assert.equal(tier.available, 100);
});

test("S03: a price that is not a whole number, or a capacity below 1, is rejected with VALIDATION", () => {
  const catalog = new EventCatalog();
  const event = catalog.createEvent(validEvent);
  const ok = { name: "General", priceKobo: 500000, capacity: 100 };
  assert.throws(() => catalog.addTier(event.id, { ...ok, priceKobo: 12.5 }), { code: "VALIDATION" });
  assert.throws(() => catalog.addTier(event.id, { ...ok, priceKobo: "500" }), { code: "VALIDATION" });
  assert.throws(() => catalog.addTier(event.id, { ...ok, priceKobo: -1 }), { code: "VALIDATION" });
  assert.throws(() => catalog.addTier(event.id, { ...ok, capacity: 0 }), { code: "VALIDATION" });
  assert.throws(() => catalog.addTier(event.id, { ...ok, capacity: 1.5 }), { code: "VALIDATION" });
  assert.equal(event.ticketTiers.size, 0);
});

test("S03: adding a tier to an event that does not exist is rejected with NOT_FOUND", () => {
  const catalog = new EventCatalog();
  assert.throws(
    () => catalog.addTier("no-such-event", { name: "General", priceKobo: 100, capacity: 5 }),
    { code: "NOT_FOUND" }
  );
});

// ---- S04: publish and unpublish ------------------------------------------
// Replace or add to these so they match the three criteria YOUR class wrote.

test("S04: publishing an event that has a tier puts it on the public list", () => {
  const catalog = new EventCatalog();
  const { event } = eventWithTier(catalog);
  catalog.publishEvent(event.id);
  const list = catalog.listEventSummaries();
  assert.equal(list.length, 1);
  assert.equal(list[0].id, event.id);
  assert.equal(list[0].status, "PUBLISHED");
});

test("S04: publishing an event with no ticket tiers is rejected with INVALID_STATE and it stays a draft", () => {
  const catalog = new EventCatalog();
  const event = catalog.createEvent(validEvent);
  assert.throws(() => catalog.publishEvent(event.id), { code: "INVALID_STATE" });
  assert.equal(event.status, "DRAFT");
  assert.deepEqual(catalog.listEventSummaries(), []);
});

test("S04: unpublishing hides the event from the public list again", () => {
  const catalog = new EventCatalog();
  const { event } = eventWithTier(catalog);
  catalog.publishEvent(event.id);
  catalog.unpublishEvent(event.id);
  assert.deepEqual(catalog.listEventSummaries(), []);
  assert.equal(catalog.listEventSummaries({ publishedOnly: false }).length, 1);
});

test("S04: an unknown event is NOT_FOUND, and a repeated publish or unpublish is INVALID_STATE", () => {
  const catalog = new EventCatalog();
  const { event } = eventWithTier(catalog);
  assert.throws(() => catalog.publishEvent("nope"), { code: "NOT_FOUND" });
  assert.throws(() => catalog.unpublishEvent("nope"), { code: "NOT_FOUND" });
  assert.throws(() => catalog.unpublishEvent(event.id), { code: "INVALID_STATE" }); // still a draft
  catalog.publishEvent(event.id);
  assert.throws(() => catalog.publishEvent(event.id), { code: "INVALID_STATE" });
});

test("S04: a summary shows the cheapest price and the total seats left", () => {
  const catalog = new EventCatalog();
  const { event } = eventWithTier(catalog, 3);
  catalog.addTier(event.id, { name: "VIP", priceKobo: 900000, capacity: 2 });
  catalog.publishEvent(event.id);
  const [summary] = catalog.listEventSummaries();
  assert.equal(summary.cheapestPriceKobo, 500000);
  assert.equal(summary.seatsLeft, 5);
  assert.equal(summary.title, "Lagos Tech Meetup");
});

test("S04: changing a summary does not change the event itself", () => {
  const catalog = new EventCatalog();
  const { event } = eventWithTier(catalog);
  catalog.publishEvent(event.id);
  const [summary] = catalog.listEventSummaries();
  summary.title = "HACKED";
  assert.equal(event.name, "Lagos Tech Meetup");
});

// ---- S06: book tickets ---------------------------------------------------

test("S06: booking 2 of 3 seats makes a pending booking priced in whole kobo and leaves 1 seat", () => {
  const catalog = new EventCatalog();
  const { event, tier } = eventWithTier(catalog, 3);
  catalog.publishEvent(event.id);
  const booking = event.book("Ada", tier.id, 2, "BK-0001");
  assert.equal(booking.status, "PENDING");
  assert.equal(booking.quantity, 2);
  assert.equal(booking.totalKobo, 1000000);
  assert.ok(Number.isInteger(booking.totalKobo));
  assert.equal(tier.available, 1);
});

test("S06: booking more seats than are left is rejected with SOLD_OUT and nothing changes", () => {
  const catalog = new EventCatalog();
  const { event, tier } = eventWithTier(catalog, 3);
  catalog.publishEvent(event.id);
  event.book("Ada", tier.id, 2, "BK-0001"); // 1 seat left
  assert.throws(() => event.book("Bayo", tier.id, 2, "BK-0002"), { code: "SOLD_OUT" });
  assert.equal(tier.available, 1);
  assert.equal(event.bookings.size, 1);
});

test("S06: a quantity of 0, negative, fractional or more than 10 is rejected with VALIDATION", () => {
  const catalog = new EventCatalog();
  const { event, tier } = eventWithTier(catalog, 50);
  catalog.publishEvent(event.id);
  for (const bad of [0, -1, 1.5, 11, "2", NaN, undefined]) {
    assert.throws(
      () => event.book("Ada", tier.id, bad, "BK-X"),
      { code: "VALIDATION" },
      `quantity = ${String(bad)}`
    );
  }
  assert.equal(tier.available, 50);
  assert.equal(event.bookings.size, 0);
});

test("S06: the edges 1 and 10 are allowed, and an unknown tier is rejected", () => {
  const catalog = new EventCatalog();
  const { event, tier } = eventWithTier(catalog, 50);
  assert.equal(event.book("Ada", tier.id, 1, "BK-1").quantity, 1);
  assert.equal(event.book("Ada", tier.id, 10, "BK-2").quantity, 10);
  assert.throws(() => event.book("Ada", "no-such-tier", 1, "BK-3"), { code: "TICKET_TIER_NOT_FOUND" });
});
