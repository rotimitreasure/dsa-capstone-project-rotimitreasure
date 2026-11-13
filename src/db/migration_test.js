const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { openDatabase } = require("./connection");
const { createSqliteRepository } = require("../repositories/sqlite");

// A database made by Build 5 or 6 has a users table with ONLY an id.
// Opening it with Build 7 must upgrade it and keep every row.

const OLD_USERS = `CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);`;

function makeOldDatabase(file) {
  const schema = fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8");
  const oldSchema = schema.replace(/CREATE TABLE IF NOT EXISTS users \([\s\S]*?\);\nCREATE UNIQUE INDEX[^\n]*\n/, OLD_USERS + "\n");
  assert.ok(oldSchema.includes("id TEXT PRIMARY KEY,\n  created_at") && !oldSchema.includes("password_hash  TEXT"), "the old schema was built");
  const db = new DatabaseSync(file);
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(oldSchema);
  db.prepare("INSERT INTO users (id) VALUES ('organizer-1')").run(); // a user from the x-user-id days
  db.prepare("INSERT INTO events (id, title, city, starts_at, status, organizer_id) VALUES ('e1', 'Old Gala', 'Lagos', '2026-12-05T17:00:00.000Z', 'PUBLISHED', 'organizer-1')").run();
  db.prepare("INSERT INTO ticket_tiers (id, event_id, name, price_kobo, capacity, sold) VALUES ('t1', 'e1', 'General', 100, 5, 2)").run();
  db.close();
}

test("an old database is upgraded: new columns appear and every old row is kept", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "migrate-"));
  const file = path.join(dir, "old.db");
  try {
    makeOldDatabase(file);
    const db = openDatabase(file);
    const columns = db.prepare("PRAGMA table_info(users)").all().map((c) => c.name);
    for (const wanted of ["id", "email", "password_hash", "role", "created_at"]) assert.ok(columns.includes(wanted), wanted);

    const repository = createSqliteRepository(db);
    const old = await repository.getEvent("e1");
    assert.equal(old.name, "Old Gala");
    assert.equal(old.organizerId, "organizer-1");
    assert.equal(old.ticketTiers.get("t1").sold, 2);
    assert.equal(db.prepare("SELECT email FROM users WHERE id = 'organizer-1'").get().email, null);
    assert.equal(await repository.findUserByEmail("organizer-1"), null, "an old user has no email, so cannot log in");

    await repository.createUser({ id: "u1", email: "ada@example.com", passwordHash: "scrypt$x", role: "attendee" });
    await assert.rejects(() => repository.createUser({ id: "u2", email: "ada@example.com", passwordHash: "x", role: "attendee" }), { code: "EMAIL_TAKEN" });
    assert.throws(() => db.prepare("INSERT INTO users (id, email, role) VALUES ('u3', 'x@y.com', 'admin')").run(), /CHECK constraint failed/);
    db.prepare("INSERT INTO users (id) VALUES ('another-old-one')").run(); // several users without an email are fine
    db.prepare("INSERT INTO users (id) VALUES ('and-another')").run();
    db.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("opening an upgraded database again changes nothing", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "migrate-"));
  const file = path.join(dir, "old.db");
  try {
    makeOldDatabase(file);
    openDatabase(file).close();
    const again = openDatabase(file);
    assert.equal(again.prepare("SELECT COUNT(*) AS n FROM users").get().n, 1);
    assert.equal(again.prepare("SELECT name FROM sqlite_master WHERE name = 'idx_users_email'").all().length, 1);
    again.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a brand new database has the same users table as an upgraded one", () => {
  const fresh = openDatabase(":memory:");
  const columns = fresh.prepare("PRAGMA table_info(users)").all().map((c) => c.name);
  assert.deepEqual(columns, ["id", "email", "password_hash", "role", "created_at"]);
  assert.throws(() => fresh.prepare("INSERT INTO users (id, email, role) VALUES ('u', 'a@b.com', 'admin')").run(), /CHECK constraint failed/);
  fresh.prepare("INSERT INTO users (id, email) VALUES ('u1', 'a@b.com')").run();
  assert.throws(() => fresh.prepare("INSERT INTO users (id, email) VALUES ('u2', 'a@b.com')").run(), /UNIQUE constraint failed: users\.email/);
});
