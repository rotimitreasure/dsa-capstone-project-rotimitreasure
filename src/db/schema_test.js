const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { openDatabase } = require("./connection");

// These tests talk to the database DIRECTLY, to prove its own rules hold,
// whatever the JavaScript does.

const CHECK = /CHECK constraint failed/;
const FOREIGN = /FOREIGN KEY constraint failed/;
const UNIQUE = /UNIQUE constraint failed/;

function freshDb() {
  const db = openDatabase(":memory:");
  db.prepare("INSERT INTO events (id, title, city, starts_at) VALUES ('e1', 'Gala', 'Lagos', '2026-12-05T17:00:00.000Z')").run();
  db.prepare("INSERT INTO ticket_tiers (id, event_id, name, price_kobo, capacity) VALUES ('t1', 'e1', 'General', 100, 5)").run();
  return db;
}
const addTier = (db, id, { eventId = "e1", name = "VIP", price = 100, capacity = 5, sold = 0 } = {}) =>
  db.prepare("INSERT INTO ticket_tiers (id, event_id, name, price_kobo, capacity, sold) VALUES (?, ?, ?, ?, ?, ?)")
    .run(id, eventId, name, price, capacity, sold);
const addBooking = (db, reference, { tier = "t1", event = "e1", quantity = 1, total = 100, status = "PENDING" } = {}) =>
  db.prepare("INSERT INTO bookings (reference, event_id, tier_id, attendee_name, quantity, total_kobo, status) VALUES (?, ?, ?, 'Ada', ?, ?, ?)")
    .run(reference, event, tier, quantity, total, status);

test("the tables exist, and foreign keys are switched ON", () => {
  const db = freshDb();
  const names = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((r) => r.name);
  assert.deepEqual(names, ["bookings", "event_images", "events", "staff_assignments", "staff_requests", "ticket_tiers", "users", "waitlist_entries"]);
  assert.equal(db.prepare("PRAGMA foreign_keys").get().foreign_keys, 1);
});

test("CHECK: a tier can never hold more sold seats than its capacity, or fewer than 0", () => {
  const db = freshDb();
  assert.throws(() => addTier(db, "t2", { capacity: 5, sold: 6 }), CHECK);
  assert.throws(() => addTier(db, "t2", { sold: -1 }), CHECK);
  assert.throws(() => db.prepare("UPDATE ticket_tiers SET sold = 6 WHERE id = 't1'").run(), CHECK);
  assert.throws(() => db.prepare("UPDATE ticket_tiers SET sold = sold - 1 WHERE id = 't1'").run(), CHECK);
  assert.equal(db.prepare("SELECT sold FROM ticket_tiers WHERE id = 't1'").get().sold, 0);
});

test("CHECK: a tier needs capacity of at least 1, a price of at least 0, and a name", () => {
  const db = freshDb();
  assert.throws(() => addTier(db, "t2", { capacity: 0 }), CHECK);
  assert.throws(() => addTier(db, "t2", { price: -1 }), CHECK);
  assert.throws(() => addTier(db, "t2", { name: "   " }), CHECK);
});

test("CHECK: an event needs a title, a city and a known status", () => {
  const db = freshDb();
  const add = (title, city, status = "DRAFT") =>
    db.prepare("INSERT INTO events (id, title, city, starts_at, status) VALUES (?, ?, ?, 'x', ?)").run(`e-${Math.random()}`, title, city, status);
  assert.throws(() => add("", "Lagos"), CHECK);
  assert.throws(() => add("Gala", "  "), CHECK);
  assert.throws(() => add("Gala", "Lagos", "ARCHIVED"), CHECK);
  assert.throws(() => db.prepare("INSERT INTO events (id, title, city, starts_at) VALUES ('e9', NULL, 'Lagos', 'x')").run(), /NOT NULL constraint failed/);
});

test("CHECK: a booking needs a quantity from 1 to 10, a total of at least 0, and a known status", () => {
  const db = freshDb();
  assert.throws(() => addBooking(db, "BK-1", { quantity: 0 }), CHECK);
  assert.throws(() => addBooking(db, "BK-1", { quantity: 11 }), CHECK);
  assert.throws(() => addBooking(db, "BK-1", { total: -1 }), CHECK);
  assert.throws(() => addBooking(db, "BK-1", { status: "FLYING" }), CHECK);
  assert.doesNotThrow(() => addBooking(db, "BK-1", { quantity: 10 }));
});

test("UNIQUE: two bookings cannot share a reference", () => {
  const db = freshDb();
  addBooking(db, "BK-1");
  assert.throws(() => addBooking(db, "BK-1"), UNIQUE);
});

test("FOREIGN KEY: a tier needs a real event, and a booking needs a real tier and event", () => {
  const db = freshDb();
  assert.throws(() => addTier(db, "t2", { eventId: "no-such-event" }), FOREIGN);
  assert.throws(() => addBooking(db, "BK-1", { tier: "no-such-tier" }), FOREIGN);
  assert.throws(() => addBooking(db, "BK-1", { event: "no-such-event" }), FOREIGN);
  assert.throws(() => db.prepare("INSERT INTO events (id, title, city, starts_at, organizer_id) VALUES ('e2', 'A', 'B', 'x', 'nobody')").run(), FOREIGN);
});

test("FOREIGN KEY: deleting an event removes its tiers and bookings, nothing is left behind", () => {
  const db = freshDb();
  addBooking(db, "BK-1");
  db.prepare("DELETE FROM events WHERE id = 'e1'").run();
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM ticket_tiers").get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM bookings").get().n, 0);
});

test("the schema can run again on an existing database without losing data", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "schema-test-"));
  const file = path.join(dir, "again.db");
  try {
    const first = openDatabase(file);
    first.prepare("INSERT INTO users (id) VALUES ('ada')").run();
    first.close();
    const second = openDatabase(file); // runs the schema a second time
    assert.equal(second.prepare("SELECT COUNT(*) AS n FROM users").get().n, 1);
    second.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
