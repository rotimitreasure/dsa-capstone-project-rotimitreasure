// Start the server:  npm start        (or:  PORT=4000 npm start)
const { getConfig } = require("./config");
const { createApp } = require("./http/app");

let config;
try {
  config = getConfig();
} catch (error) {
  console.error(`Cannot start: ${error.message}`);
  process.exit(1);
}

const server = createApp({ publicDir: config.publicDir });

server.listen(config.port, () => {
  console.log(`Server running at http://localhost:${server.address().port}`);
  console.log("Try:  /health");
});

// Ctrl+C stops the server cleanly.
process.on("SIGINT", () => {
  console.log("\nStopping server...");
  server.close(() => process.exit(0));
});
