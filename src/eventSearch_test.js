const test = require("node:test");
const assert = require("node:assert/strict");
const { filterEvents, sortEvents, searchEvents } = require("./eventSearch");
const { EventCatalog } = require("./catalog");

// Small hand-made summaries. Frozen, so ANY attempt to change them throws an error.
function ev(id, title, city, startsAt, cheapestPriceKobo, seatsLeft, venue = 'Main Hall') {
  return Object.freeze({ id, title, city, venue, startsAt, status: 'published', cheapestPriceKobo, seatsLeft });
}
const lagosTech = ev('1', 'Lagos Tech Meetup', 'Lagos', '2026-12-10T10:00:00.000Z', 500000, 40);
const abujaJazz = ev('2', 'Abuja Jazz Night', 'Abuja', '2026-12-05T17:00:00.000Z', 1500000, 0, 'Jabi Lake Deck');
const lagosFood = ev('3', 'Lagos Food Fair', 'Lagos', '2026-12-05T09:00:00.000Z', 200000, 120);
const freeTalk = ev('4', 'Open Mic', 'Abuja', '2026-12-20T18:00:00.000Z', null, 0); // no tiers
const all = Object.freeze([lagosTech, abujaJazz, lagosFood, freeTalk]);
const titles = (list) => list.map((e) => e.title);

// ---- S05: filtering ----------------------------------------------------------

test('S05: searching "JAZZ" returns only Abuja Jazz Night (ignores capital letters)', () => {
  assert.deepEqual(titles(filterEvents(all, { q: 'JAZZ' })), ['Abuja Jazz Night']);
});

test('S05: the search text also matches the venue', () => {
  assert.deepEqual(titles(filterEvents(all, { q: 'jabi' })), ['Abuja Jazz Night']);
});

test('S05: filtering by city "lagos" returns only Lagos events, whatever the capital letters', () => {
  assert.deepEqual(titles(filterEvents(all, { city: 'lagos' })), ['Lagos Tech Meetup', 'Lagos Food Fair']);
  assert.deepEqual(titles(filterEvents(all, { city: 'LAGOS' })), ['Lagos Tech Meetup', 'Lagos Food Fair']);
});

test('S05: city must match exactly, not just contain the text', () => {
  assert.deepEqual(filterEvents(all, { city: 'Lag' }), []);
});

test('S05: a maximum price keeps events whose cheapest tier is within it, and drops events with no tiers', () => {
  assert.deepEqual(titles(filterEvents(all, { maxPriceKobo: 500000 })), ['Lagos Tech Meetup', 'Lagos Food Fair']);
  // 0 is a valid maximum. Nothing here is free, and "no tiers" is NOT free.
  assert.deepEqual(filterEvents(all, { maxPriceKobo: 0 }), []);
});

test('S05: a maximum price with sort by price gives the cheapest first', () => {
  const result = searchEvents(all, { maxPriceKobo: 1500000 }, 'price');
  assert.deepEqual(titles(result), ['Lagos Food Fair', 'Lagos Tech Meetup', 'Abuja Jazz Night']);
});

test('S05: filtering up to the date 2026-12-05 includes an event at 5 PM that day', () => {
  const result = filterEvents(all, { to: '2026-12-05' });
  assert.deepEqual(titles(result).sort(), ['Abuja Jazz Night', 'Lagos Food Fair']);
});

test('S05: "from" and "to" are inclusive, and a full timestamp is used exactly', () => {
  assert.deepEqual(titles(filterEvents(all, { from: '2026-12-10', to: '2026-12-20' })), ['Lagos Tech Meetup', 'Open Mic']);
  assert.deepEqual(titles(filterEvents(all, { from: '2026-12-05T17:00:00.000Z', to: '2026-12-05T17:00:00.000Z' })), ['Abuja Jazz Night']);
  assert.deepEqual(filterEvents(all, { to: '2026-12-04' }), []);
});

test('S05: onlyAvailable leaves out events with no seats left', () => {
  assert.deepEqual(titles(filterEvents(all, { onlyAvailable: true })), ['Lagos Tech Meetup', 'Lagos Food Fair']);
});

test('S05: several criteria are combined with AND', () => {
  assert.deepEqual(titles(filterEvents(all, { city: 'lagos', maxPriceKobo: 300000 })), ['Lagos Food Fair']);
});

test('S05: no criteria, or empty criteria, returns everything (as a new list)', () => {
  assert.deepEqual(filterEvents(all), [...all]);
  assert.deepEqual(filterEvents(all, {}), [...all]);
  assert.notEqual(filterEvents(all, {}), all);
});

// ---- S05: sorting ------------------------------------------------------------

test('S05: sort by date puts the earlier event first', () => {
  assert.deepEqual(titles(sortEvents(all, 'date')), [
    'Lagos Food Fair', // 9 AM on 5 Dec
    'Abuja Jazz Night', // 5 PM on 5 Dec
    'Lagos Tech Meetup',
    'Open Mic',
  ]);
});

test('S05: two events on the same day stay in title order', () => {
  const sameTime = [
    ev('b', 'Zebra Party', 'Lagos', '2026-12-05T17:00:00.000Z', 100, 1),
    ev('a', 'Apple Party', 'Lagos', '2026-12-05T17:00:00.000Z', 100, 1),
  ];
  assert.deepEqual(titles(sortEvents(sameTime, 'date')), ['Apple Party', 'Zebra Party']);
});

test('S05: sort by price is cheapest first, with no-price events last', () => {
  assert.deepEqual(titles(sortEvents(all, 'price')), [
    'Lagos Food Fair',
    'Lagos Tech Meetup',
    'Abuja Jazz Night',
    'Open Mic',
  ]);
});

test('S05: no-price events go last wherever they start in the list', () => {
  const expected = ['Lagos Food Fair', 'Lagos Tech Meetup', 'Abuja Jazz Night', 'Open Mic'];
  assert.deepEqual(titles(sortEvents([freeTalk, abujaJazz, lagosTech, lagosFood], 'price')), expected);
  assert.deepEqual(titles(sortEvents([...all].reverse(), 'price')), expected);
  assert.deepEqual(titles(sortEvents([abujaJazz, freeTalk, lagosFood, lagosTech], 'price')), expected);
});

test('S05: sort by availability is most seats left first', () => {
  assert.deepEqual(titles(sortEvents(all, 'availability')), [
    'Lagos Food Fair', // 120
    'Lagos Tech Meetup', // 40
    'Abuja Jazz Night', // 0, then title order
    'Open Mic', // 0
  ]);
});

test('S05: ties are broken by title, then by id, whatever order the list arrives in', () => {
  const twins = [
    ev('9', 'Same Title', 'Lagos', '2026-12-05T17:00:00.000Z', 100, 5),
    ev('1', 'Same Title', 'Lagos', '2026-12-05T17:00:00.000Z', 100, 5),
    ev('5', 'Same Title', 'Lagos', '2026-12-05T17:00:00.000Z', 100, 5),
  ];
  for (const by of ['date', 'price', 'availability']) {
    assert.deepEqual(sortEvents(twins, by).map((e) => e.id), ['1', '5', '9'], by);
    assert.deepEqual(sortEvents([...twins].reverse(), by).map((e) => e.id), ['1', '5', '9'], by);
  }
});

test('S05: sorting is stable for events that are fully equal (same list in, same order out)', () => {
  const identical = [
    ev('x', 'Same', 'Lagos', '2026-12-05T17:00:00.000Z', 100, 5),
    ev('x', 'Same', 'Lagos', '2026-12-05T17:00:00.000Z', 100, 5),
  ];
  const sorted = sortEvents(identical, 'date');
  assert.equal(sorted[0], identical[0]);
  assert.equal(sorted[1], identical[1]);
});

// ---- S05: the original list is never changed ------------------------------------

test('S05: the original list is unchanged after searching, filtering and sorting', () => {
  const before = JSON.stringify(all);
  const copy = [...all];
  filterEvents(all, { city: 'lagos', q: 'tech', maxPriceKobo: 1 });
  sortEvents(all, 'price');
  sortEvents(all, 'availability');
  searchEvents(all, { city: 'abuja' }, 'date');
  assert.equal(JSON.stringify(all), before);
  assert.deepEqual([...all], copy); // same events, same order
});

test('S05: sortEvents returns a new array even when the list is already in order', () => {
  const sorted = sortEvents(all, 'date');
  assert.notEqual(sorted, all);
});

test('S05: an empty list works for every function', () => {
  assert.deepEqual(filterEvents([], { q: 'x' }), []);
  assert.deepEqual(sortEvents([], 'date'), []);
  assert.deepEqual(searchEvents([], { city: 'Lagos' }, 'price'), []);
});

// ---- S05: errors -------------------------------------------------------------------

test('S05: a bad date is rejected with VALIDATION, even for an empty list', () => {
  for (const bad of ['tomorrow', '2026-02-31', '2026-13-01', '05/12/2026', 12345, '']) {
    assert.throws(() => filterEvents(all, { from: bad }), { code: 'VALIDATION' }, `from = ${String(bad)}`);
    assert.throws(() => filterEvents([], { to: bad }), { code: 'VALIDATION' }, `to = ${String(bad)}`);
  }
});

test('S05: a price that is not a whole number is rejected with VALIDATION', () => {
  for (const bad of [12.5, '500', -1, NaN, Infinity]) {
    assert.throws(() => filterEvents(all, { maxPriceKobo: bad }), { code: 'VALIDATION' }, `max = ${String(bad)}`);
  }
});

test('S05: an unknown sort option is rejected with VALIDATION', () => {
  assert.throws(() => sortEvents(all, 'popularity'), { code: 'VALIDATION' });
  assert.throws(() => sortEvents(all, undefined), { code: 'VALIDATION' });
  assert.throws(() => sortEvents(all, 'toString'), { code: 'VALIDATION' });
  assert.throws(() => searchEvents(all, {}, 'nope'), { code: 'VALIDATION' });
});

test('S05: text criteria that are not text, and a non-boolean onlyAvailable, are rejected with VALIDATION', () => {
  assert.throws(() => filterEvents(all, { q: 5 }), { code: 'VALIDATION' });
  assert.throws(() => filterEvents(all, { city: {} }), { code: 'VALIDATION' });
  assert.throws(() => filterEvents(all, { onlyAvailable: 'yes' }), { code: 'VALIDATION' });
  assert.throws(() => filterEvents('not a list', {}), { code: 'VALIDATION' });
});

// ---- the whole chain: catalog -> public list -> search -------------------------

test("S05: only published events reach the search, end to end", () => {
  const catalog = new EventCatalog();
  const make = (title, city, priceKobo) => {
    const event = catalog.createEvent({ title, city, venue: "Hall", startsAt: "2026-12-05T17:00:00.000Z" });
    if (priceKobo !== null) catalog.addTier(event.id, { name: "General", priceKobo, capacity: 10 });
    return event;
  };
  const jazz = make("Abuja Jazz Night", "Abuja", 1500000);
  const tech = make("Lagos Tech Meetup", "Lagos", 500000);
  make("Secret Draft", "Lagos", 100); // never published
  catalog.publishEvent(jazz.id);
  catalog.publishEvent(tech.id);

  const result = searchEvents(catalog.listEventSummaries(), { city: "lagos" }, "price");
  assert.deepEqual(titles(result), ["Lagos Tech Meetup"]);
});
