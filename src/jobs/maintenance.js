// The maintenance job (S10, S12): the work that must happen even when nobody
// is clicking.
//   1. unpaid bookings whose hold ran out are cancelled and their seats released
//      (the seats go straight to the waitlist);
//   2. waitlist offers nobody answered in time expire, and the seat passes to
//      the next person in line.
// Tests call runMaintenance() directly. The server runs it with setInterval.

async function runMaintenance({ repository, clock }) {
  const now = clock.now();
  const expiredBookings = await repository.expireStaleBookings(now);
  const expiredOffers = await repository.expireStaleOffers(now);
  return { expiredBookings, expiredOffers };
}

// Starts the timer. The returned function stops it. A run that is still going
// is never started twice, and an error is logged, never thrown (it must not stop the server).
function startMaintenance({ repository, clock, everySeconds = 15, logger = console.error }) {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await runMaintenance({ repository, clock });
    } catch (error) {
      logger(error);
    } finally {
      running = false;
    }
  }, everySeconds * 1000);
  timer.unref(); // the timer alone must not keep the process alive
  return () => clearInterval(timer);
}

module.exports = { runMaintenance, startMaintenance };
