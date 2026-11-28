// A clock that the code ASKS for the time, so tests can control "now".
//   const clock = createClock();            clock.now()  -> a Date
//   const fake = createFakeClock("2026-12-01T10:00:00Z");
//   fake.advance(10 * 60 * 1000);           // ten minutes later
// Nothing else in the project should call Date.now() for a business rule.

function createClock() {
  return { now: () => new Date() };
}

function createFakeClock(start = "2026-12-01T10:00:00.000Z") {
  let current = new Date(start).getTime();
  return {
    now: () => new Date(current),
    set(value) { current = new Date(value).getTime(); },
    advance(milliseconds) { current += milliseconds; },
  };
}

module.exports = { createClock, createFakeClock };
