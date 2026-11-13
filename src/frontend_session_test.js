const test = require("node:test");
const assert = require("node:assert/strict");
const { load } = require("./frontend_kit");

// session.js (who is logged in), the account and organizer form rules, and the status words.

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const tokenExpiringAt = (seconds) => `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: "u1", role: "attendee", iat: 1, exp: seconds })}.signature`;
const NOW = 1_800_000_000_000; // milliseconds
const USER = { id: "u1", email: "ada@example.com", role: "attendee" };

function fakeStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return { data, getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k) };
}
const KEY = "ticketing.session";

test("a saved login comes back, with the user, until the token expires", async () => {
  const { createSession } = await load("session.js");
  const storage = fakeStorage();
  const session = createSession(storage, () => NOW);
  assert.equal(session.get(), null);
  assert.equal(session.isLoggedIn(), false);
  const token = tokenExpiringAt(NOW / 1000 + 3600);
  session.set(token, USER);
  assert.deepEqual(session.get(), { token, user: USER });
  assert.equal(session.getToken(), token);
  assert.deepEqual(session.getUser(), USER);
  assert.equal(session.isLoggedIn(), true);
  session.clear();
  assert.equal(session.get(), null);
});

test("an expired login is treated as logged out, and is removed from storage", async () => {
  const { createSession } = await load("session.js");
  const storage = fakeStorage();
  const early = createSession(storage, () => NOW);
  early.set(tokenExpiringAt(NOW / 1000 + 60), USER);
  assert.equal(createSession(storage, () => NOW + 59_000).isLoggedIn(), true);
  const later = createSession(storage, () => NOW + 60_000);
  assert.equal(later.isLoggedIn(), false);
  assert.equal(storage.getItem(KEY), null, "the stale login was thrown away");
});

test("damaged or odd storage never crashes: it just means 'not logged in'", async () => {
  const { createSession } = await load("session.js");
  const bad = ["not json", "null", "[]", "{}", '{"token":"x"}', '{"token":"a.b.c","user":{}}', JSON.stringify({ token: "no-dots", user: USER }),
    JSON.stringify({ token: tokenExpiringAt(NOW / 1000 + 100), user: { id: 5, email: "a@b.c", role: "x" } }),
    JSON.stringify({ token: `${b64({})}.${b64({ exp: "soon" })}.sig`, user: USER })];
  for (const raw of bad) assert.equal(createSession(fakeStorage({ [KEY]: raw }), () => NOW).get(), null, raw.slice(0, 40));
  const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); }, removeItem: () => { throw new Error("blocked"); } };
  const session = createSession(broken, () => NOW);
  assert.equal(session.get(), null);
  assert.doesNotThrow(() => session.set("a.b.c", USER));
  assert.doesNotThrow(() => session.clear());
});

test("only the fields we need are kept from storage (nothing extra comes back)", async () => {
  const { createSession } = await load("session.js");
  const token = tokenExpiringAt(NOW / 1000 + 100);
  const storage = fakeStorage({ [KEY]: JSON.stringify({ token, user: { ...USER, isAdmin: true, password: "x" } }) });
  assert.deepEqual(createSession(storage, () => NOW).get().user, USER);
});

test("tokenExpiry reads the expiry from a token, and gives null for rubbish", async () => {
  const { tokenExpiry } = await load("session.js");
  assert.equal(tokenExpiry(tokenExpiringAt(12345)), 12345);
  for (const bad of ["", "abc", "a.b.c", null, undefined, 5, `${b64({})}.${b64({ exp: "x" })}.s`]) assert.equal(tokenExpiry(bad), null, String(bad));
});

test("safeNext only ever returns one of OUR OWN pages (no open redirect)", async () => {
  const { safeNext } = await load("session.js");
  for (const good of ["index.html", "tickets.html", "organizer.html", "event.html?id=abc-123", "event.html?id=a%20b&x=1"]) assert.equal(safeNext(good), good);
  for (const bad of ["https://evil.example", "http://evil.example/x.html", "//evil.example", "///evil.example", "javascript:alert(1)", "data:text/html,x",
    "/etc/passwd", "/index.html", "../index.html", "..%2Findex.html", "event.html?id=<script>", "index.html#x", "evil.example/index.html", "index.html ", "\nindex.html",
    "login.html", "login.html?next=x", "", " ", null, undefined, 5, {}, "a".repeat(300) + ".html"]) {
    assert.equal(safeNext(bad), "index.html", JSON.stringify(bad)?.slice(0, 40));
  }
  assert.equal(safeNext("//evil.example", "tickets.html"), "tickets.html");
});

// ---- the forms --------------------------------------------------------------------------------------------

test("lagosLocalToIso: Nigerian time (UTC+1) becomes UTC, including the case with no seconds", async () => {
  const { lagosLocalToIso } = await load("rules.js");
  assert.equal(lagosLocalToIso("2026-12-05T18:00"), "2026-12-05T17:00:00.000Z"); // what a date picker sends
  assert.equal(lagosLocalToIso("2026-12-05T18:00:30"), "2026-12-05T17:00:30.000Z");
  assert.equal(lagosLocalToIso("2026-12-05T00:30"), "2026-12-04T23:30:00.000Z"); // the day changes
  assert.equal(lagosLocalToIso("2026-03-01T00:30"), "2026-02-28T23:30:00.000Z"); // the month changes
  assert.equal(lagosLocalToIso("2027-01-01T00:00"), "2026-12-31T23:00:00.000Z"); // the year changes
  assert.equal(lagosLocalToIso("2028-02-29T12:00"), "2028-02-29T11:00:00.000Z"); // a leap day
  for (const bad of ["2026-02-31T10:00", "2027-02-29T10:00", "2026-13-01T10:00", "2026-12-05T24:00", "2026-12-05T18:60", "2026-12-05T18:00:60",
    "2026-12-05", "18:00", "", "tomorrow", null, undefined, "2026-12-05 18:00", "2026-12-05T18:00Z"]) {
    assert.equal(lagosLocalToIso(bad), null, String(bad));
  }
});

test("parseEventForm: messages for the wrong fields, and a value ready for the API", async () => {
  const { parseEventForm } = await load("rules.js");
  const good = parseEventForm({ title: " Gala ", city: " Lagos ", venue: " Hall ", when: "2026-12-05T18:00" });
  assert.deepEqual(good.errors, {});
  assert.deepEqual(good.value, { title: "Gala", city: "Lagos", venue: "Hall", startsAt: "2026-12-05T17:00:00.000Z" });
  assert.deepEqual(Object.keys(parseEventForm({}).errors).sort(), ["city", "title", "when"]);
  assert.equal(parseEventForm({ title: "x", city: "y", when: "2026-02-31T10:00" }).errors.when, "Choose the date and time.");
  assert.deepEqual(parseEventForm({ title: "x", city: "y", when: "2026-12-05T18:00" }).errors, {}, "the venue is optional");
});

test("parseTierForm: naira become kobo, 0 is free, and bad numbers are refused", async () => {
  const { parseTierForm } = await load("rules.js");
  assert.deepEqual(parseTierForm({ name: " General ", price: "5000", capacity: "100" }), { errors: {}, value: { name: "General", priceKobo: 500000, capacity: 100 } });
  assert.deepEqual(parseTierForm({ name: "Free", price: "0", capacity: "1" }).errors, {});
  for (const price of ["", "12.5", "-5", "5,000", "abc", "1234567890"]) assert.ok(parseTierForm({ name: "x", price, capacity: "5" }).errors.price, price);
  for (const capacity of ["", "0", "-1", "1.5", "abc", "1234567"]) assert.ok(parseTierForm({ name: "x", price: "1", capacity }).errors.capacity, capacity);
  assert.ok(parseTierForm({ name: "  ", price: "1", capacity: "1" }).errors.name);
});

test("validateSignup and validateLogin check the basics on the screen", async () => {
  const { validateSignup, validateLogin } = await load("rules.js");
  assert.deepEqual(validateSignup({ email: "ada@example.com", password: "12345678" }), {});
  assert.deepEqual(validateSignup({ email: "ada@example.com", password: "x".repeat(128) }), {});
  assert.match(validateSignup({ email: "ada@example.com", password: "1234567" }).password, /at least 8/);
  assert.match(validateSignup({ email: "ada@example.com", password: "x".repeat(129) }).password, /at most 128/);
  for (const bad of ["", "ada", "ada@", "@x.com", "a b@x.com", "a@b"]) assert.ok(validateSignup({ email: bad, password: "12345678" }).email, bad);
  assert.deepEqual(validateLogin({ email: "ada@example.com", password: "x" }), {});
  assert.deepEqual(Object.keys(validateLogin({})).sort(), ["email", "password"]);
});

test("describeBookingStatus gives words and a style for every status", async () => {
  const { describeBookingStatus } = await load("format.js");
  assert.deepEqual(describeBookingStatus("PAID"), { text: "Paid", badge: "badge-ok" });
  assert.equal(describeBookingStatus("PENDING").text, "Waiting for payment");
  assert.equal(describeBookingStatus("CANCELLED").text, "Cancelled");
  assert.equal(describeBookingStatus("CHECKED_IN").text, "Checked in");
  assert.equal(describeBookingStatus("REFUNDED").text, "Refunded");
  assert.equal(describeBookingStatus("WEIRD").text, "WEIRD");
});
