const test = require("node:test");
const assert = require("node:assert/strict");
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

// Start the real server on a database FILE, stop it, start it again.
// Accounts, events and bookings must all still be there, and a login made
// before the restart must still work (the secret is the same).

const SECRET = "restart-test-secret-0123456789-abcdefghijklmnop";

async function boot(file, secret = SECRET) {
  const repository = createSqliteRepository(openDatabase(file));
  const guards = createGuards({ secret });
  const router = createRouter();
  registerAuthRoutes(router, { authService: createAuthService({ repository, secret }), guards });
  registerRoutes(router, {
    eventService: createEventService({ repository }),
    bookingService: createBookingService({ repository, paymentGateway: createMockPaymentGateway() }),
    guards,
  });
  const server = createApp({ router, publicDir: path.dirname(file), logger: () => {} });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, token, body) => {
    const res = await fetch(base + url, {
      method,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, json: await res.json() };
  };
  const stop = async () => {
    await new Promise((resolve) => server.close(resolve));
    await repository.close();
  };
  return { call, stop };
}

test("accounts, events and bookings all survive a restart", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "restart-http-"));
  const file = path.join(dir, "tickets.db");
  try {
    const first = await boot(file);
    const org = (await first.call("POST", "/api/auth/signup", null, { email: "org@example.com", password: "organizer-pass-1", role: "organizer" })).json;
    const ada = (await first.call("POST", "/api/auth/signup", null, { email: "ada@example.com", password: "attendee-pass-1" })).json;
    const event = (await first.call("POST", "/api/events", org.token, {
      title: "Restart Gala", city: "Lagos", venue: "Hall", startsAt: "2026-12-05T17:00:00Z",
    })).json.event;
    const tier = (await first.call("POST", `/api/events/${event.id}/tiers`, org.token, { name: "General", priceKobo: 500000, capacity: 5 })).json.tier;
    await first.call("POST", `/api/events/${event.id}/publish`, org.token);
    const booking = (await first.call("POST", "/api/bookings", ada.token, { eventId: event.id, tierId: tier.id, quantity: 2 })).json.booking;
    await first.stop(); // the server is gone

    const second = await boot(file); // a brand new server, the same file
    const list = await second.call("GET", "/api/events?q=restart");
    assert.deepEqual(list.json.events.map((e) => e.id), [event.id]);
    assert.equal(list.json.events[0].seatsLeft, 3);

    // the old login token still works, and the account is remembered
    const me = await second.call("GET", "/api/auth/me", ada.token);
    assert.equal(me.json.user.email, "ada@example.com");
    const login = await second.call("POST", "/api/auth/login", null, { email: "ADA@example.com", password: "attendee-pass-1" });
    assert.equal(login.status, 200);
    assert.equal((await second.call("POST", "/api/auth/login", null, { email: "ada@example.com", password: "wrong-password" })).status, 401);

    // my bookings are still mine, and only mine
    const mine = await second.call("GET", "/api/bookings", ada.token);
    assert.deepEqual(mine.json.bookings.map((b) => b.reference), [booking.reference]);
    assert.equal((await second.call("GET", "/api/bookings", org.token)).json.bookings.length, 0);

    const paid = await second.call("POST", `/api/bookings/${booking.reference}/pay`, ada.token, { paymentToken: "tok_success" });
    assert.equal(paid.json.booking.status, "PAID");
    await second.stop();

    // a server with a DIFFERENT secret refuses the old tokens
    const third = await boot(file, "a-completely-different-secret-0123456789abcdef");
    assert.equal((await third.call("GET", "/api/auth/me", ada.token)).status, 401);
    assert.equal((await third.call("POST", "/api/auth/login", null, { email: "ada@example.com", password: "attendee-pass-1" })).status, 200);
    await third.stop();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
