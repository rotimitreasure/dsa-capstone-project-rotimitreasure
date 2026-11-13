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

const repository = createSqliteRepository(openDatabase(config.databasePath));
const paymentGateway = createMockPaymentGateway();
const eventService = createEventService({ repository });
const bookingService = createBookingService({ repository, paymentGateway });
const authService = createAuthService({ repository, secret, ttlSeconds: config.tokenTtlSeconds });
const guards = createGuards({ secret });

const router = createRouter();
registerAuthRoutes(router, { authService, guards });
registerRoutes(router, { eventService, bookingService, guards });

const server = createApp({ router, publicDir: config.publicDir });

server.listen(config.port, () => {
  console.log(`Server running at http://localhost:${server.address().port}`);
  console.log(`Database: ${config.databasePath}`);
  console.log("Open the site at the address above, or see docs/api-examples.md");
});

// Ctrl+C stops the server cleanly.
process.on("SIGINT", () => {
  console.log("\nStopping server...");
  server.close(async () => {
    await repository.close();
    process.exit(0);
  });
});
