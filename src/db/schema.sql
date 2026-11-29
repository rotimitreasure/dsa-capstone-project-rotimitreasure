--- The database tables. Safe to run many times (IF NOT EXISTS), so the server
-- can run it every time it starts. Money is a whole number of kobo.

-- A user. email, password_hash and role are empty ONLY for old rows made
-- before Build 7 (when a user was just an id from a header): they cannot log in.
-- We never store a password, only a salted hash of it.
CREATE TABLE IF NOT EXISTS users (
  id             TEXT PRIMARY KEY,
  email          TEXT,
  password_hash  TEXT,
  role           TEXT CHECK (role IN ('attendee', 'organizer', 'staff')),
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users (email);

CREATE TABLE IF NOT EXISTS events (
  id            TEXT PRIMARY KEY,
  title         TEXT NOT NULL CHECK (length(trim(title)) > 0),
  city          TEXT NOT NULL CHECK (length(trim(city)) > 0),
  venue         TEXT NOT NULL DEFAULT '',
  starts_at     TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PUBLISHED')),
  organizer_id  TEXT REFERENCES users (id),
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS ticket_tiers (
  id          TEXT PRIMARY KEY,
  event_id    TEXT NOT NULL REFERENCES events (id) ON DELETE CASCADE,
  name        TEXT NOT NULL CHECK (length(trim(name)) > 0),
  price_kobo  INTEGER NOT NULL CHECK (price_kobo >= 0),
  capacity    INTEGER NOT NULL CHECK (capacity >= 1),
  sold        INTEGER NOT NULL DEFAULT 0,
  -- The last line of defence: whatever the JavaScript does, the database
  -- itself refuses to hold more sold seats than capacity.
  CHECK (sold >= 0 AND sold <= capacity)
);

CREATE TABLE IF NOT EXISTS bookings (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  reference      TEXT NOT NULL UNIQUE,
  event_id       TEXT NOT NULL REFERENCES events (id) ON DELETE CASCADE,
  tier_id        TEXT NOT NULL REFERENCES ticket_tiers (id) ON DELETE CASCADE,
  owner_id       TEXT REFERENCES users (id),
  attendee_name  TEXT NOT NULL,
  quantity       INTEGER NOT NULL CHECK (quantity >= 1 AND quantity <= 10),
  total_kobo     INTEGER NOT NULL CHECK (total_kobo >= 0),
  status         TEXT NOT NULL CHECK (status IN ('PENDING', 'PAID', 'CANCELLED', 'REFUNDED', 'CHECKED_IN')),
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  -- Build 8: an unpaid booking only holds its seats until expires_at.
  expires_at     TEXT,
  -- Why it was cancelled: 'USER' (they cancelled) or 'EXPIRED' (the hold ran out).
  cancel_reason  TEXT CHECK (cancel_reason IN ('USER', 'EXPIRED')),
  -- Build 8: money handed back, in whole kobo.
  refund_kobo    INTEGER NOT NULL DEFAULT 0 CHECK (refund_kobo >= 0),
  paid_at        TEXT,
  -- Build 9: when staff scanned the ticket at the door.
  checked_in_at  TEXT
);

CREATE INDEX IF NOT EXISTS idx_tiers_event ON ticket_tiers (event_id);
CREATE INDEX IF NOT EXISTS idx_bookings_event ON bookings (event_id);
CREATE INDEX IF NOT EXISTS idx_bookings_tier ON bookings (tier_id);

-- Build 8: the waitlist. One line per person per tier, first come first served
-- (the id only ever goes up, so ORDER BY id is the order they joined).
--   WAITING  in the line
--   OFFERED  a seat is held for them until offer_expires_at
--   ACCEPTED they took it (a booking was made)
--   EXPIRED  they did not answer in time
--   LEFT     they left the line
CREATE TABLE IF NOT EXISTS waitlist_entries (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id           TEXT NOT NULL REFERENCES events (id) ON DELETE CASCADE,
  tier_id            TEXT NOT NULL REFERENCES ticket_tiers (id) ON DELETE CASCADE,
  user_id            TEXT NOT NULL REFERENCES users (id),
  status             TEXT NOT NULL DEFAULT 'WAITING' CHECK (status IN ('WAITING', 'OFFERED', 'ACCEPTED', 'EXPIRED', 'LEFT')),
  joined_at          TEXT NOT NULL,
  offered_at         TEXT,
  offer_expires_at   TEXT,
  booking_reference  TEXT
);
-- A person can be in the line for a tier only once at a time (the database enforces it).
CREATE UNIQUE INDEX IF NOT EXISTS idx_waitlist_active ON waitlist_entries (tier_id, user_id) WHERE status IN ('WAITING', 'OFFERED');
CREATE INDEX IF NOT EXISTS idx_waitlist_tier ON waitlist_entries (tier_id, status, id);
CREATE INDEX IF NOT EXISTS idx_waitlist_user ON waitlist_entries (user_id);

-- Build 9: which staff members may scan tickets for which event.
CREATE TABLE IF NOT EXISTS staff_assignments (
  event_id  TEXT NOT NULL REFERENCES events (id) ON DELETE CASCADE,
  user_id   TEXT NOT NULL REFERENCES users (id),
  PRIMARY KEY (event_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_bookings_owner ON bookings (owner_id);
CREATE INDEX IF NOT EXISTS idx_bookings_pending ON bookings (status, expires_at);

-- Build 10: the picture an organizer chose for an event. One row per event, kept apart
-- from the events table so loading an event never drags a whole image along with it.
CREATE TABLE IF NOT EXISTS event_images (
  event_id      TEXT PRIMARY KEY REFERENCES events (id) ON DELETE CASCADE,
  content_type  TEXT NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  data          BLOB NOT NULL,
  updated_at    TEXT NOT NULL
);

-- Build 11: staff ask to work an event, and the event's organizer approves or declines.
-- One row per person per event: a declined person who asks again turns the SAME row back
-- into PENDING, so repeated asking can never pile up. APPROVED also adds a staff_assignments row.
CREATE TABLE IF NOT EXISTS staff_requests (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id    TEXT NOT NULL REFERENCES events (id) ON DELETE CASCADE,
  user_id     TEXT NOT NULL REFERENCES users (id),
  status      TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'DECLINED')),
  created_at  TEXT NOT NULL,
  decided_at  TEXT,
  UNIQUE (event_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_staff_requests_event ON staff_requests (event_id, status);
