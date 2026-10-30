// Settings come from environment variables, with safe defaults.
//   PORT=4000 npm start
//   DB_PATH=/some/where/tickets.db npm start      (":memory:" = forget everything on exit)
const path = require("node:path");

const DEFAULT_PORT = 3000;

function getConfig(env = process.env) {
  let port = DEFAULT_PORT;
  const raw = env.PORT;
  if (raw !== undefined && raw !== "") {
    if (!/^\d+$/.test(raw) || Number(raw) > 65535) {
      throw new Error(`PORT must be a whole number from 0 to 65535 (got "${raw}")`);
    }
    port = Number(raw);
  }
  const databasePath =
    env.DB_PATH && env.DB_PATH.trim() !== ""
      ? env.DB_PATH.trim()
      : path.join(__dirname, "..", "data", "ticketing.db");

  return {
    port,
    publicDir: path.join(__dirname, "..", "public"),
    databasePath,
  };
}

module.exports = { getConfig, DEFAULT_PORT };
