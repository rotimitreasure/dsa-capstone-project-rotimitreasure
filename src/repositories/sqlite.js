// The DATA layer on SQLite. It offers the same methods as memory.js, so the
// services work with either one.
//
// Two rules make this file safe:
//   1. Every query uses placeholders (?). SQL is NEVER built by joining strings.
//   2. Seats are counted by the DATABASE, in one atomic statement. The
//      JavaScript copy of an event is only a picture taken earlier: it may be
//      out of date by the time we use it, so we never trust it for seat counts.

const { DomainError } = require("../errors");
const { Event, TicketTier } = require("../event");
const { Booking } = require("../booking");
const { assertTransition } = require("../bookingStateMachine");

function rowToTier(row) {
  const tier = new TicketTier(row.id, row.name, row.price_kobo, row.capacity);
  tier.sold = row.sold;
  return tier;
}

function rowToBooking(row) {
  const booking = new Booking(
    row.reference, row.attendee_name, row.tier_id, row.quantity, row.total_kobo, row.owner_id
  );
  booking.status = row.status;
  return booking;
}

// A user as the service needs it. The hash is only ever read for logging in.
function rowToUser(row) {
  return row && row.email ? { id: row.id, email: row.email, passwordHash: row.password_hash, role: row.role } : null;
}

class SqliteRepository {
  constructor(db) {
    this.db = db;
  }

  // ---- events: written by the organizer ----------------------------------------

  // Saves the event and its tier DEFINITIONS (name, price, capacity).
  // It never writes `sold` and never writes bookings: those only change through
  // createBooking / cancelBooking, because a saved copy could be out of date.
  async saveEvent(event) {
    this.#inTransaction(() => {
      this.#ensureUser(event.organizerId);
      this.db.prepare(
        `INSERT INTO events (id, title, city, venue, starts_at, status, organizer_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET
           title = excluded.title, city = excluded.city, venue = excluded.venue,
           starts_at = excluded.starts_at, status = excluded.status,
           organizer_id = excluded.organizer_id`
      ).run(event.id, event.name, event.city, event.venue, event.startsAt, event.status, event.organizerId);

      const saveTier = this.db.prepare(
        `INSERT INTO ticket_tiers (id, event_id, name, price_kobo, capacity)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET
           name = excluded.name, price_kobo = excluded.price_kobo, capacity = excluded.capacity`
      );
      for (const tier of event.ticketTiers.values()) {
        saveTier.run(tier.id, event.id, tier.name, tier.priceKobo, tier.capacity);
      }
    });
    return event;
  }

  async getEvent(eventId) {
    if (typeof eventId !== "string") return null;
    const row = this.db.prepare("SELECT * FROM events WHERE id = ?").get(eventId);
    return row ? this.#loadEvent(row) : null;
  }

  async listEvents() {
    return this.db.prepare("SELECT * FROM events ORDER BY rowid").all().map((row) => this.#loadEvent(row));
  }

  // Returns { event, booking } or null.
  async findBookingByReference(reference) {
    if (typeof reference !== "string") return null;
    const row = this.db.prepare("SELECT event_id FROM bookings WHERE reference = ?").get(reference);
    if (!row) return null;
    const event = await this.getEvent(row.event_id);
    return { event, booking: event.bookings.get(reference) };
  }

  // ---- seats: ONE atomic statement decides who gets them ---------------------------

  // Takes the seats and stores the booking, or throws SOLD_OUT.
  //
  //   UPDATE ticket_tiers SET sold = sold + ? WHERE id = ? AND sold + ? <= capacity
  //
  // The check ("is there room?") and the write ("take the seats") are ONE
  // statement, so nothing can happen between them. If it changed 0 rows, someone
  // else got the seats first.
  //
  // Why not a lock variable? It lives inside one JavaScript process, so it
  // fails with two servers, can stay locked after an error, and is easy to
  // forget. Why not "check twice"? The seat can still be taken in the gap
  // between the second check and the write; only a statement that checks and
  // writes together has no gap.
  async createBooking(event, booking) {
    return this.#inTransaction(() => {
      this.#ensureUser(booking.ownerId);
      const reserved = this.db.prepare(
        "UPDATE ticket_tiers SET sold = sold + ? WHERE id = ? AND sold + ? <= capacity"
      ).run(booking.quantity, booking.tierId, booking.quantity);
      if (reserved.changes === 0) throw new DomainError("SOLD_OUT");

      try {
        this.db.prepare(
          `INSERT INTO bookings
             (reference, event_id, tier_id, owner_id, attendee_name, quantity, total_kobo, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          booking.reference, event.id, booking.tierId, booking.ownerId,
          booking.attendeeName, booking.quantity, booking.totalKobo, booking.status
        );
      } catch (error) {
        // The throw rolls the transaction back, so the seats we just took are given back.
        if (/UNIQUE constraint failed: bookings\.reference/.test(error.message)) {
          throw new DomainError("DUPLICATE_BOOKING_REFERENCE");
        }
        throw error;
      }
      return booking;
    });
  }

  // Cancels a booking and gives its seats back, exactly once.
  async cancelBooking(event, booking) {
    if (booking.status === "CANCELLED") throw new DomainError("ALREADY_CANCELLED");
    assertTransition(booking.status, "CANCELLED");
    return this.#inTransaction(() => {
      const moved = this.db.prepare(
        "UPDATE bookings SET status = 'CANCELLED' WHERE reference = ? AND status = ?"
      ).run(booking.reference, booking.status);
      if (moved.changes === 0) this.#statusChanged(booking.reference, "CANCELLED");
      this.db.prepare("UPDATE ticket_tiers SET sold = sold - ? WHERE id = ?")
        .run(booking.quantity, booking.tierId);
      return this.#loadBooking(booking.reference);
    });
  }

  // Moves a booking to a new status, but only if it still has the status we
  // saw when we loaded it (compare-and-set). Cancelling goes through cancelBooking.
  async changeBookingStatus(event, booking, newStatus) {
    if (newStatus === "CANCELLED") return this.cancelBooking(event, booking);
    assertTransition(booking.status, newStatus);
    const moved = this.db.prepare(
      "UPDATE bookings SET status = ? WHERE reference = ? AND status = ?"
    ).run(newStatus, booking.reference, booking.status);
    if (moved.changes === 0) this.#statusChanged(booking.reference, newStatus);
    return this.#loadBooking(booking.reference);
  }

  // ---- users ------------------------------------------------------------------------

  // emails are saved lower-case by the service; the UNIQUE index decides who
  // got an email first, even when two sign-ups arrive at the same moment.
  async createUser({ id, email, passwordHash, role }) {
    try {
      this.db.prepare("INSERT INTO users (id, email, password_hash, role) VALUES (?, ?, ?, ?)")
        .run(id, email, passwordHash, role);
    } catch (error) {
      if (/UNIQUE constraint failed: users\.email/.test(error.message)) throw new DomainError("EMAIL_TAKEN");
      throw error;
    }
    return { id, email, role };
  }

  async findUserByEmail(email) {
    if (typeof email !== "string") return null;
    return rowToUser(this.db.prepare("SELECT * FROM users WHERE email = ?").get(email));
  }

  async findUserById(id) {
    if (typeof id !== "string") return null;
    return rowToUser(this.db.prepare("SELECT * FROM users WHERE id = ?").get(id));
  }

  // A person's own bookings, newest first: [{ event, booking }, ...]
  async listBookingsByOwner(ownerId) {
    if (typeof ownerId !== "string") return [];
    const rows = this.db.prepare("SELECT reference, event_id FROM bookings WHERE owner_id = ? ORDER BY id DESC").all(ownerId);
    const events = new Map();
    return rows.map((row) => {
      if (!events.has(row.event_id)) events.set(row.event_id, this.db.prepare("SELECT * FROM events WHERE id = ?").get(row.event_id));
      const event = this.#loadEvent(events.get(row.event_id));
      return { event, booking: event.bookings.get(row.reference) };
    });
  }

  // A read-only check of the numbers, for tests and the demo.
  async auditTier(tierId) {
    const tier = this.db.prepare("SELECT capacity, sold FROM ticket_tiers WHERE id = ?").get(tierId);
    if (!tier) return null;
    const booked = this.db.prepare(
      `SELECT COUNT(*) AS bookings, COALESCE(SUM(quantity), 0) AS seats
       FROM bookings WHERE tier_id = ? AND status <> 'CANCELLED'`
    ).get(tierId);
    return {
      capacity: tier.capacity,
      soldColumn: tier.sold,
      bookedSeats: Number(booked.seats),
      bookings: Number(booked.bookings),
    };
  }

  async close() {
    this.db.close();
  }

  // ---- private helpers ----------------------------------------------------------------

  #inTransaction(work) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      try { this.db.exec("ROLLBACK"); } catch { /* already rolled back */ }
      throw error;
    }
  }

  #ensureUser(userId) {
    if (userId) this.db.prepare("INSERT OR IGNORE INTO users (id) VALUES (?)").run(userId);
  }

  #loadEvent(row) {
    const event = new Event(row.id, row.title, {
      city: row.city, venue: row.venue, startsAt: row.starts_at, organizerId: row.organizer_id,
    });
    event.status = row.status;
    const tiers = this.db.prepare("SELECT * FROM ticket_tiers WHERE event_id = ? ORDER BY rowid").all(row.id);
    for (const tierRow of tiers) event.ticketTiers.set(tierRow.id, rowToTier(tierRow));
    const bookings = this.db.prepare("SELECT * FROM bookings WHERE event_id = ? ORDER BY id").all(row.id);
    for (const bookingRow of bookings) event.bookings.set(bookingRow.reference, rowToBooking(bookingRow));
    return event;
  }

  #loadBooking(reference) {
    return rowToBooking(this.db.prepare("SELECT * FROM bookings WHERE reference = ?").get(reference));
  }

  // The status was not what we expected: someone else changed it first.
  #statusChanged(reference, wanted) {
    const row = this.db.prepare("SELECT status FROM bookings WHERE reference = ?").get(reference);
    if (!row) throw new DomainError("BOOKING_NOT_FOUND");
    if (wanted === "CANCELLED" && row.status === "CANCELLED") throw new DomainError("ALREADY_CANCELLED");
    throw new DomainError("INVALID_TRANSITION", { from: row.status, to: wanted });
  }
}

function createSqliteRepository(db) {
  return new SqliteRepository(db);
}

module.exports = { SqliteRepository, createSqliteRepository };
