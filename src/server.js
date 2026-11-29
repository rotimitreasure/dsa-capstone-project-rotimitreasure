// Start the server:  npm start        (or:  PORT=4000 npm start)
//
// This file only PLUGS THE PARTS TOGETHER:
//   database -> repository (+ payment gateway) -> services -> routes -> server
const { randomBytes } = require("node:crypto");
const { getConfig } = require("./config");
const { createApp } = require("./http/app");
const { createRouter } = require("./http/router");
const { registerRoutes } = require("./http/routes");
const { registerAuthRoutes } = require("./http/authRoutes");
const { createGuards } = require("./http/guards");
const { openDatabase } = require("./db/connection");
const { createSqliteRepository } = require("./repositories/sqlite");
const { createMockPaymentGateway } = require("./lib/mockPaymentGateway");
const { createEventService } = require("./services/eventService");
const { createBookingService } = require("./services/bookingService");
const { createAuthService } = require("./services/authService");
const { createWaitlistService } = require("./services/waitlistService");
const { createCheckinService } = require("./services/checkinService");
const { createStaffRequestService } = require("./services/staffRequestService");
const { createRateLimiter } = require("./lib/rateLimit");
const { createClock } = require("./lib/clock");
const { startMaintenance } = require("./jobs/maintenance");

let config;
try {
  config = getConfig();
} catch (error) {
  console.error(`Cannot start: ${error.message}`);
  process.exit(1);
}

// The token secret comes from the environment. If there is none, make a random
// one: that is safe, but everybody must log in again each time the server restarts.
let secret = config.tokenSecret;
if (secret === null) {
  secret = randomBytes(32).toString("hex");
  console.warn("No TOKEN_SECRET set: using a random one. Logins end when the server restarts.");
}

// The QR codes use their OWN secret. A random one would make every ticket already
// issued useless after a restart, so set TICKET_SECRET for real use.
let ticketSecret = config.ticketSecret;
if (ticketSecret === null) {
  ticketSecret = randomBytes(32).toString("hex");
  console.warn("No TICKET_SECRET set: using a random one. QR codes made before a restart stop working.");
}

const clock = createClock();
const repository = createSqliteRepository(openDatabase(config.databasePath), { clock, offerSeconds: config.offerSeconds });
const paymentGateway = createMockPaymentGateway();
const eventService = createEventService({ repository });
const bookingService = createBookingService({ repository, paymentGateway, clock, holdSeconds: config.holdSeconds, ticketSecret });
const waitlistService = createWaitlistService({ repository, bookingService, clock, holdSeconds: config.holdSeconds });
const checkinService = createCheckinService({ repository, ticketSecret, clock });
const staffRequestService = createStaffRequestService({ repository });
// Login, sign-up and door scans are limited per address.
const limiter = {
  login: createRateLimiter({ max: 10, windowMs: 60_000 }),
  signup: createRateLimiter({ max: 10, windowMs: 60_000 }),
  checkin: createRateLimiter({ max: 120, windowMs: 60_000 }),
};
const authService = createAuthService({ repository, secret, ttlSeconds: config.tokenTtlSeconds });
const guards = createGuards({ secret });

const router = createRouter();
registerAuthRoutes(router, { authService, guards, limiter });
registerRoutes(router, { eventService, bookingService, waitlistService, checkinService, staffRequestService, guards, limiter });

const server = createApp({ router, publicDir: config.publicDir, trustProxy: config.trustProxy });
// On a host whose disk is wiped on restart (Render's free plan), put the demo data back by itself.
// It only runs when there are NO events yet, so it never touches real data.
async function seedIfEmpty(port) {
  const base = `http://127.0.0.1:${port}`;
  const { events } = await (await fetch(`${base}/api/events`)).json();
  if (events.length > 0) return;
  console.log("The database is empty: adding the demo data...");
  await require("../scripts/seed-demo").seedDemo(base, console.log);
}

const stopMaintenance = startMaintenance({ repository, clock, everySeconds: config.maintenanceSeconds });

server.listen(config.port, () => {
  console.log(`Server running at http://localhost:${server.address().port}`);
  console.log(`Database: ${config.databasePath}`);
  console.log("Open the site at the address above, or see docs/api-examples.md");
  if (config.autoSeed) seedIfEmpty(server.address().port).catch((error) => console.error("Auto-seed failed:", error.message));
});

// Ctrl+C stops the server cleanly.
function shutdown() {
  console.log("\nStopping server...");
  stopMaintenance();
  server.close(async () => {
    await repository.close();
    process.exit(0);
  });
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown); // Render stops the server with SIGTERM
