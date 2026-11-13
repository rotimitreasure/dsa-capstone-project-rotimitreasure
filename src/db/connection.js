// Opens the SQLite database (node:sqlite is built into Node, nothing to install).
//   openDatabase(":memory:")        -> a throw-away database, for tests
//   openDatabase("data/tickets.db") -> a file, so the data survives a restart

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const SCHEMA = fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8");

// A database made by Build 5 or 6 has a users table with only an id. Add the
// new columns to it (SQLite cannot do this inside schema.sql). A brand new
// database has no users table yet, so there is nothing to do.
function migrate(db) {
  const columns = db.prepare("PRAGMA table_info(users)").all().map((column) => column.name);
  if (columns.length === 0) return;
  const wanted = [
    ["email", "TEXT"],
    ["password_hash", "TEXT"],
    ["role", "TEXT CHECK (role IN ('attendee', 'organizer', 'staff'))"],
  ];
  for (const [name, definition] of wanted) {
    if (!columns.includes(name)) db.exec(`ALTER TABLE users ADD COLUMN ${name} ${definition}`);
  }
}

function openDatabase(filename = ":memory:") {
  if (filename !== ":memory:") {
    fs.mkdirSync(path.dirname(path.resolve(filename)), { recursive: true });
  }
  const db = new DatabaseSync(filename);
  db.exec("PRAGMA foreign_keys = ON"); // FOREIGN KEY rules are only checked when this is ON
  db.exec("PRAGMA busy_timeout = 5000"); // wait up to 5 s if another process is writing
  migrate(db);
  db.exec(SCHEMA);
  return db;
}

module.exports = { openDatabase };
