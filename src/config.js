// Settings come from environment variables, with safe defaults.
//   PORT=4000 npm start
//   DB_PATH=/some/where/tickets.db npm start      (":memory:" = forget everything on exit)
//   TOKEN_SECRET=<32 or more random characters> npm start   (signs the login tokens)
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

  // The secret that signs login tokens. It must come from the environment,
  // never from the code. Without one the server makes a random one at start-up.
  const tokenSecret = env.TOKEN_SECRET && env.TOKEN_SECRET.trim() !== "" ? env.TOKEN_SECRET.trim() : null;
  if (tokenSecret !== null && tokenSecret.length < 32) {
    throw new Error("TOKEN_SECRET must be at least 32 characters long");
  }
  const ttl = env.TOKEN_TTL_SECONDS ?? "7200";
  if (!/^\d+$/.test(ttl) || Number(ttl) < 60) {
    throw new Error("TOKEN_TTL_SECONDS must be a whole number of at least 60");
  }

  return {
    tokenSecret,
    tokenTtlSeconds: Number(ttl),
    port,
    publicDir: path.join(__dirname, "..", "public"),
    databasePath,
  };
}

module.exports = { getConfig, DEFAULT_PORT };
