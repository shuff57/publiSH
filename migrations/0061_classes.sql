-- Classes and courses people book (lib/classes.ts, decided 2026-12-08). Built into publiSH, each site's
-- own data; switched on per site (lib/sites.ts classes). Times are UTC, 'YYYY-MM-DD HH:MM:SS', and are
-- entered and shown in the site's time zone.
--
-- A class has dates; people book seats on one date. A course is booked once for all its dates; its
-- seats are per course. online_url (a meeting or stream link) is shown only to people who booked.
CREATE TABLE IF NOT EXISTS classes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('class', 'course')),
  summary TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  image TEXT NOT NULL DEFAULT '',
  price_cents INTEGER NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
  pay TEXT NOT NULL DEFAULT 'there' CHECK (pay IN ('online', 'there')),
  seats INTEGER NOT NULL CHECK (seats > 0),
  place TEXT NOT NULL DEFAULT '',
  cancel_hours INTEGER NOT NULL DEFAULT 24 CHECK (cancel_hours >= 0),
  visible INTEGER NOT NULL DEFAULT 1,
  archived_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS class_dates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  online_url TEXT,
  cancelled_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_class_dates_class ON class_dates(class_id, starts_at);

-- date_id is the date booked for a class, NULL for a course (all its dates). A pending_payment row
-- holds its seats for a short while (lib/classes.ts HOLD_MINUTES). token_hash: the private booking
-- link (view, calendar file, cancel). scrubbed_at: personal details removed by the daily cleanup.
CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  class_id INTEGER NOT NULL REFERENCES classes(id),
  date_id INTEGER REFERENCES class_dates(id),
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  seats INTEGER NOT NULL CHECK (seats > 0),
  status TEXT NOT NULL CHECK (status IN ('pending_payment', 'booked', 'cancelled')),
  pay TEXT NOT NULL CHECK (pay IN ('online', 'there')),
  amount_cents INTEGER NOT NULL DEFAULT 0,
  tax_cents INTEGER NOT NULL DEFAULT 0,
  payment_intent_id TEXT,
  refunded_cents INTEGER NOT NULL DEFAULT 0,
  refund_failed INTEGER NOT NULL DEFAULT 0,
  token_hash TEXT NOT NULL UNIQUE,
  source TEXT NOT NULL DEFAULT 'web' CHECK (source IN ('web', 'owner')),
  note TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  cancelled_at TEXT,
  scrubbed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_bookings_date ON bookings(date_id, status);
CREATE INDEX IF NOT EXISTS idx_bookings_class ON bookings(class_id, status);
CREATE INDEX IF NOT EXISTS idx_bookings_email ON bookings(lower(trim(email)));
CREATE INDEX IF NOT EXISTS idx_bookings_pi ON bookings(payment_intent_id);

-- The day-before reminder, once per booking and date.
CREATE TABLE IF NOT EXISTS booking_reminders (
  booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  date_id INTEGER NOT NULL REFERENCES class_dates(id) ON DELETE CASCADE,
  sent_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (booking_id, date_id)
);

-- Waiting list for a full date (a class) or a full course (date_id NULL). The first in line is told
-- when seats free up; deleted once the date has passed.
CREATE TABLE IF NOT EXISTS class_waitlist (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  date_id INTEGER REFERENCES class_dates(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL,
  seats INTEGER NOT NULL DEFAULT 1,
  leave_hash TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  notified_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_waitlist_once ON class_waitlist(class_id, COALESCE(date_id, 0), email);

-- Whether the privacy policy describes bookings, and since when (lib/classes-policy.ts).
CREATE TABLE IF NOT EXISTS classes_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  is_on INTEGER NOT NULL,
  changed_at TEXT NOT NULL
);
