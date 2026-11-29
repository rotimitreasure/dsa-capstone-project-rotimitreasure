// Build 9: QR tickets, check-in at the door, security headers and rate limiting.
const test = require("node:test");
const assert = require("node:assert/strict");
const { startFullServer, TICKET_SECRET } = require("./http/fullKit");
const { signTicket, verifyTicket } = require("./lib/ticketToken");
const { createRateLimiter } = require("./lib/rateLimit");

const code = (res) => res.json?.error?.code;

async function withKit(options, run) {
  const kit = startFullServer(options);
  await kit.start();
  try { await run(kit); } finally { await kit.stop(); }
}

// An organizer's event, a paid ticket for "ada", and a staff member assigned to the door.
async function door(kit, extra = {}) {
  const event = await kit.makeEvent({ capacity: 10, ...extra });
  const booking = await kit.bookAndPay("ada", event.eventId, event.tierId, 1);
  await kit.signup("door1", "staff");
  await kit.signup("door2", "staff");
  const assigned = await kit.api("POST", `/api/events/${event.eventId}/staff`, { user: "org", body: { email: "door1@test.local" } });
  assert.equal(assigned.status, 201, assigned.text);
  await kit.api("POST", `/api/events/${event.eventId}/staff`, { user: "org", body: { email: "door2@test.local" } });
  return { ...event, booking };
}
const scan = (kit, user, eventId, ticketCode) => kit.api("POST", "/api/checkin", { user, body: { code: ticketCode, eventId } });

// ---- the QR code -------------------------------------------------------------------------

test("a PAID booking gets a signed ticket code; an unpaid one does not", async () => {
  await withKit({}, async (kit) => {
    const { eventId, tierId } = await kit.makeEvent();
    const pending = await kit.book("ada", eventId, tierId, 1);
    assert.equal(pending.json.booking.ticketCode, undefined);
    const paid = await kit.api("POST", `/api/bookings/${pending.json.booking.reference}/pay`, { user: "ada", body: { paymentToken: "tok_success" } });
    const ticketCode = paid.json.booking.ticketCode;
    assert.equal(verifyTicket(ticketCode, TICKET_SECRET).reference, pending.json.booking.reference);
    assert.equal((await kit.api("GET", "/api/bookings", { user: "ada" })).json.bookings[0].ticketCode.startsWith("v1."), true);
    assert.ok(!ticketCode.includes("ada"), "no email or name inside the code");
  });
});

test("a cancelled or refunded booking shows no ticket code", async () => {
  await withKit({}, async (kit) => {
    const { eventId, tierId } = await kit.makeEvent();
    const paid = await kit.bookAndPay("ada", eventId, tierId, 1);
    const cancelled = await kit.api("POST", `/api/bookings/${paid.reference}/cancel`, { user: "ada" });
    assert.equal(cancelled.json.booking.ticketCode, undefined);
  });
});

// ---- S14 + S15: the door -------------------------------------------------------------------

test("S14: staff scan a paid ticket: the booking is checked in and the time is recorded", async () => {
  await withKit({}, async (kit) => {
    const { eventId, booking } = await door(kit);
    kit.clock.advance(5 * 60 * 1000);
    const res = await scan(kit, "door1", eventId, booking.ticketCode);
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.checkin.reference, booking.reference);
    assert.equal(res.json.checkin.checkedInAt, kit.clock.now().toISOString());
    const mine = await kit.api("GET", `/api/bookings/${booking.reference}`, { user: "ada" });
    assert.equal(mine.json.booking.status, "CHECKED_IN");
    assert.equal(mine.json.booking.checkedInAt, kit.clock.now().toISOString());
  });
});

test("S14: a code for a DIFFERENT event is rejected at this one", async () => {
  await withKit({}, async (kit) => {
    const { eventId } = await door(kit);
    const other = await kit.makeEvent({ organizer: "org2" });
    const otherTicket = await kit.bookAndPay("bayo", other.eventId, other.tierId, 1);
    const res = await scan(kit, "door1", eventId, otherTicket.ticketCode);
    assert.equal(res.status, 409);
    assert.equal(code(res), "WRONG_EVENT");
    assert.equal((await kit.api("GET", `/api/bookings/${otherTicket.reference}`, { user: "bayo" })).json.booking.status, "PAID");
  });
});

test("S14: an attendee (or an organizer) cannot scan: FORBIDDEN", async () => {
  await withKit({}, async (kit) => {
    const { eventId, booking } = await door(kit);
    for (const user of ["ada", "org"]) {
      const res = await scan(kit, user, eventId, booking.ticketCode);
      assert.equal(res.status, 403, user);
      assert.equal(code(res), "FORBIDDEN");
    }
    assert.equal((await kit.api("POST", "/api/checkin", { body: { code: booking.ticketCode, eventId } })).status, 401);
    assert.equal((await kit.api("GET", `/api/bookings/${booking.reference}`, { user: "ada" })).json.booking.status, "PAID");
  });
});

test("S14: staff who are NOT assigned to the event cannot scan for it", async () => {
  await withKit({}, async (kit) => {
    const { eventId, booking } = await door(kit);
    await kit.signup("stranger", "staff");
    const res = await scan(kit, "stranger", eventId, booking.ticketCode);
    assert.equal(code(res), "FORBIDDEN");
    assert.equal((await kit.api("GET", "/api/staff/events", { user: "stranger" })).json.events.length, 0);
    assert.equal((await kit.api("GET", "/api/staff/events", { user: "door1" })).json.events[0].id, eventId);
    assert.equal((await kit.api("GET", "/api/staff/events", { user: "ada" })).status, 403);
  });
});

test("S15: an EDITED or MADE-UP code is INVALID_TICKET", async () => {
  await withKit({}, async (kit) => {
    const { eventId, booking } = await door(kit);
    const [v, ref, issued, sig] = booking.ticketCode.split(".");
    const madeUp = signTicket({ reference: booking.reference, issuedAt: 1 }, "an attacker's own secret, long enough");
    for (const forged of [
      [v, ref, String(Number(issued) + 1), sig].join("."),
      [v, "BK-0000000000", issued, sig].join("."),
      madeUp, "hello", "", "v1.a.b.c", booking.reference,
    ]) {
      const res = await scan(kit, "door1", eventId, forged);
      assert.equal(res.status, 400, forged);
      assert.equal(code(res), "INVALID_TICKET");
    }
    assert.equal((await kit.api("GET", `/api/bookings/${booking.reference}`, { user: "ada" })).json.booking.status, "PAID", "a forged scan changes nothing");
  });
});

test("S15: a code that was already scanned is a DUPLICATE_SCAN and shows when it was first used", async () => {
  await withKit({}, async (kit) => {
    const { eventId, booking } = await door(kit);
    const first = await scan(kit, "door1", eventId, booking.ticketCode);
    const firstTime = first.json.checkin.checkedInAt;
    kit.clock.advance(3 * 60 * 1000);
    const again = await scan(kit, "door2", eventId, booking.ticketCode);
    assert.equal(again.status, 409);
    assert.equal(code(again), "DUPLICATE_SCAN");
    assert.equal(again.json.error.details.checkedInAt, firstTime);
    assert.deepEqual(Object.keys(again.json.error).sort(), ["code", "details", "message"]);
  });
});

test("S15: a CANCELLED or REFUNDED booking's code is rejected", async () => {
  await withKit({}, async (kit) => {
    const { eventId, booking } = await door(kit);
    await kit.api("POST", `/api/bookings/${booking.reference}/cancel`, { user: "ada" });
    const res = await scan(kit, "door1", eventId, booking.ticketCode);
    assert.equal(res.status, 409);
    assert.equal(code(res), "TICKET_CANCELLED");
  });
});

test("S15: two staff scan the SAME code at the SAME moment: exactly one is admitted", async () => {
  await withKit({}, async (kit) => {
    const { eventId, booking } = await door(kit);
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) => scan(kit, i % 2 ? "door1" : "door2", eventId, booking.ticketCode)),
    );
    assert.equal(results.filter((r) => r.status === 200).length, 1, "exactly one admitted");
    assert.ok(results.filter((r) => r.status !== 200).every((r) => code(r) === "DUPLICATE_SCAN"));
    assert.equal(kit.repository.db.prepare("SELECT COUNT(*) AS n FROM bookings WHERE status = 'CHECKED_IN'").get().n, 1);
  });
});

test("check-in needs a code and an event: anything else is VALIDATION", async () => {
  await withKit({}, async (kit) => {
    const { eventId } = await door(kit);
    for (const body of [{}, { code: "x" }, { eventId }, { code: 5, eventId }, { code: "x", eventId: 7 }]) {
      assert.equal(code(await kit.api("POST", "/api/checkin", { user: "door1", body })), "VALIDATION", JSON.stringify(body));
    }
  });
});

// ---- the organizer's view (their own events only) ---------------------------------------------

test("an organizer sees the bookings of THEIR event, with totals; another organizer gets FORBIDDEN", async () => {
  await withKit({}, async (kit) => {
    const { eventId, tierId } = await door(kit);
    await kit.bookAndPay("bayo", eventId, tierId, 2);
    const ok = await kit.api("GET", `/api/organizer/events/${eventId}/bookings`, { user: "org" });
    assert.equal(ok.status, 200, ok.text);
    assert.equal(ok.json.bookings.length, 2);
    assert.equal(ok.json.summary.ticketsSold, 3);
    assert.equal(ok.json.summary.revenueKobo, 1500000);
    assert.equal(ok.json.bookings[0].buyerEmail, "bayo@test.local");

    await kit.signup("org-other", "organizer");
    assert.equal(code(await kit.api("GET", `/api/organizer/events/${eventId}/bookings`, { user: "org-other" })), "FORBIDDEN");
    assert.equal(code(await kit.api("GET", `/api/organizer/events/${eventId}/bookings`, { user: "ada" })), "FORBIDDEN");
    assert.equal(code(await kit.api("POST", `/api/events/${eventId}/staff`, { user: "org-other", body: { email: "door1@test.local" } })), "FORBIDDEN");
  });
});

test("assigning staff: only real STAFF accounts can be assigned", async () => {
  await withKit({}, async (kit) => {
    const { eventId } = await kit.makeEvent();
    await kit.signup("ada");
    assert.equal(code(await kit.api("POST", `/api/events/${eventId}/staff`, { user: "org", body: { email: "ada@test.local" } })), "STAFF_NOT_FOUND");
    assert.equal(code(await kit.api("POST", `/api/events/${eventId}/staff`, { user: "org", body: { email: "nobody@test.local" } })), "STAFF_NOT_FOUND");
    assert.equal(code(await kit.api("POST", `/api/events/${eventId}/staff`, { user: "org", body: {} })), "VALIDATION");
  });
});

// ---- security headers and rate limiting ----------------------------------------------------------

test("every API answer carries the safety headers, and errors do too", async () => {
  await withKit({}, async (kit) => {
    for (const res of [await kit.api("GET", "/api/events"), await kit.api("GET", "/api/events/nope"), await kit.api("GET", "/health")]) {
      assert.equal(res.headers.get("x-content-type-options"), "nosniff");
      assert.equal(res.headers.get("referrer-policy"), "no-referrer");
    }
  });
});

test("the CSP has no inline scripts, no outside sites, and no framing", () => {
  const { CONTENT_SECURITY_POLICY: csp } = require("./http/securityHeaders");
  assert.match(csp, /script-src 'self'(;|$)/);
  assert.ok(!/unsafe-inline|unsafe-eval|https?:|\*/.test(csp), csp);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /object-src 'none'/);
});

test("login attempts are limited per address: the 11th in a minute is 429 with a Retry-After", async () => {
  const limiter = { login: createRateLimiter({ max: 3, windowMs: 60_000 }), signup: createRateLimiter({ max: 3, windowMs: 60_000 }), checkin: createRateLimiter({ max: 2, windowMs: 60_000 }) };
  await withKit({ limiter }, async (kit) => {
    await kit.signup("ada");
    const attempt = () => kit.api("POST", "/api/auth/login", { body: { email: "ada@test.local", password: "wrong-password-1" } });
    for (let i = 0; i < 3; i += 1) assert.equal(code(await attempt()), "INVALID_CREDENTIALS");
    const blocked = await attempt();
    assert.equal(blocked.status, 429);
    assert.equal(code(blocked), "RATE_LIMITED");
    assert.ok(Number(blocked.headers.get("retry-after")) >= 1);
    assert.ok(blocked.json.error.details.retryAfterSeconds >= 1);
  });
});

test("check-in attempts are limited per address too (an attacker cannot guess codes all night)", async () => {
  const limiter = { login: createRateLimiter({ max: 9, windowMs: 60_000 }), signup: createRateLimiter({ max: 9, windowMs: 60_000 }), checkin: createRateLimiter({ max: 2, windowMs: 60_000 }) };
  await withKit({ limiter }, async (kit) => {
    const { eventId } = await door(kit);
    assert.equal(code(await scan(kit, "door1", eventId, "junk-1")), "INVALID_TICKET");
    assert.equal(code(await scan(kit, "door1", eventId, "junk-2")), "INVALID_TICKET");
    assert.equal((await scan(kit, "door1", eventId, "junk-3")).status, 429);
  });
});

test("the real address is used behind a proxy only when trustProxy is on", async () => {
  const { createApp } = require("./http/app");
  const { createRouter } = require("./http/router");
  for (const [trustProxy, expected] of [[false, "127.0.0.1"], [true, "203.0.113.9"]]) {
    const router = createRouter();
    let seen;
    router.get("/api/ip", async ({ ip }) => { seen = ip; return { status: 200, body: {} }; });
    const server = createApp({ router, logger: () => {}, trustProxy });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/api/ip`, { headers: { "X-Forwarded-For": "203.0.113.9, 10.0.0.1" } });
      assert.equal(seen.replace("::ffff:", ""), expected);
      assert.equal(Boolean(res.headers.get("strict-transport-security")), trustProxy);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  }
});

// ---- the demo data fills an empty database by itself (AUTO_SEED) -------------------------------------

test("seedDemo fills an empty server with events, accounts, a sold-out event and a paid ticket, and is safe to run twice", async () => {
  const { seedDemo } = require("../scripts/seed-demo");
  await withKit({}, async (kit) => {
    await seedDemo(kit.base(), () => {});
    const first = (await kit.api("GET", "/api/events")).json.events;
    assert.equal(first.length, 7);
    assert.ok(first.some((event) => event.seatsLeft === 0), "one event is sold out");
    await seedDemo(kit.base(), () => {}); // again: nothing is duplicated
    assert.equal((await kit.api("GET", "/api/events")).json.events.length, 7);

    const attendee = await kit.api("POST", "/api/auth/login", { body: { email: "attendee@demo.com", password: "Demo12345!" } });
    const mine = await kit.api("GET", "/api/bookings", { token: attendee.json.token });
    assert.ok(mine.json.bookings.some((b) => b.status === "PAID" && b.ticketCode), "a paid ticket with a QR code");
    const door = await kit.api("POST", "/api/auth/login", { body: { email: "staff@demo.com", password: "Demo12345!" } });
    assert.equal((await kit.api("GET", "/api/staff/events", { token: door.json.token })).json.events.length, 7, "staff works every demo event");

    // Running the seed again REPAIRS a lost assignment (the cause of an empty door page on a live site).
    kit.repository.db.prepare("DELETE FROM staff_assignments").run();
    assert.equal((await kit.api("GET", "/api/staff/events", { token: door.json.token })).json.events.length, 0);
    await seedDemo(kit.base(), () => {});
    assert.equal((await kit.api("GET", "/api/staff/events", { token: door.json.token })).json.events.length, 7);
    assert.equal((await kit.api("GET", "/api/events")).json.events.length, 7, "no events were duplicated");

    // staff2 has ONE waiting request, even after running the seed twice.
    const helper = await kit.api("POST", "/api/auth/login", { body: { email: "staff2@demo.com", password: "Demo12345!" } });
    const requests = (await kit.api("GET", "/api/staff/requests", { token: helper.json.token })).json.requests;
    assert.deepEqual(requests.map((r) => [r.eventTitle, r.status]), [["Abuja Tech Summit 2026", "PENDING"]]);
    assert.equal((await kit.api("GET", "/api/staff/events", { token: helper.json.token })).json.events.length, 0);
  });
});

test("config: AUTO_SEED is off unless it is exactly \"true\"", () => {
  const { getConfig } = require("./config");
  assert.equal(getConfig({}).autoSeed, false);
  assert.equal(getConfig({ AUTO_SEED: "yes" }).autoSeed, false);
  assert.equal(getConfig({ AUTO_SEED: "true" }).autoSeed, true);
});
