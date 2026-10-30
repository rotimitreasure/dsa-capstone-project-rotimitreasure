// Run it:  npm run oversell
// 50 people try to book the LAST seat at the same moment.

const { openDatabase } = require("../src/db/connection");
const { SqliteRepository } = require("../src/repositories/sqlite");
const { NaiveSqliteRepository } = require("./naiveSqliteRepository");
const { createMockPaymentGateway } = require("../src/lib/mockPaymentGateway");
const { createEventService } = require("../src/services/eventService");
const { createBookingService } = require("../src/services/bookingService");

const PEOPLE = 50;
const CAPACITY = 1;

async function run(label, RepositoryClass) {
  const repository = new RepositoryClass(openDatabase(":memory:"));
  const eventService = createEventService({ repository });
  const bookingService = createBookingService({ repository, paymentGateway: createMockPaymentGateway() });

  const event = await eventService.createEvent("organizer", {
    title: "Last Seat Concert", city: "Lagos", startsAt: "2026-12-05T17:00:00Z",
  });
  const tier = await eventService.addTier("organizer", event.id, {
    name: "General", priceKobo: 500000, capacity: CAPACITY,
  });
  await eventService.publishEvent("organizer", event.id);

  // All 50 requests start in the same moment.
  const results = await Promise.allSettled(
    Array.from({ length: PEOPLE }, (_, i) =>
      bookingService.createBooking(`person-${i + 1}`, { eventId: event.id, tierId: tier.id, quantity: 1 })
    )
  );
  const won = results.filter((r) => r.status === "fulfilled").length;
  const soldOut = results.filter((r) => r.status === "rejected" && r.reason.code === "SOLD_OUT").length;
  const other = PEOPLE - won - soldOut;
  const audit = await repository.auditTier(tier.id);

  console.log(`\n${label}`);
  console.log(`  people who asked                : ${PEOPLE}`);
  console.log(`  capacity                        : ${audit.capacity}`);
  console.log(`  bookings that SUCCEEDED         : ${won}`);
  console.log(`  refused with SOLD_OUT           : ${soldOut}`);
  if (other > 0) console.log(`  failed some other way           : ${other}`);
  console.log(`  seats really booked (database)  : ${audit.bookedSeats}`);
  console.log(`  "sold" column in the tier row   : ${audit.soldColumn}`);
  console.log(audit.bookedSeats > audit.capacity
    ? `  --> OVERSOLD by ${audit.bookedSeats - audit.capacity} seats, and the "sold" column hides it!`
    : "  --> correct: exactly the seats that exist were sold.");
  await repository.close();
}

(async () => {
  console.log(`=== OVERSELL DEMO: ${PEOPLE} people, ${CAPACITY} seat ===`);
  await run("BEFORE the fix (read, check in JavaScript, then write):", NaiveSqliteRepository);
  await run("AFTER the fix (one atomic UPDATE decides who wins):", SqliteRepository);
  console.log("\n=== DEMO COMPLETE ===");
})();
