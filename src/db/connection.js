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
function addMissingColumns(db, table, wanted) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all().map((column) => column.name);
  if (columns.length === 0) return false; // a brand new database: schema.sql makes the table
  for (const [name, definition] of wanted) {
    if (!columns.includes(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
  }
  return true;
}

function migrate(db) {
  addMissingColumns(db, "users", [
    ["email", "TEXT"],
    ["password_hash", "TEXT"],
    ["role", "TEXT CHECK (role IN ('attendee', 'organizer', 'staff'))"],
  ]);
  // Build 8 and 9 added columns to bookings. Bookings made before that have no
  // expiry, so give the unpaid ones the normal 10 minutes counted from when they were made.
  const upgraded = addMissingColumns(db, "bookings", [
    ["expires_at", "TEXT"],
    ["cancel_reason", "TEXT CHECK (cancel_reason IN ('USER', 'EXPIRED'))"],
    ["refund_kobo", "INTEGER NOT NULL DEFAULT 0"],
    ["paid_at", "TEXT"],
    ["checked_in_at", "TEXT"],
  ]);
  if (upgraded) {
    db.exec(
      `UPDATE bookings SET expires_at = strftime('%Y-%m-%dT%H:%M:%fZ', created_at, '+10 minutes')
       WHERE status = 'PENDING' AND expires_at IS NULL`
    );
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
