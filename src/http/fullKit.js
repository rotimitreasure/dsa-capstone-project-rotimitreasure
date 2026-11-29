// Test helper (no tests of its own): the WHOLE server with a clock the tests control.
// Real SQLite (in memory), real accounts, real tokens, real ticket codes.
//
//   const kit = startFullServer();  await kit.start();  ...  await kit.stop();
//   kit.clock.advance(60_000)            // a minute later
//   await kit.signup("ada", "attendee")  // -> { token, user }
//   await kit.api("GET", "/api/events", { user: "ada" })

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createApp } = require("./app");
const { createRouter } = require("./router");
const { registerRoutes } = require("./routes");
const { registerAuthRoutes } = require("./authRoutes");
const { createGuards } = require("./guards");
const { openDatabase } = require("../db/connection");
const { createSqliteRepository } = require("../repositories/sqlite");
const { createMockPaymentGateway } = require("../lib/mockPaymentGateway");
const { createEventService } = require("../services/eventService");
const { createBookingService } = require("../services/bookingService");
const { createAuthService } = require("../services/authService");
const { createWaitlistService } = require("../services/waitlistService");
const { createCheckinService } = require("../services/checkinService");
const { createStaffRequestService } = require("../services/staffRequestService");
const { createFakeClock } = require("../lib/clock");
const { createRateLimiter } = require("../lib/rateLimit");
const { runMaintenance } = require("../jobs/maintenance");

const SECRET = "full-kit-login-secret-0123456789abcdef0123";
const TICKET_SECRET = "full-kit-ticket-secret-0123456789abcdef01";
const PASSWORD = "a-good-password-123";
const DAY = 24 * 60 * 60 * 1000;

function startFullServer({ holdSeconds = 600, offerSeconds = 600, limiter, start = "2026-12-01T10:00:00.000Z" } = {}) {
  const clock = createFakeClock(start);
  const repository = createSqliteRepository(openDatabase(":memory:"), { clock, offerSeconds });
  const gateway = createMockPaymentGateway();
  const now = () => Math.floor(clock.now().getTime() / 1000);
  const authService = createAuthService({ repository, secret: SECRET, now, ttlSeconds: 365 * DAY / 1000 });
  const guards = createGuards({ secret: SECRET, now });
  const eventService = createEventService({ repository });
  const bookingService = createBookingService({ repository, paymentGateway: gateway, clock, holdSeconds, ticketSecret: TICKET_SECRET });
  const waitlistService = createWaitlistService({ repository, bookingService, clock, holdSeconds });
  const checkinService = createCheckinService({ repository, ticketSecret: TICKET_SECRET, clock });
  const staffRequestService = createStaffRequestService({ repository });

  const router = createRouter();
  registerAuthRoutes(router, { authService, guards, limiter });
  registerRoutes(router, { eventService, bookingService, waitlistService, checkinService, staffRequestService, guards, limiter });
  const publicDir = fs.mkdtempSync(path.join(os.tmpdir(), "full-kit-"));
  const server = createApp({ router, publicDir, logger: () => {} });
  let base;

  const accounts = new Map();
  async function signup(name, role = "attendee") {
    if (!accounts.has(name)) accounts.set(name, authService.signup({ email: `${name}@test.local`, password: PASSWORD, role }));
    return accounts.get(name);
  }

  async function api(method, url, { user, token, body, headers: extra = {} } = {}) {
    const headers = { ...extra };
    if (token !== undefined) headers.Authorization = `Bearer ${token}`;
    else if (user) headers.Authorization = `Bearer ${(await signup(user)).token}`;
    let payload;
    if (body !== undefined && method !== "GET") {
      headers["Content-Type"] = "application/json";
      payload = JSON.stringify(body);
    }
    const res = await fetch(base + url, { method, headers, body: payload });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { json = undefined; }
    return { status: res.status, json, text, headers: res.headers };
  }

  // An organizer, an event starting `inDays` from the fake "now", with one tier.
  async function makeEvent({ organizer = "org", inDays = 30, capacity = 3, priceKobo = 500000 } = {}) {
    await signup(organizer, "organizer");
    const startsAt = new Date(clock.now().getTime() + inDays * DAY).toISOString();
    const created = await api("POST", "/api/events", { user: organizer, body: { title: "Test Night", city: "Lagos", venue: "Hall", startsAt } });
    const eventId = created.json.event.id;
    const tier = await api("POST", `/api/events/${eventId}/tiers`, { user: organizer, body: { name: "General", priceKobo, capacity } });
    await api("POST", `/api/events/${eventId}/publish`, { user: organizer });
    return { eventId, tierId: tier.json.tier.id, startsAt };
  }

  async function book(user, eventId, tierId, quantity = 1) {
    await signup(user);
    return api("POST", "/api/bookings", { user, body: { eventId, tierId, quantity } });
  }

  async function bookAndPay(user, eventId, tierId, quantity = 1) {
    const booked = await book(user, eventId, tierId, quantity);
    if (booked.status !== 201) throw new Error(`booking failed: ${booked.text}`);
    const reference = booked.json.booking.reference;
    const paid = await api("POST", `/api/bookings/${reference}/pay`, { user, body: { paymentToken: "tok_success" } });
    if (paid.status !== 200) throw new Error(`payment failed: ${paid.text}`);
    return paid.json.booking;
  }

  return {
    clock, repository, gateway, authService,
    start: async () => { await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve)); base = `http://127.0.0.1:${server.address().port}`; },
    stop: async () => { await new Promise((resolve) => server.close(resolve)); await repository.close(); fs.rmSync(publicDir, { recursive: true, force: true }); },
    signup, api, makeEvent, book, bookAndPay,
    runMaintenance: () => runMaintenance({ repository, clock }),
    seatsLeft: async (eventId, tierId) => (await api("GET", `/api/events/${eventId}`)).json.event.tiers.find((t) => t.id === tierId).available,
    base: () => base,
  };
}

module.exports = { startFullServer, TICKET_SECRET, SECRET, PASSWORD, DAY };
