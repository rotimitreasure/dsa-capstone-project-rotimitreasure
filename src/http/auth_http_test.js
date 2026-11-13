const test = require("node:test");
const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");
const { startTestServer, assertError, eventFields, SECRET, PASSWORD } = require("./apiTestKit");
const { signToken } = require("../lib/token");

const kit = startTestServer();
const { api } = kit;
test.before(kit.start);
test.after(kit.stop);

const signup = (body) => api("POST", "/api/auth/signup", { body });
const login = (body) => api("POST", "/api/auth/login", { body });
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
let counter = 0;
const newEmail = () => `person${++counter}@example.com`;

// ---- S01: sign up -----------------------------------------------------------------------

test("S01: a new email and an 8+ character password makes an ATTENDEE account and returns a token (201)", async () => {
  const res = await signup({ email: newEmail(), password: "password-123" });
  assert.equal(res.status, 201);
  assert.equal(res.json.user.role, "attendee");
  assert.match(res.json.user.email, /@example\.com$/);
  assert.equal(res.json.token.split(".").length, 3);
  assert.deepEqual(Object.keys(res.json).sort(), ["token", "user"]);
});

test("S01: the password and its hash are never in any answer", async () => {
  const email = newEmail();
  const password = "very-secret-password-xyz";
  for (const res of [
    await signup({ email, password }),
    await login({ email, password }),
    await api("GET", "/api/auth/me", { token: (await login({ email, password })).json.token }),
    await signup({ email, password }), // EMAIL_TAKEN
    await login({ email, password: "wrong-password-xyz" }),
  ]) {
    assert.ok(!res.text.includes(password), "the password came back");
    assert.ok(!/scrypt|passwordHash|password_hash/i.test(res.text), "a hash came back");
  }
});

test("S01: an email that is already registered is 409 EMAIL_TAKEN", async () => {
  const email = newEmail();
  await signup({ email, password: "password-123" });
  assertError(await signup({ email, password: "password-456" }), 409, "EMAIL_TAKEN");
  assertError(await signup({ email: email.toUpperCase(), password: "password-456" }), 409, "EMAIL_TAKEN");
});

test("S01: a short password, a bad email or an unknown role is 400 VALIDATION", async () => {
  for (const bad of [
    { email: newEmail(), password: "short7!" }, { email: "not-an-email", password: "password-123" },
    { email: newEmail(), password: "password-123", role: "admin" }, {}, { email: newEmail() },
  ]) {
    assertError(await signup(bad), 400, "VALIDATION");
  }
  assertError(await api("POST", "/api/auth/signup", { rawBody: "{ nope" }), 400, "BAD_JSON");
});

test("S01: organizer and staff accounts can be asked for at sign-up", async () => {
  assert.equal((await signup({ email: newEmail(), password: "password-123", role: "organizer" })).json.user.role, "organizer");
  assert.equal((await signup({ email: newEmail(), password: "password-123", role: "staff" })).json.user.role, "staff");
});

// ---- S01: log in --------------------------------------------------------------------------

test("S01: correct credentials return a token (200), and the email may be typed in any case", async () => {
  const email = newEmail();
  await signup({ email, password: "password-123" });
  const res = await login({ email: email.toUpperCase(), password: "password-123" });
  assert.equal(res.status, 200);
  assert.equal(res.json.user.email, email);
  assert.equal(res.json.token.split(".").length, 3);
});

test("S01: a wrong password and an unknown email get EXACTLY the same answer (401 INVALID_CREDENTIALS)", async () => {
  const email = newEmail();
  await signup({ email, password: "password-123" });
  const wrongPassword = await login({ email, password: "another-password" });
  const unknownEmail = await login({ email: newEmail(), password: "password-123" });
  assertError(wrongPassword, 401, "INVALID_CREDENTIALS");
  assertError(unknownEmail, 401, "INVALID_CREDENTIALS");
  assert.deepEqual(wrongPassword.json, unknownEmail.json);
});

test("S01: GET /api/auth/me tells you who you are", async () => {
  const { token, user } = (await signup({ email: newEmail(), password: "password-123" })).json;
  const me = await api("GET", "/api/auth/me", { token });
  assert.equal(me.status, 200);
  assert.deepEqual(me.json.user, user);
});

// ---- S01: missing, edited or expired tokens ----------------------------------------------------

const PROTECTED = [
  ["GET", "/api/auth/me"], ["POST", "/api/events"], ["GET", "/api/organizer/events"], ["POST", "/api/events/x/tiers"],
  ["POST", "/api/events/x/publish"], ["POST", "/api/events/x/unpublish"], ["POST", "/api/bookings"], ["GET", "/api/bookings"],
  ["GET", "/api/bookings/BK-1"], ["POST", "/api/bookings/BK-1/pay"], ["POST", "/api/bookings/BK-1/cancel"],
];

test("S01: every protected request without a token is 401 UNAUTHENTICATED", async () => {
  for (const [method, url] of PROTECTED) {
    assertError(await api(method, url, { body: {} }), 401, "UNAUTHENTICATED");
  }
});

test("S01: a token that is edited, forged, from another secret or in the wrong place is 401 on every protected request", async () => {
  const good = (await signup({ email: newEmail(), password: "password-123" })).json.token;
  const [header, payload, signature] = good.split(".");
  const claims = JSON.parse(Buffer.from(payload, "base64url"));
  const sign = (head, body, secret = SECRET) => {
    const data = `${b64(head)}.${b64(body)}`;
    return `${data}.${createHmac("sha256", secret).update(data).digest("base64url")}`;
  };
  const bad = {
    "role edited to organizer": `${header}.${b64({ ...claims, role: "organizer" })}.${signature}`,
    "someone else's id": `${header}.${b64({ ...claims, sub: "another-user" })}.${signature}`,
    "signature cut": good.slice(0, -3),
    "alg none, no signature": `${b64({ alg: "none", typ: "JWT" })}.${b64({ ...claims, role: "organizer" })}.`,
    "alg none with a signature": `${b64({ alg: "none", typ: "JWT" })}.${b64(claims)}.${signature}`,
    "alg HS512": sign({ alg: "HS512", typ: "JWT" }, claims),
    "another secret": signToken({ sub: claims.sub, role: "organizer" }, "some-other-secret-that-is-long-enough-123456"),
    "garbage": "not.a.token",
    "empty": "",
  };
  for (const [name, token] of Object.entries(bad)) {
    for (const [method, url] of PROTECTED.slice(0, 4)) {
      assertError(await api(method, url, { headers: { Authorization: `Bearer ${token}` }, body: {} }), 401, "UNAUTHENTICATED");
    }
    assert.ok(name);
  }
  // wrong scheme, or the token in the wrong place
  for (const headers of [
    { Authorization: `Basic ${good}` }, { Authorization: good }, { Authorization: "Bearer" }, { Authorization: `Bearer ${good} extra` },
    { "x-token": good }, { "x-access-token": good }, { Cookie: `token=${good}` }, // only "Authorization: Bearer" counts
  ]) {
    assertError(await api("GET", "/api/auth/me", { headers }), 401, "UNAUTHENTICATED");
  }
  assertError(await api("GET", `/api/auth/me?token=${good}`), 401, "UNAUTHENTICATED");
  assert.equal((await api("GET", "/api/auth/me", { headers: { Authorization: `bearer ${good}` } })).status, 200, "the word Bearer may be in any case");
});

test("S01: the old x-user-id header no longer logs anyone in", async () => {
  for (const [method, url] of PROTECTED.slice(0, 4)) {
    assertError(await api(method, url, { headers: { "x-user-id": "org-1" }, body: {} }), 401, "UNAUTHENTICATED");
  }
});

test("S01: an expired token is 401, and the same token worked until the last second", async () => {
  const own = startTestServer();
  await own.start();
  try {
    const { token } = (await own.api("POST", "/api/auth/signup", { body: { email: "late@example.com", password: "password-123" } })).json;
    own.clock.seconds += 7199;
    assert.equal((await own.api("GET", "/api/auth/me", { token })).status, 200);
    own.clock.seconds += 1;
    assertError(await own.api("GET", "/api/auth/me", { token }), 401, "UNAUTHENTICATED");
    assertError(await own.api("GET", "/api/bookings", { token }), 401, "UNAUTHENTICATED");
    // logging in again gives a fresh token
    const fresh = await own.api("POST", "/api/auth/login", { body: { email: "late@example.com", password: "password-123" } });
    assert.equal((await own.api("GET", "/api/auth/me", { token: fresh.json.token })).status, 200);
  } finally {
    await own.stop();
  }
});

test("S01: a token for an account that does not exist is 401 on /me", async () => {
  const ghost = signToken({ sub: "no-such-account", role: "attendee" }, SECRET);
  assertError(await api("GET", "/api/auth/me", { token: ghost }), 401, "UNAUTHENTICATED");
});

test("S01: a stale token on a PUBLIC page just means 'not logged in' (browsing keeps working)", async () => {
  assert.equal((await api("GET", "/api/events", { headers: { Authorization: "Bearer stale.token.here" } })).status, 200);
});

// ---- S13: roles -----------------------------------------------------------------------------------------

test("S13: an attendee cannot create an event, add a tier, publish or unpublish (403 FORBIDDEN)", async () => {
  assertError(await api("POST", "/api/events", { user: "att-1", body: eventFields() }), 403, "FORBIDDEN");
  const { eventId } = await kit.makePublished({ user: "org-1" });
  for (const url of [`/api/events/${eventId}/tiers`, `/api/events/${eventId}/publish`, `/api/events/${eventId}/unpublish`]) {
    assertError(await api("POST", url, { user: "att-1", body: { name: "Sneaky", priceKobo: 1, capacity: 1 } }), 403, "FORBIDDEN");
  }
  assertError(await api("GET", "/api/organizer/events", { user: "att-1" }), 403, "FORBIDDEN");
});

test("S13: the role is checked on the server: a staff account cannot create events either", async () => {
  const { token } = (await signup({ email: newEmail(), password: "password-123", role: "staff" })).json;
  assertError(await api("POST", "/api/events", { token, body: eventFields() }), 403, "FORBIDDEN");
});

test("S13: organizer B cannot edit organizer A's event (403 FORBIDDEN)", async () => {
  const eventId = await kit.makeDraft("org-1");
  const tier = { name: "General", priceKobo: 1000, capacity: 5 };
  assertError(await api("POST", `/api/events/${eventId}/tiers`, { user: "org-2", body: tier }), 403, "FORBIDDEN");
  await api("POST", `/api/events/${eventId}/tiers`, { user: "org-1", body: tier });
  assertError(await api("POST", `/api/events/${eventId}/publish`, { user: "org-2" }), 403, "FORBIDDEN");
  await api("POST", `/api/events/${eventId}/publish`, { user: "org-1" });
  assertError(await api("POST", `/api/events/${eventId}/unpublish`, { user: "org-2" }), 403, "FORBIDDEN");
  assert.equal((await api("GET", `/api/events/${eventId}`)).json.event.status, "PUBLISHED", "nothing was changed");
});

test("S13: an organizer's dashboard lists only their own events, drafts included", async () => {
  const draft = await kit.makeDraft("org-7", { title: "Seven's Draft" });
  const { eventId } = await kit.makePublished({ user: "org-7", title: "Seven's Show" });
  await kit.makeDraft("org-8", { title: "Eight's Draft" });
  const mine = await api("GET", "/api/organizer/events", { user: "org-7" });
  assert.deepEqual(mine.json.events.map((e) => e.title).sort(), ["Seven's Draft", "Seven's Show"]);
  assert.ok(mine.json.events.every((e) => e.organizerId === mine.json.events[0].organizerId));
  assert.ok(draft && eventId);
});

test("S13: another organizer cannot see my draft, and neither can the public", async () => {
  const eventId = await kit.makeDraft("org-1");
  assert.equal((await api("GET", `/api/events/${eventId}`, { user: "org-1" })).status, 200);
  assertError(await api("GET", `/api/events/${eventId}`, { user: "org-2" }), 404, "NOT_FOUND");
  assertError(await api("GET", `/api/events/${eventId}`), 404, "NOT_FOUND");
});

// ---- S13: private bookings -------------------------------------------------------------------------------------

async function aBooking(owner = "att-1") {
  const { eventId, tierId } = await kit.makePublished({ capacity: 5, title: `Show for ${owner}` });
  const res = await kit.book(eventId, tierId, 2, owner);
  assert.equal(res.status, 201, res.text);
  return { eventId, tierId, reference: res.json.booking.reference };
}

test("S13: an attendee can read their own booking, with the event details", async () => {
  const { reference, eventId } = await aBooking("att-1");
  const res = await api("GET", `/api/bookings/${reference}`, { user: "att-1" });
  assert.equal(res.status, 200);
  assert.equal(res.json.booking.reference, reference);
  assert.equal(res.json.booking.eventId, eventId);
  assert.equal(res.json.booking.eventTitle, "Show for att-1");
  assert.equal(res.json.booking.tierName, "General");
  assert.equal(res.json.booking.status, "PENDING");
});

test("S13: attendee B asking for attendee A's booking is 403 FORBIDDEN, and cannot pay or cancel it either", async () => {
  const { reference } = await aBooking("att-1");
  assertError(await api("GET", `/api/bookings/${reference}`, { user: "att-2" }), 403, "FORBIDDEN");
  assertError(await api("POST", `/api/bookings/${reference}/pay`, { user: "att-2", body: { paymentToken: "tok_success" } }), 403, "FORBIDDEN");
  assertError(await api("POST", `/api/bookings/${reference}/cancel`, { user: "att-2" }), 403, "FORBIDDEN");
  assertError(await api("GET", `/api/bookings/${reference}`, { user: "org-1" }), 403, "FORBIDDEN"); // not even the organizer
  assert.equal((await api("GET", `/api/bookings/${reference}`, { user: "att-1" })).json.booking.status, "PENDING");
});

test("S13: the list of bookings has only MY bookings, newest first", async () => {
  const a = await aBooking("list-a");
  const b = await aBooking("list-b");
  const second = await kit.book(a.eventId, a.tierId, 1, "list-a");
  const listA = await api("GET", "/api/bookings", { user: "list-a" });
  assert.deepEqual(listA.json.bookings.map((x) => x.reference), [second.json.booking.reference, a.reference]);
  assert.deepEqual((await api("GET", "/api/bookings", { user: "list-b" })).json.bookings.map((x) => x.reference), [b.reference]);
  assert.deepEqual((await api("GET", "/api/bookings", { user: "list-nobody" })).json.bookings, []);
  assert.ok(!listA.text.includes(b.reference), "B's reference never appears in A's list");
});

test("S13: an unknown booking reference is 404 for a logged-in person", async () => {
  assertError(await api("GET", "/api/bookings/BK-NOPE", { user: "att-1" }), 404, "BOOKING_NOT_FOUND");
});

test("S13: booking, paying and cancelling still work for the owner with a token", async () => {
  const { reference } = await aBooking("att-9");
  assert.equal((await api("POST", `/api/bookings/${reference}/pay`, { user: "att-9", body: { paymentToken: "tok_declined" } })).status, 402);
  assert.equal((await api("POST", `/api/bookings/${reference}/pay`, { user: "att-9", body: { paymentToken: "tok_success" } })).json.booking.status, "PAID");
  const other = await aBooking("att-9");
  assert.equal((await api("POST", `/api/bookings/${other.reference}/cancel`, { user: "att-9" })).json.booking.status, "CANCELLED");
});

test("an organizer can also book tickets (they are a logged-in person too)", async () => {
  const { eventId, tierId } = await kit.makePublished({ user: "org-1" });
  assert.equal((await kit.book(eventId, tierId, 1, "org-3")).status, 201);
});

test("the PASSWORD constant used by the test kit is a real, long enough password", () => {
  assert.ok(PASSWORD.length >= 8);
});
