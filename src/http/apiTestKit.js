// Shared helpers for the API tests (this file has no tests of its own).
// It starts the REAL server with a fresh in-memory repository, real accounts
// and real signed tokens, and gives the test files small helper functions.
//
//   api("POST", "/api/events", { user: "org-1", body })
//     "org-1" is logged in as an ORGANIZER (names starting with "org"),
//     every other name is an ATTENDEE. A blank name sends no token at all.
//   api(..., { token })   sends exactly this token
//   api(..., { headers }) sends exactly these extra headers

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createApp } = require("./app");
const { createRouter } = require("./router");
const { registerRoutes } = require("./routes");
const { registerAuthRoutes } = require("./authRoutes");
const { createGuards } = require("./guards");
const { createMemoryRepository } = require("../repositories/memory");
const { openDatabase } = require("../db/connection");
const { createSqliteRepository } = require("../repositories/sqlite");
const { createMockPaymentGateway } = require("../lib/mockPaymentGateway");
const { createEventService } = require("../services/eventService");
const { createBookingService } = require("../services/bookingService");
const { createAuthService } = require("../services/authService");

const SECRET = "test-secret-for-the-api-tests-0123456789abcdef";
const PASSWORD = "a-good-password-123";

// Every error must have EXACTLY this shape.
function assertError(res, status, code) {
  assert.equal(res.status, status, res.text);
  assert.deepEqual(Object.keys(res.json), ["error"]);
  assert.deepEqual(Object.keys(res.json.error).sort(), ["code", "message"]);
  assert.equal(res.json.error.code, code);
}

const eventFields = (extra = {}) => ({
  title: "Lagos Tech Meetup",
  city: "Lagos",
  venue: "Yaba Hub",
  // Always 30 days from now, so the refund rules (which depend on how far away
  // the event is) give the same answer whenever the tests are run.
  startsAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
  ...extra,
});

function startTestServer({ secret = SECRET } = {}) {
  // SQLite (in memory) by default, like the real server. TEST_REPO=memory uses the other one.
  const repository =
    process.env.TEST_REPO === "memory"
      ? createMemoryRepository()
      : createSqliteRepository(openDatabase(":memory:"));
  const gateway = createMockPaymentGateway();

  // A clock the tests can move forward, to make tokens expire.
  const clock = { seconds: Math.floor(Date.now() / 1000) };
  const now = () => clock.seconds;

  const authService = createAuthService({ repository, secret, now, ttlSeconds: 7200 });
  const guards = createGuards({ secret, now });
  const router = createRouter();
  registerAuthRoutes(router, { authService, guards });
  registerRoutes(router, {
    eventService: createEventService({ repository }),
    bookingService: createBookingService({ repository, paymentGateway: gateway }),
    guards,
  });
  const publicDir = fs.mkdtempSync(path.join(os.tmpdir(), "api-test-"));
  const server = createApp({ router, publicDir, logger: () => {} });
  let base;

  async function start() {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  }

  async function stop() {
    await new Promise((resolve) => server.close(resolve));
    await repository.close();
    fs.rmSync(publicDir, { recursive: true, force: true });
  }

  // A real account for each name, made once.
  const accounts = new Map();
  async function account(name) {
    if (!accounts.has(name)) {
      const role = name.startsWith("org") ? "organizer" : "attendee";
      accounts.set(name, authService.signup({ email: `${name}@test.local`, password: PASSWORD, role }));
    }
    return accounts.get(name);
  }
  const tokenFor = async (name) => (await account(name)).token;
  const idFor = async (name) => (await account(name)).user.id;

  async function api(method, url, { user, token, body, rawBody, headers: extra = {} } = {}) {
    const headers = { ...extra };
    if (token !== undefined) headers.Authorization = `Bearer ${token}`;
    else if (user !== undefined && user.trim() !== "") headers.Authorization = `Bearer ${await tokenFor(user)}`;
    let payload;
    if (method === "GET" || method === "HEAD") payload = undefined; // fetch refuses a body on GET
    else if (rawBody !== undefined) payload = rawBody;
    else if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      payload = JSON.stringify(body);
    }
    const res = await fetch(base + url, { method, headers, body: payload });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { json = undefined; }
    return { status: res.status, json, text };
  }

  async function makeDraft(user = "org-1", extra = {}) {
    const res = await api("POST", "/api/events", { user, body: eventFields(extra) });
    assert.equal(res.status, 201, res.text);
    return res.json.event.id;
  }

  async function makePublished({ user = "org-1", priceKobo = 500000, capacity = 3, ...extra } = {}) {
    const eventId = await makeDraft(user, extra);
    const tier = await api("POST", `/api/events/${eventId}/tiers`, {
      user,
      body: { name: "General", priceKobo, capacity },
    });
    assert.equal(tier.status, 201, tier.text);
    const pub = await api("POST", `/api/events/${eventId}/publish`, { user });
    assert.equal(pub.status, 200, pub.text);
    return { eventId, tierId: tier.json.tier.id };
  }

  async function book(eventId, tierId, quantity, user = "att-1") {
    return api("POST", "/api/bookings", { user, body: { eventId, tierId, quantity } });
  }

  async function tierAvailable(eventId, tierId) {
    const res = await api("GET", `/api/events/${eventId}`);
    return res.json.event.tiers.find((tier) => tier.id === tierId).available;
  }

  return {
    start, stop, api, repository, gateway, clock, secret, authService, base: () => base,
    tokenFor, idFor, makeDraft, makePublished, book, tierAvailable,
  };
}

module.exports = { startTestServer, assertError, eventFields, SECRET, PASSWORD };
