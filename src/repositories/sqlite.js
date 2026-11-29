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
const { createClock } = require("../lib/clock");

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
  booking.expiresAt = row.expires_at ?? null;
  booking.refundKobo = row.refund_kobo ?? 0;
  booking.checkedInAt = row.checked_in_at ?? null;
  booking.cancelReason = row.cancel_reason ?? null;
  return booking;
}

// A user as the service needs it. The hash is only ever read for logging in.
function rowToUser(row) {
  return row && row.email ? { id: row.id, email: row.email, passwordHash: row.password_hash, role: row.role } : null;
}

// `clock` gives "now" (tests use a fake one). `offerSeconds` is how long a
// waitlist offer holds a seat before it passes to the next person.
class SqliteRepository {
  constructor(db, { clock = createClock(), offerSeconds = 600 } = {}) {
    this.db = db;
    this.clock = clock;
    this.offerSeconds = offerSeconds;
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
             (reference, event_id, tier_id, owner_id, attendee_name, quantity, total_kobo, status, expires_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          booking.reference, event.id, booking.tierId, booking.ownerId,
          booking.attendeeName, booking.quantity, booking.totalKobo, booking.status, booking.expiresAt ?? null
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

  // Cancels a booking and gives its seats back, exactly once. The seats go
  // straight to the first people on the waitlist (inside the same transaction,
  // so nobody can slip in between).
  //   reason: "USER" (they cancelled) or "EXPIRED" (the 10 minute hold ran out)
  async cancelBooking(event, booking, { reason = "USER" } = {}) {
    if (booking.status === "CANCELLED" || booking.status === "REFUNDED") throw new DomainError("ALREADY_CANCELLED");
    assertTransition(booking.status, "CANCELLED");
    return this.#inTransaction(() => {
      const moved = this.db.prepare(
        "UPDATE bookings SET status = 'CANCELLED', cancel_reason = ? WHERE reference = ? AND status = ?"
      ).run(reason, booking.reference, booking.status);
      if (moved.changes === 0) this.#statusChanged(booking.reference, "CANCELLED");
      this.#releaseSeats(booking.tierId, booking.quantity, this.clock.now());
      return this.#loadBooking(booking.reference);
    });
  }

  // Cancels a PAID booking and records the money handed back. Like cancelBooking,
  // it is a compare-and-set on the status, so cancelling twice releases the seats once.
  // With nothing refunded the booking becomes CANCELLED, otherwise REFUNDED.
  async refundBooking(event, booking, { refundKobo }) {
    if (booking.status === "CANCELLED" || booking.status === "REFUNDED") throw new DomainError("ALREADY_CANCELLED");
    if (!Number.isSafeInteger(refundKobo) || refundKobo < 0 || refundKobo > booking.totalKobo) {
      throw new DomainError("VALIDATION");
    }
    const newStatus = refundKobo > 0 ? "REFUNDED" : "CANCELLED";
    assertTransition(booking.status, newStatus);
    return this.#inTransaction(() => {
      const moved = this.db.prepare(
        "UPDATE bookings SET status = ?, refund_kobo = ?, cancel_reason = 'USER' WHERE reference = ? AND status = 'PAID'"
      ).run(newStatus, refundKobo, booking.reference);
      if (moved.changes === 0) this.#statusChanged(booking.reference, newStatus);
      this.#releaseSeats(booking.tierId, booking.quantity, this.clock.now());
      return this.#loadBooking(booking.reference);
    });
  }

  // Moves a booking to a new status, but only if it still has the status we
  // saw when we loaded it (compare-and-set). Cancelling goes through cancelBooking.
  async changeBookingStatus(event, booking, newStatus) {
    if (newStatus === "CANCELLED") return this.cancelBooking(event, booking);
    assertTransition(booking.status, newStatus);
    // Paying only works while the hold is still running (a booking with no
    // expiry is an old one and is allowed).
    const moved = newStatus === "PAID"
      ? this.db.prepare(
        `UPDATE bookings SET status = 'PAID', paid_at = ?
         WHERE reference = ? AND status = ? AND (expires_at IS NULL OR expires_at > ?)`
      ).run(this.clock.now().toISOString(), booking.reference, booking.status, this.clock.now().toISOString())
      : this.db.prepare(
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
       FROM bookings WHERE tier_id = ? AND status NOT IN ('CANCELLED', 'REFUNDED')`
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


  // ---- Build 8: holds that run out ----------------------------------------------------

  // Cancels every unpaid booking whose hold has run out and releases its seats
  // (and offers them to the waitlist). Each booking is its own transaction, and
  // only a PENDING booking can move, so running this twice changes nothing.
  // Returns how many bookings expired.
  async expireStaleBookings(now = this.clock.now()) {
    const due = this.db.prepare(
      "SELECT reference, tier_id, quantity FROM bookings WHERE status = 'PENDING' AND expires_at IS NOT NULL AND expires_at <= ? ORDER BY id"
    ).all(now.toISOString());
    let expired = 0;
    for (const row of due) {
      expired += this.#inTransaction(() => {
        const moved = this.db.prepare(
          "UPDATE bookings SET status = 'CANCELLED', cancel_reason = 'EXPIRED' WHERE reference = ? AND status = 'PENDING'"
        ).run(row.reference);
        if (moved.changes === 0) return 0; // paid or cancelled a moment ago
        this.#releaseSeats(row.tier_id, row.quantity, now);
        return 1;
      });
    }
    return expired;
  }

  // ---- Build 8: the waitlist ----------------------------------------------------------

  // Puts a person at the END of the line for a sold-out tier.
  async joinWaitlist({ tierId, userId }) {
    return this.#inTransaction(() => {
      const tier = this.db.prepare(
        `SELECT t.id, t.event_id, t.capacity, t.sold FROM ticket_tiers t
         JOIN events e ON e.id = t.event_id WHERE t.id = ? AND e.status = 'PUBLISHED'`
      ).get(tierId);
      if (!tier) throw new DomainError("TICKET_TIER_NOT_FOUND");
      if (tier.capacity - tier.sold > 0) throw new DomainError("NOT_SOLD_OUT");
      this.#ensureUser(userId);
      try {
        const added = this.db.prepare(
          "INSERT INTO waitlist_entries (event_id, tier_id, user_id, joined_at) VALUES (?, ?, ?, ?)"
        ).run(tier.event_id, tierId, userId, this.clock.now().toISOString());
        return this.#loadWaitlistEntry(Number(added.lastInsertRowid));
      } catch (error) {
        if (/UNIQUE constraint failed/.test(error.message)) throw new DomainError("ALREADY_ON_WAITLIST");
        throw error;
      }
    });
  }

  // A person's own entries, newest first, with their place in the line.
  async listWaitlistByUser(userId) {
    if (typeof userId !== "string") return [];
    const rows = this.db.prepare("SELECT id FROM waitlist_entries WHERE user_id = ? ORDER BY id DESC").all(userId);
    return rows.map((row) => this.#loadWaitlistEntry(row.id));
  }

  async getWaitlistEntry(entryId) {
    return this.#loadWaitlistEntry(entryId);
  }

  // Takes a person out of the line. If a seat was being held for them, it goes to the next person.
  async leaveWaitlist(entryId, userId) {
    return this.#inTransaction(() => {
      const entry = this.db.prepare("SELECT * FROM waitlist_entries WHERE id = ?").get(entryId);
      if (!entry) throw new DomainError("WAITLIST_ENTRY_NOT_FOUND");
      if (entry.user_id !== userId) throw new DomainError("FORBIDDEN");
      if (entry.status !== "WAITING" && entry.status !== "OFFERED") throw new DomainError("INVALID_STATE");
      this.db.prepare("UPDATE waitlist_entries SET status = 'LEFT' WHERE id = ?").run(entryId);
      if (entry.status === "OFFERED") this.#releaseSeats(entry.tier_id, 1, this.clock.now());
      return this.#loadWaitlistEntry(entryId);
    });
  }

  // Offers that were not answered in time: the held seat goes to the next person.
  // Returns how many offers expired.
  async expireStaleOffers(now = this.clock.now()) {
    const due = this.db.prepare(
      "SELECT id, tier_id FROM waitlist_entries WHERE status = 'OFFERED' AND offer_expires_at <= ? ORDER BY offer_expires_at, id"
    ).all(now.toISOString());
    let expired = 0;
    for (const row of due) {
      expired += this.#inTransaction(() => {
        const moved = this.db.prepare(
          "UPDATE waitlist_entries SET status = 'EXPIRED' WHERE id = ? AND status = 'OFFERED'"
        ).run(row.id);
        if (moved.changes === 0) return 0;
        this.#releaseSeats(row.tier_id, 1, now);
        return 1;
      });
    }
    return expired;
  }

  // The person says yes to their offer. The seat is ALREADY theirs (it was counted
  // as sold when it was offered), so this only turns the offer into an unpaid
  // booking with a fresh hold. Returns { event, booking }.
  async acceptWaitlistOffer({ entryId, userId, reference, holdSeconds }) {
    const now = this.clock.now();
    await this.expireStaleOffers(now); // an old offer must not be accepted
    const created = this.#inTransaction(() => {
      const entry = this.db.prepare("SELECT * FROM waitlist_entries WHERE id = ?").get(entryId);
      if (!entry) throw new DomainError("WAITLIST_ENTRY_NOT_FOUND");
      if (entry.user_id !== userId) throw new DomainError("FORBIDDEN");
      if (entry.status === "EXPIRED") throw new DomainError("OFFER_EXPIRED");
      if (entry.status !== "OFFERED") throw new DomainError("NO_OFFER");

      const moved = this.db.prepare(
        "UPDATE waitlist_entries SET status = 'ACCEPTED', booking_reference = ? WHERE id = ? AND status = 'OFFERED' AND offer_expires_at > ?"
      ).run(reference, entryId, now.toISOString());
      if (moved.changes === 0) throw new DomainError("OFFER_EXPIRED");

      const tier = this.db.prepare("SELECT price_kobo FROM ticket_tiers WHERE id = ?").get(entry.tier_id);
      const user = this.db.prepare("SELECT id FROM users WHERE id = ?").get(userId);
      this.db.prepare(
        `INSERT INTO bookings
           (reference, event_id, tier_id, owner_id, attendee_name, quantity, total_kobo, status, expires_at)
         VALUES (?, ?, ?, ?, ?, 1, ?, 'PENDING', ?)`
      ).run(reference, entry.event_id, entry.tier_id, user.id, user.id, tier.price_kobo,
        new Date(now.getTime() + holdSeconds * 1000).toISOString());
      return entry.event_id;
    });
    const event = await this.getEvent(created);
    return { event, booking: event.bookings.get(reference) };
  }

  // ---- Build 10: event pictures -------------------------------------------------------------

  // One picture per event: a new one replaces the old one.
  async setEventImage({ eventId, contentType, data }) {
    this.db.prepare(
      `INSERT INTO event_images (event_id, content_type, data, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (event_id) DO UPDATE SET content_type = excluded.content_type, data = excluded.data, updated_at = excluded.updated_at`
    ).run(eventId, contentType, data, this.clock.now().toISOString());
  }

  // -> { contentType, data (a Buffer), updatedAt }, or null when the event has no picture.
  async getEventImage(eventId) {
    if (typeof eventId !== "string") return null;
    const row = this.db.prepare("SELECT content_type, data, updated_at FROM event_images WHERE event_id = ?").get(eventId);
    return row ? { contentType: row.content_type, data: Buffer.from(row.data), updatedAt: row.updated_at } : null;
  }

  async removeEventImage(eventId) {
    this.db.prepare("DELETE FROM event_images WHERE event_id = ?").run(eventId);
  }

  // ---- Build 9: staff and check-in -----------------------------------------------------

  async assignStaff(eventId, staffUserId) {
    this.db.prepare("INSERT OR IGNORE INTO staff_assignments (event_id, user_id) VALUES (?, ?)").run(eventId, staffUserId);
    // If that person had asked to work this event, the question is answered: yes.
    this.db.prepare(
      "UPDATE staff_requests SET status = 'APPROVED', decided_at = ? WHERE event_id = ? AND user_id = ? AND status <> 'APPROVED'"
    ).run(this.clock.now().toISOString(), eventId, staffUserId);
  }

  // ---- Build 11: staff ask to work an event ----------------------------------------------------

  // A staff member asks to work a PUBLISHED event that has not started.
  // A declined person may ask again: the same row goes back to PENDING (no pile-up).
  async createStaffRequest({ eventId, userId }) {
    return this.#inTransaction(() => {
      const event = this.db.prepare("SELECT id, status, starts_at FROM events WHERE id = ?").get(eventId);
      if (!event || event.status !== "PUBLISHED") throw new DomainError("NOT_FOUND");
      const now = this.clock.now();
      if (new Date(event.starts_at) <= now) throw new DomainError("EVENT_STARTED");
      if (this.db.prepare("SELECT 1 FROM staff_assignments WHERE event_id = ? AND user_id = ?").get(eventId, userId)) {
        throw new DomainError("ALREADY_ASSIGNED");
      }
      const existing = this.db.prepare("SELECT id, status FROM staff_requests WHERE event_id = ? AND user_id = ?").get(eventId, userId);
      if (existing?.status === "PENDING") throw new DomainError("REQUEST_PENDING");
      if (existing) {
        this.db.prepare("UPDATE staff_requests SET status = 'PENDING', created_at = ?, decided_at = NULL WHERE id = ?").run(now.toISOString(), existing.id);
        return this.#loadStaffRequest(existing.id);
      }
      const added = this.db.prepare(
        "INSERT INTO staff_requests (event_id, user_id, created_at) VALUES (?, ?, ?)"
      ).run(eventId, userId, now.toISOString());
      return this.#loadStaffRequest(Number(added.lastInsertRowid));
    });
  }

  async listStaffRequestsByUser(userId) {
    if (typeof userId !== "string") return [];
    return this.db.prepare("SELECT id FROM staff_requests WHERE user_id = ? ORDER BY id DESC").all(userId)
      .map((row) => this.#loadStaffRequest(row.id));
  }

  // The requests an organizer still has to answer, oldest first.
  async listPendingStaffRequests(eventId) {
    return this.db.prepare("SELECT id FROM staff_requests WHERE event_id = ? AND status = 'PENDING' ORDER BY id").all(eventId)
      .map((row) => this.#loadStaffRequest(row.id));
  }

  // Answer one request. Only a PENDING request can be answered, and only once.
  // decision: "APPROVED" (the person may now scan for the event) or "DECLINED".
  async decideStaffRequest({ eventId, requestId, decision }) {
    if (decision !== "APPROVED" && decision !== "DECLINED") throw new DomainError("VALIDATION");
    return this.#inTransaction(() => {
      const row = this.db.prepare("SELECT * FROM staff_requests WHERE id = ? AND event_id = ?").get(requestId, eventId);
      if (!row) throw new DomainError("REQUEST_NOT_FOUND");
      const moved = this.db.prepare(
        "UPDATE staff_requests SET status = ?, decided_at = ? WHERE id = ? AND status = 'PENDING'"
      ).run(decision, this.clock.now().toISOString(), requestId);
      if (moved.changes === 0) throw new DomainError("INVALID_STATE"); // answered already
      if (decision === "APPROVED") {
        this.db.prepare("INSERT OR IGNORE INTO staff_assignments (event_id, user_id) VALUES (?, ?)").run(eventId, row.user_id);
      }
      return this.#loadStaffRequest(requestId);
    });
  }

  // The staff member takes back a request nobody has answered yet.
  async withdrawStaffRequest({ requestId, userId }) {
    return this.#inTransaction(() => {
      const row = this.db.prepare("SELECT * FROM staff_requests WHERE id = ? AND user_id = ?").get(requestId, userId);
      if (!row) throw new DomainError("REQUEST_NOT_FOUND"); // someone else's request looks the same as none
      if (row.status !== "PENDING") throw new DomainError("INVALID_STATE");
      this.db.prepare("DELETE FROM staff_requests WHERE id = ?").run(requestId);
    });
  }

  async listStaffForEvent(eventId) {
    return this.db.prepare(
      `SELECT u.id, u.email FROM staff_assignments a JOIN users u ON u.id = a.user_id
       WHERE a.event_id = ? ORDER BY u.email`
    ).all(eventId).map((row) => ({ id: row.id, email: row.email }));
  }

  async isStaffAssigned(eventId, userId) {
    return Boolean(this.db.prepare("SELECT 1 FROM staff_assignments WHERE event_id = ? AND user_id = ?").get(eventId, userId));
  }

  // The events a staff member may scan for.
  async listEventsForStaff(userId) {
    const rows = this.db.prepare(
      `SELECT e.* FROM staff_assignments a JOIN events e ON e.id = a.event_id
       WHERE a.user_id = ? ORDER BY e.starts_at`
    ).all(userId);
    return rows.map((row) => this.#loadEvent(row));
  }

  // The ONE statement that decides who gets in: it only works while the booking
  // is PAID. Two staff scanning at the same moment both run it, the database
  // handles them one after the other, and only the first changes a row.
  // Returns true for the person who was admitted.
  async checkInBooking(reference, now = this.clock.now()) {
    const moved = this.db.prepare(
      "UPDATE bookings SET status = 'CHECKED_IN', checked_in_at = ? WHERE reference = ? AND status = 'PAID'"
    ).run(now.toISOString(), reference);
    return moved.changes === 1;
  }

  // The organizer's view of an event's bookings (with the buyer's email).
  async listBookingsForEvent(eventId) {
    return this.db.prepare(
      `SELECT b.reference, b.tier_id, b.quantity, b.total_kobo, b.status, b.refund_kobo, b.created_at, b.checked_in_at,
              u.email AS buyer_email, t.name AS tier_name
       FROM bookings b
       LEFT JOIN users u ON u.id = b.owner_id
       LEFT JOIN ticket_tiers t ON t.id = b.tier_id
       WHERE b.event_id = ? ORDER BY b.id DESC`
    ).all(eventId).map((row) => ({
      reference: row.reference,
      tierId: row.tier_id,
      tierName: row.tier_name,
      buyerEmail: row.buyer_email,
      quantity: row.quantity,
      totalKobo: row.total_kobo,
      refundKobo: row.refund_kobo,
      status: row.status,
      createdAt: row.created_at,
      checkedInAt: row.checked_in_at,
    }));
  }

  async countWaitlist(eventId) {
    return Number(this.db.prepare(
      "SELECT COUNT(*) AS n FROM waitlist_entries WHERE event_id = ? AND status IN ('WAITING', 'OFFERED')"
    ).get(eventId).n);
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

  // Gives seats back AND hands them straight to the first people waiting.
  // Always called inside a transaction.
  #releaseSeats(tierId, quantity, now) {
    this.db.prepare("UPDATE ticket_tiers SET sold = sold - ? WHERE id = ?").run(quantity, tierId);
    this.#offerFreeSeats(tierId, now);
  }

  // While a seat is free and somebody is waiting: offer it to the person who
  // has waited LONGEST. The offer HOLDS the seat by counting it as sold, so a
  // buyer who arrives a moment later finds the tier still sold out.
  #offerFreeSeats(tierId, now) {
    const expires = new Date(now.getTime() + this.offerSeconds * 1000).toISOString();
    for (;;) {
      const tier = this.db.prepare("SELECT capacity, sold FROM ticket_tiers WHERE id = ?").get(tierId);
      if (!tier || tier.capacity - tier.sold <= 0) return;
      const next = this.db.prepare(
        "SELECT id FROM waitlist_entries WHERE tier_id = ? AND status = 'WAITING' ORDER BY id LIMIT 1"
      ).get(tierId);
      if (!next) return;
      this.db.prepare(
        "UPDATE waitlist_entries SET status = 'OFFERED', offered_at = ?, offer_expires_at = ? WHERE id = ?"
      ).run(now.toISOString(), expires, next.id);
      this.db.prepare("UPDATE ticket_tiers SET sold = sold + 1 WHERE id = ?").run(tierId);
    }
  }

  #loadStaffRequest(requestId) {
    const row = this.db.prepare(
      `SELECT r.*, e.title AS event_title, e.city, e.venue, e.starts_at, u.email
       FROM staff_requests r JOIN events e ON e.id = r.event_id JOIN users u ON u.id = r.user_id
       WHERE r.id = ?`
    ).get(requestId);
    if (!row) return null;
    return {
      id: row.id, eventId: row.event_id, eventTitle: row.event_title, city: row.city, venue: row.venue,
      startsAt: row.starts_at, userId: row.user_id, email: row.email, status: row.status,
      createdAt: row.created_at, decidedAt: row.decided_at,
    };
  }

  #loadWaitlistEntry(entryId) {
    const row = this.db.prepare(
      `SELECT w.*, e.title AS event_title, e.city, e.venue, e.starts_at, t.name AS tier_name, t.price_kobo
       FROM waitlist_entries w
       JOIN events e ON e.id = w.event_id
       JOIN ticket_tiers t ON t.id = w.tier_id
       WHERE w.id = ?`
    ).get(entryId);
    if (!row) return null;
    const position = row.status === "WAITING"
      ? Number(this.db.prepare(
        "SELECT COUNT(*) AS n FROM waitlist_entries WHERE tier_id = ? AND status = 'WAITING' AND id <= ?"
      ).get(row.tier_id, row.id).n)
      : null;
    return {
      id: row.id,
      userId: row.user_id,
      eventId: row.event_id,
      eventTitle: row.event_title,
      city: row.city,
      venue: row.venue,
      startsAt: row.starts_at,
      tierId: row.tier_id,
      tierName: row.tier_name,
      priceKobo: row.price_kobo,
      status: row.status,
      position,
      joinedAt: row.joined_at,
      offerExpiresAt: row.offer_expires_at,
      bookingReference: row.booking_reference,
    };
  }

  #loadEvent(row) {
    const event = new Event(row.id, row.title, {
      city: row.city, venue: row.venue, startsAt: row.starts_at, organizerId: row.organizer_id,
    });
    event.status = row.status;
    // Only WHETHER there is a picture (and when it changed): the bytes stay in the database until asked for.
    event.imageVersion = this.db.prepare("SELECT updated_at FROM event_images WHERE event_id = ?").get(row.id)?.updated_at ?? null;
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
    const goneAlready = row.status === "CANCELLED" || row.status === "REFUNDED";
    if ((wanted === "CANCELLED" || wanted === "REFUNDED") && goneAlready) throw new DomainError("ALREADY_CANCELLED");
    throw new DomainError("INVALID_TRANSITION", { from: row.status, to: wanted });
  }
}

function createSqliteRepository(db, options) {
  return new SqliteRepository(db, options);
}

module.exports = { SqliteRepository, createSqliteRepository };
