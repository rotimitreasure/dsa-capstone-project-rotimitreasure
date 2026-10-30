// Fills the database with sample events. Run it once:  npm run seed
// It does nothing if the database already has events.

const { getConfig } = require("../src/config");
const { openDatabase } = require("../src/db/connection");
const { createSqliteRepository } = require("../src/repositories/sqlite");
const { createEventService } = require("../src/services/eventService");

const SAMPLE = [
  {
    event: { title: "Lagos Tech Meetup", city: "Lagos", venue: "Yaba Hub", startsAt: "2026-12-05T17:00:00Z" },
    tiers: [["General", 500000, 100], ["VIP", 1500000, 20]],
    publish: true,
  },
  {
    event: { title: "Abuja Jazz Night", city: "Abuja", venue: "Jabi Lake Deck", startsAt: "2026-12-12T19:00:00Z" },
    tiers: [["General", 800000, 150]],
    publish: true,
  },
  {
    event: { title: "Port Harcourt Food Fair", city: "Port Harcourt", venue: "Pleasure Park", startsAt: "2026-12-19T10:00:00Z" },
    tiers: [["Entry", 200000, 300]],
    publish: true,
  },
  {
    event: { title: "Ibadan Book Fair (draft)", city: "Ibadan", venue: "Cultural Centre", startsAt: "2027-01-16T09:00:00Z" },
    tiers: [["Entry", 100000, 80]],
    publish: false,
  },
];

(async () => {
  const { databasePath } = getConfig();
  const repository = createSqliteRepository(openDatabase(databasePath));
  const existing = (await repository.listEvents()).length;
  if (existing > 0) {
    console.log(`The database already has ${existing} event(s). Nothing to do.`);
    console.log(`(To start again, stop the server and delete ${databasePath})`);
    await repository.close();
    return;
  }

  const events = createEventService({ repository });
  for (const sample of SAMPLE) {
    const event = await events.createEvent("organizer-1", sample.event);
    for (const [name, priceKobo, capacity] of sample.tiers) {
      await events.addTier("organizer-1", event.id, { name, priceKobo, capacity });
    }
    if (sample.publish) await events.publishEvent("organizer-1", event.id);
    console.log(`Added ${sample.publish ? "PUBLISHED" : "DRAFT    "}  ${sample.event.title}`);
  }
  console.log(`Done. Database: ${databasePath}`);
  await repository.close();
})();
