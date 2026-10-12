const test = require("node:test");
const assert = require("node:assert/strict");

const { Event, TicketTier } = require("./event");

test("a valid booking is created and reduces available capacity", () => {
  const event = new Event("event-1", "Lagos Tech Conference");

  event.addTicketTier(
    new TicketTier("general", "General Admission", 500000, 5)
  );

  const booking = event.book(
    "Ada",
    "general",
    2,
    "BK-0001"
  );

  assert.equal(booking.reference, "BK-0001");
  assert.equal(booking.quantity, 2);
  assert.equal(booking.totalKobo, 1000000);
  assert.equal(event.getTicketTier("general").available, 3);
});

test("booking beyond available capacity is rejected", () => {
  const event = new Event("event-1", "Lagos Tech Conference");

  event.addTicketTier(
    new TicketTier("general", "General Admission", 500000, 2)
  );

  event.book("Ada", "general", 2, "BK-0001");

  assert.throws(
    () => event.book("Chidi", "general", 1, "BK-0002"),
    { message: "SOLD_OUT" }
  );

  assert.equal(event.getTicketTier("general").sold, 2);
});

test("invalid ticket quantity is rejected", () => {
  const event = new Event("event-1", "Lagos Tech Conference");

  event.addTicketTier(
    new TicketTier("general", "General Admission", 500000, 10)
  );

  assert.throws(
    () => event.book("Ada", "general", 0, "BK-0001"),
    { message: "VALIDATION" }
  );

  assert.throws(
    () => event.book("Ada", "general", 11, "BK-0002"),
    { message: "VALIDATION" }
  );
});

test("booking can be found by its reference", () => {
  const event = new Event("event-1", "Lagos Tech Conference");

  event.addTicketTier(
    new TicketTier("general", "General Admission", 500000, 5)
  );

  event.book("Ada", "general", 1, "BK-0001");

  const booking = event.findBooking("BK-0001");

  assert.equal(booking.attendeeName, "Ada");
  assert.equal(booking.status, "CONFIRMED");
});

test("cancelling a booking releases its tickets", () => {
  const event = new Event("event-1", "Lagos Tech Conference");

  event.addTicketTier(
    new TicketTier("general", "General Admission", 500000, 2)
  );

  event.book("Ada", "general", 2, "BK-0001");

  event.cancelBooking("BK-0001");

  assert.equal(event.getTicketTier("general").available, 2);
  assert.equal(
    event.findBooking("BK-0001").status,
    "CANCELLED"
  );
});