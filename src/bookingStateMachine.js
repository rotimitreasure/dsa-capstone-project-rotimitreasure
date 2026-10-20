// The life of a booking, written as DATA: a list of states and the only moves
// allowed between them. Later builds (payment, refunds, expiry, check-in) must
// go through assertTransition, so an illegal move can never happen by accident.
//
//   PENDING --> PAID --> CHECKED_IN
//      |         |
//      |         +-----> REFUNDED
//      |         |
//      +---------+-----> CANCELLED
//
// CANCELLED, REFUNDED and CHECKED_IN are final: nothing leaves them.

const { DomainError } = require("./errors");

const STATES = Object.freeze({
  PENDING: "PENDING",
  PAID: "PAID",
  CANCELLED: "CANCELLED",
  REFUNDED: "REFUNDED",
  CHECKED_IN: "CHECKED_IN",
});

const TRANSITIONS = Object.freeze({
  [STATES.PENDING]: Object.freeze([STATES.PAID, STATES.CANCELLED]),
  [STATES.PAID]: Object.freeze([STATES.CHECKED_IN, STATES.REFUNDED, STATES.CANCELLED]),
  [STATES.CANCELLED]: Object.freeze([]),
  [STATES.REFUNDED]: Object.freeze([]),
  [STATES.CHECKED_IN]: Object.freeze([]),
});

function isState(value) {
  return typeof value === "string" && Object.hasOwn(TRANSITIONS, value);
}

// true only for a move that is on the list. Unknown states are never allowed.
function canTransition(from, to) {
  return isState(from) && isState(to) && TRANSITIONS[from].includes(to);
}

function isFinal(state) {
  return isState(state) && TRANSITIONS[state].length === 0;
}

function assertTransition(from, to) {
  if (!canTransition(from, to)) {
    throw new DomainError("INVALID_TRANSITION", { from, to });
  }
}

module.exports = { STATES, TRANSITIONS, canTransition, assertTransition, isFinal };
