const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createApp } = require("./app");
const { createRouter } = require("./router");
const { registerRoutes } = require("./routes");
const { openDatabase } = require("../db/connection");
const { createSqliteRepository } = require("../repositories/sqlite");
const { createMockPaymentGateway } = require("../lib/mockPaymentGateway");
const { createEventService } = require("../services/eventService");
const { createBookingService } = require("../services/bookingService");

// Start the real server on a database FILE, stop it, start it again.
// Everything must still be there.

async function boot(file) {
  const repository = createSqliteRepository(openDatabase(file));
  const router = createRouter();
  registerRoutes(router, {
    eventService: createEventService({ repository }),
    bookingService: createBookingService({ repository, paymentGateway: createMockPaymentGateway() }),
  });
  const publicDir = path.dirname(file);
  const server = createApp({ router, publicDir, logger: () => {} });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, user, body) => {
    const res = await fetch(base + url, {
      method,
      headers: { ...(user ? { "x-user-id": user } : {}), "Content-Type": "application/json" },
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

test("events, tiers, publishing and bookings all survive a restart", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "restart-http-"));
  const file = path.join(dir, "tickets.db");
  try {
    const first = await boot(file);
    const event = (await first.call("POST", "/api/events", "org-1", {
      title: "Restart Gala", city: "Lagos", venue: "Hall", startsAt: "2026-12-05T17:00:00Z",
    })).json.event;
    const tier = (await first.call("POST", `/api/events/${event.id}/tiers`, "org-1", { name: "General", priceKobo: 500000, capacity: 5 })).json.tier;
    await first.call("POST", `/api/events/${event.id}/publish`, "org-1");
    const booking = (await first.call("POST", "/api/bookings", "ada", { eventId: event.id, tierId: tier.id, quantity: 2 })).json.booking;
    await first.stop(); // the server is gone

    const second = await boot(file); // a brand new server, the same file
    const list = await second.call("GET", "/api/events?q=restart");
    assert.deepEqual(list.json.events.map((e) => e.id), [event.id]);
    assert.equal(list.json.events[0].seatsLeft, 3);

    const detail = (await second.call("GET", `/api/events/${event.id}`)).json.event;
    assert.equal(detail.status, "PUBLISHED");
    assert.equal(detail.tiers[0].sold, 2);

    // the old booking still works: only its owner can pay it
    assert.equal((await second.call("POST", `/api/bookings/${booking.reference}/pay`, "someone-else", { paymentToken: "tok_success" })).status, 403);
    const paid = await second.call("POST", `/api/bookings/${booking.reference}/pay`, "ada", { paymentToken: "tok_success" });
    assert.equal(paid.status, 200);
    assert.equal(paid.json.booking.status, "PAID");
    await second.stop();

    const third = await boot(file); // and once more: the payment is remembered too
    const again = await third.call("POST", `/api/bookings/${booking.reference}/pay`, "ada", { paymentToken: "tok_success" });
    assert.equal(again.status, 409);
    assert.equal(again.json.error.code, "INVALID_TRANSITION");
    await third.stop();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
