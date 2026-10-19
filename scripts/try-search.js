// Try Build 2 by hand: node scripts/try-search.js
const { EventCatalog } = require("../src/catalog");
const { searchEvents } = require("../src/eventSearch");

const catalog = new EventCatalog();

function add(title, city, venue, startsAt, priceKobo, capacity, publish = true) {
  const event = catalog.createEvent({ title, city, venue, startsAt });
  if (priceKobo !== null) catalog.addTier(event.id, { name: "General", priceKobo, capacity });
  if (publish && priceKobo !== null) catalog.publishEvent(event.id);
}

add("Lagos Tech Meetup", "Lagos", "Yaba Hub", "2026-12-10T10:00:00Z", 500000, 40);
add("Abuja Jazz Night", "Abuja", "Jabi Lake Deck", "2026-12-05T17:00:00Z", 1500000, 100);
add("Lagos Food Fair", "Lagos", "Landmark", "2026-12-05T09:00:00Z", 200000, 120);
add("Secret Draft Party", "Lagos", "Somewhere", "2026-12-06T20:00:00Z", 100, 10, false);

const show = (label, criteria, sortBy) => {
  console.log(`\n${label}`);
  const results = searchEvents(catalog.listEventSummaries(), criteria, sortBy);
  if (results.length === 0) console.log("  (nothing found)");
  for (const e of results) console.log(`  - ${e.title} | ${e.city} | ${e.startsAt.slice(0, 10)} | ${e.cheapestPriceKobo} kobo | ${e.seatsLeft} seats`);
};

show("1. All published events, sorted by date", {}, "date");
show('2. Search "JAZZ"', { q: "JAZZ" }, "date");
show('3. City "lagos", cheapest first', { city: "lagos" }, "price");
show("4. Up to 2026-12-05 (the 5 PM event should be included)", { to: "2026-12-05" }, "date");
show("5. Most seats left first", {}, "availability");
console.log("\n6. A bad sort option:");
try { searchEvents(catalog.listEventSummaries(), {}, "popularity"); } catch (e) { console.log("  rejected with", e.code); }
console.log("\n(The 'Secret Draft Party' is a draft, so it never appears above.)");
