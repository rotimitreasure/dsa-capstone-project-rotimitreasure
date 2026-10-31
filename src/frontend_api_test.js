const test = require("node:test");
const assert = require("node:assert/strict");
const { load } = require("./frontend_kit");
const { searchEvents } = require("./eventSearch"); // the REAL server's search rules
const { startTestServer } = require("./http/apiTestKit");

// The website's api.js pretends to be the server. These tests keep the pretend
// version honest: same rules, same answers, same errors as the real one.

const fresh = async () => {
  const { createApi } = await load("api.js");
  return createApi({ delayMs: 0 });
};
const problem = (promise) => promise.then(() => null, (error) => error);

// ---- behaviour ----------------------------------------------------------------------------------

test("every api function returns a promise", async () => {
  const api = await fresh();
  assert.ok(api.listEvents() instanceof Promise);
  assert.ok(api.getEvent("evt-lagos-tech") instanceof Promise);
});

test("listEvents: all published events, soonest first", async () => {
  const { events } = await (await fresh()).listEvents();
  assert.deepEqual(events.map((e) => e.title), [
    "Lagos Tech Meetup", "Lagos Comedy Night", "Abuja Jazz Night",
    "Port Harcourt Food Fair", "Kano Craft Market", "Ibadan Book Fair",
  ]);
});

test("listEvents: a bad filter is a 400 VALIDATION, like the server", async () => {
  const api = await fresh();
  for (const bad of [{ from: "tomorrow" }, { to: "2026-02-31" }, { maxPriceKobo: -1 }, { maxPriceKobo: 12.5 }, { onlyAvailable: "yes" }, { sortBy: "popularity" }, { sortBy: "toString" }, { q: 5 }]) {
    const error = await problem(api.listEvents(bad));
    assert.equal(error?.code, "VALIDATION", JSON.stringify(bad));
    assert.equal(error.status, 400);
  }
});

test("getEvent: tiers show how many seats are available, and the data is a copy", async () => {
  const api = await fresh();
  const { event } = await api.getEvent("evt-lagos-tech");
  assert.deepEqual(event.tiers.map((t) => [t.name, t.available]), [["Early bird", 0], ["General", 38], ["VIP", 3]]);
  event.tiers[0].available = 999; // changing our copy changes nothing
  event.title = "HACKED";
  assert.equal((await api.getEvent("evt-lagos-tech")).event.title, "Lagos Tech Meetup");
  const missing = await problem(api.getEvent("nope"));
  assert.deepEqual([missing.status, missing.code], [404, "NOT_FOUND"]);
});

test("createBooking: a PENDING booking, seats are taken, the price is whole kobo", async () => {
  const api = await fresh();
  const { booking } = await api.createBooking({ eventId: "evt-lagos-tech", tierId: "tier-lagos-general", quantity: 2 });
  assert.match(booking.reference, /^BK-[0-9A-F]{10}$/);
  assert.equal(booking.status, "PENDING");
  assert.equal(booking.totalKobo, 1000000);
  const general = (await api.getEvent("evt-lagos-tech")).event.tiers.find((t) => t.id === "tier-lagos-general");
  assert.equal(general.available, 36);
});

test("createBooking: sold out, or more than is left, is 409 SOLD_OUT", async () => {
  const api = await fresh();
  const soldOutTier = await problem(api.createBooking({ eventId: "evt-lagos-tech", tierId: "tier-lagos-early", quantity: 1 }));
  assert.deepEqual([soldOutTier.status, soldOutTier.code], [409, "SOLD_OUT"]);
  const tooMany = await problem(api.createBooking({ eventId: "evt-lagos-tech", tierId: "tier-lagos-vip", quantity: 4 }));
  assert.equal(tooMany.code, "SOLD_OUT");
  const vip = (await api.getEvent("evt-lagos-tech")).event.tiers.find((t) => t.id === "tier-lagos-vip");
  assert.equal(vip.available, 3, "nothing was taken");
});

test("createBooking: bad quantities and unknown ids", async () => {
  const api = await fresh();
  const book = (extra) => problem(api.createBooking({ eventId: "evt-lagos-tech", tierId: "tier-lagos-general", quantity: 1, ...extra }));
  for (const quantity of [0, -1, 1.5, 11, "2", null, undefined]) assert.equal((await book({ quantity }))?.code, "VALIDATION", String(quantity));
  assert.equal((await book({ tierId: "nope" })).code, "TICKET_TIER_NOT_FOUND");
  assert.equal((await book({ eventId: "nope" })).code, "NOT_FOUND");
  assert.equal((await book({ eventId: 5 })).code, "VALIDATION");
});

test("pay: a declined card leaves the booking PENDING, and the person can try again", async () => {
  const api = await fresh();
  const { booking } = await api.createBooking({ eventId: "evt-abuja-jazz", tierId: "tier-abuja-general", quantity: 1 });
  const declined = await problem(api.pay(booking.reference, "tok_declined"));
  assert.deepEqual([declined.status, declined.code], [402, "PAYMENT_DECLINED"]);
  assert.equal((await problem(api.pay(booking.reference, "tok_whatever"))).code, "PAYMENT_DECLINED");
  const paid = await api.pay(booking.reference, "tok_success");
  assert.equal(paid.booking.status, "PAID");
});

test("pay: a paid or cancelled booking cannot be paid again", async () => {
  const api = await fresh();
  const make = async () => (await api.createBooking({ eventId: "evt-abuja-jazz", tierId: "tier-abuja-general", quantity: 1 })).booking.reference;
  const paid = await make();
  await api.pay(paid, "tok_success");
  assert.equal((await problem(api.pay(paid, "tok_success"))).code, "INVALID_TRANSITION");
  const cancelled = await make();
  await api.cancelBooking(cancelled);
  assert.equal((await problem(api.pay(cancelled, "tok_success"))).code, "INVALID_TRANSITION");
  assert.equal((await problem(api.pay("BK-NOPE", "tok_success"))).code, "BOOKING_NOT_FOUND");
  assert.equal((await problem(api.pay(paid, ""))).code, "VALIDATION");
});

test("cancelBooking: gives the seats back once; a paid booking cannot be cancelled", async () => {
  const api = await fresh();
  const seats = async () => (await api.getEvent("evt-lagos-tech")).event.tiers.find((t) => t.id === "tier-lagos-vip").available;
  const { booking } = await api.createBooking({ eventId: "evt-lagos-tech", tierId: "tier-lagos-vip", quantity: 2 });
  assert.equal(await seats(), 1);
  assert.equal((await api.cancelBooking(booking.reference)).booking.status, "CANCELLED");
  assert.equal(await seats(), 3);
  assert.equal((await problem(api.cancelBooking(booking.reference))).code, "ALREADY_CANCELLED");
  assert.equal(await seats(), 3, "seats are not given back twice");
  const second = (await api.createBooking({ eventId: "evt-lagos-tech", tierId: "tier-lagos-vip", quantity: 1 })).booking.reference;
  await api.pay(second, "tok_success");
  assert.equal((await problem(api.cancelBooking(second))).code, "INVALID_STATE");
});

test("tokenizeCard: the card number never becomes part of the token", async () => {
  const { tokenizeCard } = await load("api.js");
  assert.equal(tokenizeCard("4242 4242 4242 4242"), "tok_success");
  assert.equal(tokenizeCard("4000 0000 0000 0002"), "tok_declined");
  assert.equal(tokenizeCard("4000-0000-0000-9995"), "tok_declined");
  for (const number of ["4242 4242 4242 4242", "5555 5555 5555 4444"]) {
    assert.ok(!/\d{4}/.test(tokenizeCard(number)), "no digits from the card in the token");
  }
});

// ---- the pretend search follows the REAL search rules ---------------------------------------------

test("listEvents gives exactly what the server's own search code gives", async () => {
  const api = await fresh();
  const { events: all } = await api.listEvents();
  const cases = [
    {}, { q: "JAZZ" }, { q: "lake" }, { q: "  fair " }, { q: "zzz" }, { city: "lagos" }, { city: "Lag" },
    { maxPriceKobo: 300000 }, { maxPriceKobo: 0 }, { onlyAvailable: true }, { onlyAvailable: false },
    { from: "2026-12-08" }, { to: "2026-12-05" }, { from: "2026-12-05", to: "2026-12-12" },
    { to: "2026-12-05T16:59:59Z" }, { city: "Lagos", maxPriceKobo: 500000, onlyAvailable: true },
  ];
  for (const sortBy of ["date", "price", "availability"]) {
    for (const criteria of cases) {
      const mine = (await api.listEvents({ ...criteria, sortBy })).events;
      const theirs = searchEvents(all, criteria, sortBy);
      assert.deepEqual(mine, theirs, `${sortBy} ${JSON.stringify(criteria)}`);
    }
  }
});

// ---- same shapes and same errors as the REAL server -------------------------------------------------

const kit = startTestServer();
test.before(kit.start);
test.after(kit.stop);

const keys = (object) => Object.keys(object).sort();
const real = (res) => ({ status: res.status, code: res.json.error.code, message: res.json.error.message });
const pretend = (error) => ({ status: error.status, code: error.code, message: error.message });

test("the answers have the same fields as the real API", async () => {
  const api = await fresh();
  const { eventId, tierId } = await kit.makePublished({ capacity: 5 });

  const realList = (await kit.api("GET", "/api/events?sortBy=price")).json.events[0];
  const mockList = (await api.listEvents()).events[0];
  assert.deepEqual(keys(mockList), keys(realList));

  const realEvent = (await kit.api("GET", `/api/events/${eventId}`)).json.event;
  const mockEvent = (await api.getEvent("evt-lagos-tech")).event;
  assert.deepEqual(keys(mockEvent), keys(realEvent));
  assert.deepEqual(keys(mockEvent.tiers[0]), keys(realEvent.tiers[0]));

  const realBooking = (await kit.book(eventId, tierId, 1)).json.booking;
  const mockBooking = (await api.createBooking({ eventId: "evt-abuja-jazz", tierId: "tier-abuja-general", quantity: 1 })).booking;
  assert.deepEqual(keys(mockBooking), keys(realBooking));
  const realPaid = (await kit.api("POST", `/api/bookings/${realBooking.reference}/pay`, { user: "att-1", body: { paymentToken: "tok_success" } })).json.booking;
  assert.deepEqual(keys((await api.pay(mockBooking.reference, "tok_success")).booking), keys(realPaid));
});

test("the errors have the same status, code and message as the real API", async () => {
  const api = await fresh();
  const pay = (reference, token) => kit.api("POST", `/api/bookings/${reference}/pay`, { user: "att-1", body: { paymentToken: token } });
  const cancel = (reference) => kit.api("POST", `/api/bookings/${reference}/cancel`, { user: "att-1" });
  const { eventId, tierId } = await kit.makePublished({ capacity: 3 });
  const mock = (tier = "tier-abuja-general") => api.createBooking({ eventId: "evt-abuja-jazz", tierId: tier, quantity: 1 }).then((r) => r.booking.reference);
  const realRef = async () => (await kit.book(eventId, tierId, 1)).json.booking.reference;

  const pairs = [
    ["sold out", problem(api.createBooking({ eventId: "evt-lagos-tech", tierId: "tier-lagos-vip", quantity: 4 })), kit.book(eventId, tierId, 4)],
    ["unknown event", problem(api.getEvent("nope")), kit.api("GET", "/api/events/nope")],
    ["quantity 0", problem(api.createBooking({ eventId: "evt-abuja-jazz", tierId: "tier-abuja-general", quantity: 0 })), kit.book(eventId, tierId, 0)],
    ["unknown tier", problem(api.createBooking({ eventId: "evt-abuja-jazz", tierId: "nope", quantity: 1 })), kit.book(eventId, "nope", 1)],
    ["bad sort", problem(api.listEvents({ sortBy: "popularity" })), kit.api("GET", "/api/events?sortBy=popularity")],
    ["unknown booking", problem(api.pay("BK-NOPE", "tok_success")), pay("BK-NOPE", "tok_success")],
  ];
  for (const [name, mockPromise, realPromise] of pairs) {
    assert.deepEqual(pretend(await mockPromise), real(await realPromise), name);
  }

  const m1 = await mock(), r1 = await realRef();
  assert.deepEqual(pretend(await problem(api.pay(m1, "tok_declined"))), real(await pay(r1, "tok_declined")), "declined card");
  await api.pay(m1, "tok_success"); await pay(r1, "tok_success");
  assert.deepEqual(pretend(await problem(api.pay(m1, "tok_success"))), real(await pay(r1, "tok_success")), "paying twice");
  assert.deepEqual(pretend(await problem(api.cancelBooking(m1))), real(await cancel(r1)), "cancelling a paid booking");
  const m2 = await mock(), r2 = await realRef();
  await api.cancelBooking(m2); await cancel(r2);
  assert.deepEqual(pretend(await problem(api.cancelBooking(m2))), real(await cancel(r2)), "cancelling twice");
  assert.deepEqual(pretend(await problem(api.pay(m2, "tok_success"))), real(await pay(r2, "tok_success")), "paying a cancelled booking");
});
