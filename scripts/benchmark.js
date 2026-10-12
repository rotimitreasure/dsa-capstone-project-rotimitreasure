const { performance } = require("node:perf_hooks");

const totalBookings = 100000;
const bookings = new Map();
const bookingsArray = [];

for (let i = 1; i <= totalBookings; i += 1) {
  const reference = `BK-${String(i).padStart(6, "0")}`;
  const booking = {
    reference,
    attendeeName: `Attendee ${i}`
  };

  bookings.set(reference, booking);
  bookingsArray.push(booking);
}

const targetReference = `BK-${String(totalBookings).padStart(6, "0")}`;

const mapStart = performance.now();

for (let i = 0; i < 1000; i += 1) {
  bookings.get(targetReference);
}

const mapEnd = performance.now();

const arrayStart = performance.now();

for (let i = 0; i < 1000; i += 1) {
  bookingsArray.find(
    (booking) => booking.reference === targetReference
  );
}

const arrayEnd = performance.now();

console.log("=== LOOKUP BENCHMARK ===");
console.log(`Bookings: ${totalBookings}`);
console.log(`Lookups: 1000`);
console.log(`Map.get: ${(mapEnd - mapStart).toFixed(4)} ms`);
console.log(`Array.find: ${(arrayEnd - arrayStart).toFixed(4)} ms`);