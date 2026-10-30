const test = require("node:test");
const assert = require("node:assert/strict");
const { startTestServer, assertError, eventFields } = require("./apiTestKit");

// Part 1 of the API tests: who is calling, S02, S03, S04 and S05.
const kit = startTestServer();
const { api, repository, makeDraft, makePublished, book } = kit;
test.before(kit.start);
test.after(kit.stop);

// ---- who is calling -------------------------------------------------------------

test("writes without an x-user-id header are 401 UNAUTHENTICATED", async () => {
  assertError(await api("POST", "/api/events", { body: eventFields() }), 401, "UNAUTHENTICATED");
  assertError(await api("POST", "/api/events", { user: "  ", body: eventFields() }), 401, "UNAUTHENTICATED");
  assertError(await api("POST", "/api/bookings", { body: {} }), 401, "UNAUTHENTICATED");
});

test("a strange user id is 400 VALIDATION", async () => {
  assertError(await api("POST", "/api/events", { user: "a b<script>", body: eventFields() }), 400, "VALIDATION");
});

// ---- S02: create an event ---------------------------------------------------------

test("S02: a valid event is created as a DRAFT with an id (201)", async () => {
  const res = await api("POST", "/api/events", { user: "org-1", body: eventFields() });
  assert.equal(res.status, 201);
  assert.equal(res.json.event.status, "DRAFT");
  assert.ok(res.json.event.id);
  assert.equal(res.json.event.title, "Lagos Tech Meetup");
  assert.equal(res.json.event.organizerId, "org-1");
  assert.deepEqual(res.json.event.tiers, []);
});

test("S02: a missing title or city, or a date that is not real, is 400 VALIDATION and nothing is saved", async () => {
  const before = (await repository.listEvents()).length;
  for (const bad of [
    { title: "" }, { title: undefined }, { city: "  " }, { city: undefined },
    { startsAt: "not-a-date" }, { startsAt: "2026-02-31" }, { startsAt: null }, { startsAt: 0 },
    { venue: 5 },
  ]) {
    assertError(await api("POST", "/api/events", { user: "org-1", body: eventFields(bad) }), 400, "VALIDATION");
  }
  assert.equal((await repository.listEvents()).length, before);
});

test("S02: a body that is not JSON is 400 BAD_JSON, and a JSON list is 400 VALIDATION", async () => {
  assertError(await api("POST", "/api/events", { user: "org-1", rawBody: "{ nope" }), 400, "BAD_JSON");
  assertError(await api("POST", "/api/events", { user: "org-1", rawBody: "[1,2]" }), 400, "VALIDATION");
  assertError(await api("POST", "/api/events", { user: "org-1", rawBody: "null" }), 400, "VALIDATION");
  assertError(await api("POST", "/api/events", { user: "org-1" }), 400, "VALIDATION"); // no body at all
});

test("S02: a draft is not on the public list", async () => {
  const eventId = await makeDraft("org-1", { title: "Hidden Draft Zebra" });
  const list = await api("GET", "/api/events?q=zebra");
  assert.deepEqual(list.json.events, []);
  assert.ok(eventId);
});

// ---- S03: ticket tiers ---------------------------------------------------------------

test("S03: a tier is added with 0 sold and all seats available (201)", async () => {
  const eventId = await makeDraft();
  const res = await api("POST", `/api/events/${eventId}/tiers`, {
    user: "org-1", body: { name: "General", priceKobo: 500000, capacity: 100 },
  });
  assert.equal(res.status, 201);
  assert.deepEqual(
    { ...res.json.tier, id: "x" },
    { id: "x", name: "General", priceKobo: 500000, capacity: 100, sold: 0, available: 100 }
  );
});

test("S03: a price that is not a whole number, or a capacity below 1, is 400 VALIDATION", async () => {
  const eventId = await makeDraft();
  const ok = { name: "General", priceKobo: 500000, capacity: 100 };
  for (const bad of [
    { priceKobo: 12.5 }, { priceKobo: "500" }, { priceKobo: -1 },
    { capacity: 0 }, { capacity: 1.5 }, { name: "" },
  ]) {
    assertError(await api("POST", `/api/events/${eventId}/tiers`, { user: "org-1", body: { ...ok, ...bad } }), 400, "VALIDATION");
  }
  const event = await api("GET", `/api/events/${eventId}`, { user: "org-1" });
  assert.deepEqual(event.json.event.tiers, []);
});

test("S03: a tier on an unknown event is 404 NOT_FOUND", async () => {
  assertError(
    await api("POST", "/api/events/nope/tiers", { user: "org-1", body: { name: "G", priceKobo: 1, capacity: 1 } }),
    404, "NOT_FOUND"
  );
});

test("S03: only the organizer who made the event can add a tier (403 FORBIDDEN)", async () => {
  const eventId = await makeDraft("org-1");
  const res = await api("POST", `/api/events/${eventId}/tiers`, {
    user: "someone-else", body: { name: "G", priceKobo: 1, capacity: 1 },
  });
  assertError(res, 403, "FORBIDDEN");
});

// ---- S04: publish and unpublish ---------------------------------------------------------

test("S04: publishing an event with a tier puts it on the public list", async () => {
  const { eventId } = await makePublished({ title: "Published Yak Show" });
  const list = await api("GET", "/api/events?q=yak");
  assert.deepEqual(list.json.events.map((e) => e.id), [eventId]);
  assert.equal(list.json.events[0].status, "PUBLISHED");
});

test("S04: publishing an event with no tiers is 409 INVALID_STATE and it stays a draft", async () => {
  const eventId = await makeDraft();
  assertError(await api("POST", `/api/events/${eventId}/publish`, { user: "org-1" }), 409, "INVALID_STATE");
  const event = await api("GET", `/api/events/${eventId}`, { user: "org-1" });
  assert.equal(event.json.event.status, "DRAFT");
});

test("S04: unpublishing hides the event from the public list again", async () => {
  const { eventId } = await makePublished({ title: "Unpublish Llama Show" });
  const res = await api("POST", `/api/events/${eventId}/unpublish`, { user: "org-1" });
  assert.equal(res.status, 200);
  assert.equal(res.json.event.status, "DRAFT");
  assert.deepEqual((await api("GET", "/api/events?q=llama")).json.events, []);
});

test("S04: repeating publish or unpublish is 409, an unknown event is 404, another user is 403", async () => {
  const { eventId } = await makePublished();
  assertError(await api("POST", `/api/events/${eventId}/publish`, { user: "org-1" }), 409, "INVALID_STATE");
  assertError(await api("POST", `/api/events/${eventId}/publish`, { user: "intruder" }), 403, "FORBIDDEN");
  assertError(await api("POST", `/api/events/${eventId}/unpublish`, { user: "intruder" }), 403, "FORBIDDEN");
  assertError(await api("POST", "/api/events/nope/publish", { user: "org-1" }), 404, "NOT_FOUND");
  await api("POST", `/api/events/${eventId}/unpublish`, { user: "org-1" });
  assertError(await api("POST", `/api/events/${eventId}/unpublish`, { user: "org-1" }), 409, "INVALID_STATE");
});

test("S04: a draft can only be read by its organizer", async () => {
  const eventId = await makeDraft("org-1");
  assert.equal((await api("GET", `/api/events/${eventId}`, { user: "org-1" })).status, 200);
  assertError(await api("GET", `/api/events/${eventId}`), 404, "NOT_FOUND");
  assertError(await api("GET", `/api/events/${eventId}`, { user: "other" }), 404, "NOT_FOUND");
});

// ---- S05: search, filter, sort ------------------------------------------------------------

async function searchFixtures() {
  // A unique city per call keeps these tests apart from the others.
  const city = `City${Math.random().toString(36).slice(2, 8)}`;
  const mk = (title, startsAt, priceKobo, capacity, extra = {}) =>
    makePublished({ title, city, startsAt, priceKobo, capacity, ...extra });
  await mk("Jazz Night", "2026-12-05T17:00:00Z", 1500000, 100, { venue: "Lake Deck" });
  await mk("Food Fair", "2026-12-05T09:00:00Z", 200000, 120);
  await mk("Tech Meetup", "2026-12-10T10:00:00Z", 500000, 40);
  const draft = await makeDraft("org-1", { title: "Secret Draft", city });
  return { city, draft };
}
const titlesOf = (res) => res.json.events.map((e) => e.title);

test("S05: search by text ignores capital letters and also matches the venue", async () => {
  const { city } = await searchFixtures();
  assert.deepEqual(titlesOf(await api("GET", `/api/events?city=${city}&q=JAZZ`)), ["Jazz Night"]);
  assert.deepEqual(titlesOf(await api("GET", `/api/events?city=${city}&q=lake`)), ["Jazz Night"]);
});

test("S05: filter by city, whatever the capital letters, and drafts never appear", async () => {
  const { city } = await searchFixtures();
  const res = await api("GET", `/api/events?city=${city.toUpperCase()}&sortBy=date`);
  assert.deepEqual(titlesOf(res), ["Food Fair", "Jazz Night", "Tech Meetup"]);
});

test("S05: maximum price + sort by price gives the cheapest first", async () => {
  const { city } = await searchFixtures();
  const res = await api("GET", `/api/events?city=${city}&maxPriceKobo=1500000&sortBy=price`);
  assert.deepEqual(titlesOf(res), ["Food Fair", "Tech Meetup", "Jazz Night"]);
  assert.deepEqual(titlesOf(await api("GET", `/api/events?city=${city}&maxPriceKobo=300000`)), ["Food Fair"]);
});

test("S05: 'to' a date includes an event at 5 PM that day; same-day events are in time order", async () => {
  const { city } = await searchFixtures();
  const res = await api("GET", `/api/events?city=${city}&to=2026-12-05&sortBy=date`);
  assert.deepEqual(titlesOf(res), ["Food Fair", "Jazz Night"]);
  assert.deepEqual(titlesOf(await api("GET", `/api/events?city=${city}&from=2026-12-06`)), ["Tech Meetup"]);
});

test("S05: sort by availability puts the most seats first; onlyAvailable drops sold-out events", async () => {
  const { city } = await searchFixtures();
  const res = await api("GET", `/api/events?city=${city}&sortBy=availability`);
  assert.deepEqual(titlesOf(res), ["Food Fair", "Jazz Night", "Tech Meetup"]);

  const small = await makePublished({ title: "Tiny Show", city, capacity: 1 });
  assert.equal((await book(small.eventId, small.tierId, 1)).status, 201); // now sold out
  assert.ok(titlesOf(await api("GET", `/api/events?city=${city}`)).includes("Tiny Show"));
  assert.ok(!titlesOf(await api("GET", `/api/events?city=${city}&onlyAvailable=true`)).includes("Tiny Show"));
});

test("S05: empty query values count as 'not given'", async () => {
  const { city } = await searchFixtures();
  const res = await api("GET", `/api/events?city=${city}&q=&from=&to=&maxPriceKobo=&onlyAvailable=&sortBy=`);
  assert.equal(res.status, 200);
  assert.equal(res.json.events.length, 3);
});

test("S05: a bad date, price, flag or sort option is 400 VALIDATION", async () => {
  for (const query of [
    "from=tomorrow", "to=2026-02-31", "maxPriceKobo=12.5", "maxPriceKobo=-1",
    "maxPriceKobo=abc", "onlyAvailable=yes", "sortBy=popularity", "sortBy=toString",
  ]) {
    assertError(await api("GET", `/api/events?${query}`), 400, "VALIDATION");
  }
});
