const { Event, TicketTier } = require("../src/event");

const event = new Event(
  "event-1",
  "Lagos Tech Conference"
);

const generalTier = new TicketTier(
  "general",
  "General Admission",
  500000,
  2
);

event.addTicketTier(generalTier);

console.log("=== EVENT TICKETING DEMO ===");
console.log(`Event: ${event.name}`);
console.log(`Ticket capacity: ${generalTier.capacity}`);
console.log("");

console.log("1. Ada books 2 tickets.");

const adaBooking = event.book(
  "Ada",
  "general",
  2,
  "BK-0001"
);

console.log(`Booking created: ${adaBooking.reference}`);
console.log(`Tickets remaining: ${generalTier.available}`);
console.log("");

console.log("2. Chidi tries to book 1 ticket.");

try {
  event.book(
    "Chidi",
    "general",
    1,
    "BK-0002"
  );
} catch (error) {
  console.log(`Booking refused: ${error.message}`);
}

console.log("");

console.log("3. Chidi and Emeka join the waitlist.");

event.joinWaitlist("Chidi", "general", 1);
event.joinWaitlist("Emeka", "general", 1);

console.log(
  `First person in line: ${
    event.getNextWaitlistPerson("general").attendeeName
  }`
);

console.log("");

console.log("4. Ada cancels her booking.");

event.cancelBooking("BK-0001");

console.log(`Tickets available again: ${generalTier.available}`);

const nextPerson = event.getNextWaitlistPerson("general");

console.log(
  `Next person in line: ${nextPerson.attendeeName}`
);

console.log("");
console.log("=== DEMO COMPLETE ===");