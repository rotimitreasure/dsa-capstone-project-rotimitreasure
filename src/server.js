// Start the server:  npm start        (or:  PORT=4000 npm start)
//
// This file only PLUGS THE PARTS TOGETHER:
//   database -> repository (+ payment gateway) -> services -> routes -> server
const { getConfig } = require("./config");
const { createApp } = require("./http/app");
const { createRouter } = require("./http/router");
const { registerRoutes } = require("./http/routes");
const { openDatabase } = require("./db/connection");
const { createSqliteRepository } = require("./repositories/sqlite");
const { createMockPaymentGateway } = require("./lib/mockPaymentGateway");
const { createEventService } = require("./services/eventService");
const { createBookingService } = require("./services/bookingService");

let config;
try {
  config = getConfig();
} catch (error) {
  console.error(`Cannot start: ${error.message}`);
  process.exit(1);
}

const repository = createSqliteRepository(openDatabase(config.databasePath));
const paymentGateway = createMockPaymentGateway();
const eventService = createEventService({ repository });
const bookingService = createBookingService({ repository, paymentGateway });

const router = createRouter();
registerRoutes(router, { eventService, bookingService });

const server = createApp({ router, publicDir: config.publicDir });

server.listen(config.port, () => {
  console.log(`Server running at http://localhost:${server.address().port}`);
  console.log(`Database: ${config.databasePath}`);
  console.log("Try:  /health   or see docs/api-examples.md");
});

// Ctrl+C stops the server cleanly.
process.on("SIGINT", () => {
  console.log("\nStopping server...");
  server.close(async () => {
    await repository.close();
    process.exit(0);
  });
});
