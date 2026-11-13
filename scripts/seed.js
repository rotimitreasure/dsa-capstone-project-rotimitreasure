// Fills the database with sample events. Run it once:  npm run seed
// It does nothing if the database already has events.

const { randomBytes } = require("node:crypto");
const { getConfig } = require("../src/config");
const { openDatabase } = require("../src/db/connection");
const { createSqliteRepository } = require("../src/repositories/sqlite");
const { createEventService } = require("../src/services/eventService");
const { createAuthService } = require("../src/services/authService");

// A demo organizer so you can log in and look around. FOR PRACTICE ONLY:
// a real site would never publish a password like this.
const DEMO = { email: "organizer@example.com", password: "Organizer#2026", role: "organizer" };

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
  // The token this makes is not used, so any secret will do.
  const auth = createAuthService({ repository, secret: randomBytes(32).toString("hex") });
  let organizer;
  try {
    organizer = (await auth.signup(DEMO)).user;
  } catch (error) {
    if (error.code !== "EMAIL_TAKEN") throw error;
    organizer = (await auth.login(DEMO)).user; // the demo account is already there
  }

  for (const sample of SAMPLE) {
    const event = await events.createEvent(organizer.id, sample.event);
    for (const [name, priceKobo, capacity] of sample.tiers) {
      await events.addTier(organizer.id, event.id, { name, priceKobo, capacity });
    }
    if (sample.publish) await events.publishEvent(organizer.id, event.id);
    console.log(`Added ${sample.publish ? "PUBLISHED" : "DRAFT    "}  ${sample.event.title}`);
  }
  console.log(`Done. Database: ${databasePath}`);
  console.log(`Demo organizer (practice only): ${DEMO.email}  password: ${DEMO.password}`);
  await repository.close();
})();
