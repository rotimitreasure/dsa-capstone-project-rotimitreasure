const test = require("node:test");
const assert = require("node:assert/strict");
const {
  STATES,
  TRANSITIONS,
  canTransition,
  assertTransition,
  isFinal,
} = require("./bookingStateMachine");
const { Booking } = require("./booking");
const { Event, TicketTier } = require("./event");

const ALL = Object.values(STATES);

// The ONLY moves that are allowed. Every other pair must be refused.
const ALLOWED = new Set([
  "PENDING->PAID",
  "PENDING->CANCELLED",
  "PAID->CHECKED_IN",
  "PAID->REFUNDED",
  "PAID->CANCELLED",
]);

test("there are exactly five states", () => {
  assert.deepEqual([...ALL].sort(), ["CANCELLED", "CHECKED_IN", "PAID", "PENDING", "REFUNDED"]);
});

// One test for every one of the 25 pairs, so a wrong move is named in the output.
for (const from of ALL) {
  for (const to of ALL) {
    const allowed = ALLOWED.has(`${from}->${to}`);
    test(`${from} -> ${to} is ${allowed ? "allowed" : "refused"}`, () => {
      assert.equal(canTransition(from, to), allowed);
      if (allowed) {
        assert.doesNotThrow(() => assertTransition(from, to));
      } else {
        assert.throws(() => assertTransition(from, to), { code: "INVALID_TRANSITION" });
      }
    });
  }
}

test("CANCELLED, REFUNDED and CHECKED_IN are final: nothing leaves them", () => {
  for (const state of ["CANCELLED", "REFUNDED", "CHECKED_IN"]) {
    assert.equal(isFinal(state), true, state);
    assert.deepEqual(TRANSITIONS[state], []);
  }
  assert.equal(isFinal("PENDING"), false);
  assert.equal(isFinal("PAID"), false);
});

test("unknown states and bad values are refused", () => {
  assert.equal(canTransition("PENDING", "FLYING"), false);
  assert.equal(canTransition("NOPE", "PAID"), false);
  assert.equal(canTransition(undefined, "PAID"), false);
  assert.equal(canTransition("PENDING", null), false);
  assert.equal(canTransition("toString", "PAID"), false);
  assert.throws(() => assertTransition("PENDING", "FLYING"), { code: "INVALID_TRANSITION" });
});

test("the refusal says which move was tried", () => {
  try {
    assertTransition("CANCELLED", "PAID");
    assert.fail("should have thrown");
  } catch (error) {
    assert.equal(error.code, "INVALID_TRANSITION");
    assert.deepEqual(error.details, { from: "CANCELLED", to: "PAID" });
  }
});

test("the table of moves cannot be changed by accident", () => {
  assert.throws(() => {
    TRANSITIONS.CANCELLED.push("PAID");
  }, TypeError);
  assert.equal(canTransition("CANCELLED", "PAID"), false);
});

// ---- Booking uses the state machine ----------------------------------------

test("a new booking starts as PENDING and can be paid", () => {
  const booking = new Booking("BK-1", "Ada", "general", 1, 500000);
  assert.equal(booking.status, "PENDING");
  booking.moveTo("PAID");
  assert.equal(booking.status, "PAID");
});

test("paying a cancelled booking is refused and the status does not change", () => {
  const booking = new Booking("BK-1", "Ada", "general", 1, 500000);
  booking.moveTo("CANCELLED");
  assert.throws(() => booking.moveTo("PAID"), { code: "INVALID_TRANSITION" });
  assert.equal(booking.status, "CANCELLED");
});

test("a booking cannot be checked in before it is paid", () => {
  const booking = new Booking("BK-1", "Ada", "general", 1, 500000);
  assert.throws(() => booking.moveTo("CHECKED_IN"), { code: "INVALID_TRANSITION" });
  assert.equal(booking.status, "PENDING");
});

function eventWithBooking(quantity = 2) {
  const event = new Event("event-1", "Lagos Tech Conference");
  event.addTicketTier(new TicketTier("general", "General", 500000, 5));
  event.book("Ada", "general", quantity, "BK-1");
  return event;
}

test("cancelling a paid booking is allowed and releases its seats", () => {
  const event = eventWithBooking(2);
  event.findBooking("BK-1").moveTo("PAID");
  event.cancelBooking("BK-1");
  assert.equal(event.findBooking("BK-1").status, "CANCELLED");
  assert.equal(event.getTicketTier("general").available, 5);
});

test("cancelling a refunded or checked-in booking is refused and seats are NOT released", () => {
  for (const finalState of ["REFUNDED", "CHECKED_IN"]) {
    const event = eventWithBooking(2);
    const booking = event.findBooking("BK-1");
    booking.moveTo("PAID");
    booking.moveTo(finalState);
    assert.throws(() => event.cancelBooking("BK-1"), { code: "INVALID_TRANSITION" }, finalState);
    assert.equal(booking.status, finalState);
    assert.equal(event.getTicketTier("general").available, 3, `${finalState}: seats stay taken`);
  }
});

test("cancelling twice still gives ALREADY_CANCELLED (Build 1 behaviour is kept)", () => {
  const event = eventWithBooking(1);
  event.cancelBooking("BK-1");
  assert.throws(() => event.cancelBooking("BK-1"), { code: "ALREADY_CANCELLED" });
  assert.equal(event.getTicketTier("general").available, 5);
});
