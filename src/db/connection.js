// Opens the SQLite database (node:sqlite is built into Node, nothing to install).
//   openDatabase(":memory:")        -> a throw-away database, for tests
//   openDatabase("data/tickets.db") -> a file, so the data survives a restart

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const SCHEMA = fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8");

function openDatabase(filename = ":memory:") {
  if (filename !== ":memory:") {
    fs.mkdirSync(path.dirname(path.resolve(filename)), { recursive: true });
  }
  const db = new DatabaseSync(filename);
  db.exec("PRAGMA foreign_keys = ON"); // FOREIGN KEY rules are only checked when this is ON
  db.exec("PRAGMA busy_timeout = 5000"); // wait up to 5 s if another process is writing
  db.exec(SCHEMA);
  return db;
}

module.exports = { openDatabase };
