// FOR THE DEMO AND THE TESTS ONLY. Never use this in the server.
//
// This is the mistake we are learning to avoid: read the seats, check them in
// JavaScript, then write the new number back. Between the read and the write,
// other requests get a turn, so many of them all see "1 seat free" at once.

const { DomainError } = require("../src/errors");
const { SqliteRepository } = require("../src/repositories/sqlite");

class NaiveSqliteRepository extends SqliteRepository {
  async createBooking(event, booking) {
    // The event was loaded EARLIER, so this is only a picture of the past.
    const tier = event.ticketTiers.get(booking.tierId);
    if (tier.available < booking.quantity) throw new DomainError("SOLD_OUT"); // stale check

    await Promise.resolve(); // anything slow (disk, network) lets other requests run here

    // Stale write: it saves "what I saw + my seats", wiping out everyone else's seats.
    // Every single write looks valid to the database (sold = 1 <= capacity = 1),
    // so even the CHECK constraint cannot notice.
    this.db.prepare("INSERT OR IGNORE INTO users (id) VALUES (?)").run(booking.ownerId);
    this.db.prepare("UPDATE ticket_tiers SET sold = ? WHERE id = ?")
      .run(tier.sold + booking.quantity, tier.id);
    this.db.prepare(
      `INSERT INTO bookings
         (reference, event_id, tier_id, owner_id, attendee_name, quantity, total_kobo, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(booking.reference, event.id, booking.tierId, booking.ownerId,
      booking.attendeeName, booking.quantity, booking.totalKobo, booking.status);
    return booking;
  }
}

module.exports = { NaiveSqliteRepository };
