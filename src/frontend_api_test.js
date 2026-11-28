const test = require("node:test");
const assert = require("node:assert/strict");
const { load } = require("./frontend_kit");
const { startTestServer } = require("./http/apiTestKit");

// The website's api.js, tested against the REAL server (no more pretend data).

const kit = startTestServer();
test.before(kit.start);
test.after(kit.stop);

async function client(token = null, extra = {}) {
  const { createApi } = await load("api.js");
  const calls = { unauthenticated: 0 };
  const api = createApi({
    baseUrl: kit.base(), getToken: () => token, onUnauthenticated: () => { calls.unauthenticated += 1; }, ...extra,
  });
  return { api, calls };
}
const failure = (promise) => promise.then(() => null, (error) => error);
let n = 0;
const email = () => `web${++n}@example.com`;
const PASSWORD = "web-password-123";

// A pretend fetch that remembers what it was asked, for checking the request.
function fakeFetch(answer = { ok: true, status: 200, body: {} }) {
  const seen = [];
  const fetchFn = async (url, init) => {
    seen.push({ url, init });
    if (answer instanceof Error) throw answer;
    return { ok: answer.ok, status: answer.status, json: async () => { if (answer.body === undefined) throw new Error("not json"); return answer.body; } };
  };
  return { fetchFn, seen };
}

// ---- accounts ----------------------------------------------------------------------------------

test("signup and login give { user, token }, and a wrong password is an ApiError that does NOT log you out", async () => {
  const { api, calls } = await client();
  const address = email();
  const signedUp = await api.signup({ email: address, password: PASSWORD, role: "organizer" });
  assert.deepEqual(Object.keys(signedUp).sort(), ["token", "user"]);
  assert.equal(signedUp.user.role, "organizer");
  assert.equal((await api.login({ email: address, password: PASSWORD })).user.email, address);

  const wrong = await failure(api.login({ email: address, password: "not-the-password" }));
  assert.equal(wrong.name, "ApiError");
  assert.ok(wrong instanceof Error);
  assert.deepEqual([wrong.status, wrong.code, wrong.message], [401, "INVALID_CREDENTIALS", "Wrong email or password"]);
  assert.equal(calls.unauthenticated, 0, "a wrong password must not clear a saved login");
  assert.equal((await failure(api.signup({ email: address, password: PASSWORD }))).code, "EMAIL_TAKEN");
  assert.equal((await failure(api.signup({ email: "x", password: "short" }))).code, "VALIDATION");
});

test("me() works with a token; with none or a bad one it is UNAUTHENTICATED and the login is forgotten", async () => {
  const { token } = await (await client()).api.signup({ email: email(), password: PASSWORD });
  assert.ok((await (await client(token)).api.me()).user.id);
  for (const bad of [null, "garbage", `${token}x`]) {
    const { api, calls } = await client(bad);
    const error = await failure(api.me());
    assert.deepEqual([error.status, error.code], [401, "UNAUTHENTICATED"]);
    assert.equal(calls.unauthenticated, 1, "the page is told to forget the login");
  }
});

// ---- the organizer's calls -------------------------------------------------------------------------

test("an organizer can create, add a tier, publish, search, and unpublish through the client", async () => {
  const { api: org } = await client((await (await client()).api.signup({ email: email(), password: PASSWORD, role: "organizer" })).token);
  const { api: anyone } = await client();
  const { event } = await org.createEvent({ title: "Client Gala Zed", city: "Lagos", venue: "Hall", startsAt: "2026-12-05T17:00:00.000Z" });
  assert.equal(event.status, "DRAFT");
  assert.deepEqual((await anyone.listEvents({ q: "zed" })).events, []);

  const { tier } = await org.addTier(event.id, { name: "General", priceKobo: 500000, capacity: 3 });
  assert.equal(tier.available, 3);
  assert.equal((await org.publishEvent(event.id)).event.status, "PUBLISHED");

  const found = await anyone.listEvents({ q: "zed", sortBy: "price", maxPriceKobo: 500000, onlyAvailable: true });
  assert.deepEqual(found.events.map((e) => e.id), [event.id]);
  assert.equal((await anyone.getEvent(event.id)).event.tiers[0].name, "General");
  assert.ok((await org.listMyEvents()).events.some((e) => e.id === event.id));

  assert.equal((await org.unpublishEvent(event.id)).event.status, "DRAFT");
  assert.deepEqual((await anyone.listEvents({ q: "zed" })).events, []);
});

test("an attendee calling an organizer function gets FORBIDDEN", async () => {
  const { api } = await client((await (await client()).api.signup({ email: email(), password: PASSWORD })).token);
  const error = await failure(api.createEvent({ title: "No", city: "No", startsAt: "2026-12-05T17:00:00.000Z" }));
  assert.deepEqual([error.status, error.code], [403, "FORBIDDEN"]);
  assert.equal((await failure(api.listMyEvents())).code, "FORBIDDEN");
});

// ---- the attendee's calls ----------------------------------------------------------------------------

test("an attendee can book, fail to pay, pay, list their bookings, and cancel", async () => {
  const { eventId, tierId } = await kit.makePublished({ capacity: 5 });
  const { api } = await client((await (await client()).api.signup({ email: email(), password: PASSWORD })).token);
  const { booking } = await api.createBooking({ eventId, tierId, quantity: 2 });
  assert.equal(booking.status, "PENDING");

  const declined = await failure(api.pay(booking.reference, "tok_declined"));
  assert.deepEqual([declined.status, declined.code], [402, "PAYMENT_DECLINED"]);
  assert.equal((await api.pay(booking.reference, "tok_success")).booking.status, "PAID");
  assert.equal((await failure(api.pay(booking.reference, "tok_success"))).code, "INVALID_TRANSITION");

  const second = (await api.createBooking({ eventId, tierId, quantity: 1 })).booking;
  const mine = (await api.listMyBookings()).bookings;
  assert.deepEqual(mine.map((b) => b.reference), [second.reference, booking.reference]);
  assert.equal(mine[0].eventTitle, "Lagos Tech Meetup");
  assert.equal((await api.getBooking(booking.reference)).booking.status, "PAID");
  assert.equal((await api.cancelBooking(second.reference)).booking.status, "CANCELLED");
  assert.equal((await api.cancelBooking(booking.reference)).booking.status, "REFUNDED"); // Build 8: paid bookings are refunded
  assert.equal((await failure(api.cancelBooking(booking.reference))).code, "ALREADY_CANCELLED");
});

test("another person's booking is FORBIDDEN through the client too", async () => {
  const { eventId, tierId } = await kit.makePublished({ capacity: 5 });
  const mine = await client((await (await client()).api.signup({ email: email(), password: PASSWORD })).token);
  const theirs = await client((await (await client()).api.signup({ email: email(), password: PASSWORD })).token);
  const { booking } = await mine.api.createBooking({ eventId, tierId, quantity: 1 });
  assert.equal((await failure(theirs.api.getBooking(booking.reference))).code, "FORBIDDEN");
  assert.equal((await failure(theirs.api.pay(booking.reference, "tok_success"))).code, "FORBIDDEN");
  assert.deepEqual((await theirs.api.listMyBookings()).bookings, []);
});

// ---- exactly what is sent --------------------------------------------------------------------------------

test("the address is built safely: odd values are encoded, empty ones left out, zero is kept", async () => {
  const { fetchFn, seen } = fakeFetch();
  const { createApi } = await load("api.js");
  const api = createApi({ baseUrl: "http://x", getToken: () => null, fetchFn });
  await api.listEvents({ q: "a&b=c d", city: "", maxPriceKobo: 0, onlyAvailable: true, sortBy: "price", from: undefined, to: null });
  await api.listEvents({});
  await api.getEvent("a/b?c d");
  await api.pay("BK-1/../x", "tok_success");
  assert.equal(seen[0].url, "http://x/api/events?q=a%26b%3Dc+d&maxPriceKobo=0&onlyAvailable=true&sortBy=price");
  assert.equal(seen[1].url, "http://x/api/events");
  assert.equal(seen[2].url, "http://x/api/events/a%2Fb%3Fc%20d");
  assert.equal(seen[3].url, "http://x/api/bookings/BK-1%2F..%2Fx/pay");
});

test("the Authorization header is sent only when there is a token; GET has no body; POST sends JSON", async () => {
  const { createApi } = await load("api.js");
  const anonymous = fakeFetch();
  await createApi({ getToken: () => null, fetchFn: anonymous.fetchFn }).listEvents();
  assert.equal(anonymous.seen[0].init.headers.Authorization, undefined);
  assert.equal(anonymous.seen[0].init.body, undefined);

  const named = fakeFetch();
  await createApi({ getToken: () => "abc.def.ghi", fetchFn: named.fetchFn }).createBooking({ eventId: "e", tierId: "t", quantity: 1 });
  assert.equal(named.seen[0].init.headers.Authorization, "Bearer abc.def.ghi");
  assert.equal(named.seen[0].init.headers["Content-Type"], "application/json");
  assert.equal(named.seen[0].init.method, "POST");
  assert.deepEqual(JSON.parse(named.seen[0].init.body), { eventId: "e", tierId: "t", quantity: 1 });
});

test("pay sends ONLY the payment token, never anything about a card", async () => {
  const { createApi } = await load("api.js");
  const { fetchFn, seen } = fakeFetch();
  await createApi({ getToken: () => "t.t.t", fetchFn }).pay("BK-1", "tok_success");
  assert.deepEqual(JSON.parse(seen[0].init.body), { paymentToken: "tok_success" });
});

// ---- when things go wrong ---------------------------------------------------------------------------------

test("no connection is ApiError NETWORK (status 0), and it does not forget the login", async () => {
  const { createApi } = await load("api.js");
  let forgot = 0;
  const api = createApi({ getToken: () => "x.y.z", onUnauthenticated: () => (forgot += 1), fetchFn: fakeFetch(new TypeError("Failed to fetch")).fetchFn });
  const error = await failure(api.listEvents());
  assert.deepEqual([error.status, error.code], [0, "NETWORK"]);
  assert.match(error.message, /could not reach the server/);
  assert.equal(forgot, 0);
});

test("an answer that is not JSON is an ApiError UNKNOWN with the real status", async () => {
  const { createApi } = await load("api.js");
  const api = createApi({ fetchFn: fakeFetch({ ok: false, status: 502, body: undefined }).fetchFn });
  const error = await failure(api.getEvent("x"));
  assert.deepEqual([error.status, error.code], [502, "UNKNOWN"]);
});

test("the pretend card company: two test cards are declined, and no card digits end up in a token", async () => {
  const { tokenizeCard } = await load("api.js");
  assert.equal(tokenizeCard("4242 4242 4242 4242"), "tok_success");
  assert.equal(tokenizeCard("4000 0000 0000 0002"), "tok_declined");
  assert.equal(tokenizeCard("4000-0000-0000-9995"), "tok_declined");
  assert.ok(!/\d{4}/.test(tokenizeCard("5555 5555 5555 4444")));
});
