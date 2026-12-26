-- Customer tools 3: the abandoned-cart reminder (lib/cart-reminders.ts). Off until the client switches it on.

-- 1. service_emails gains the kind 'cart_reminder' (its switch). SQLite can't change a CHECK, so the table is rebuilt:
--    every column copied BY NAME (live sites already have rows: 4U3D's review_request is on), then swapped in.
CREATE TABLE service_emails_new (
  kind TEXT PRIMARY KEY CHECK (kind IN ('review_request', 'form_autoreply', 'cart_reminder')),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  enabled_at TEXT,
  days INTEGER NOT NULL DEFAULT 7 CHECK (days BETWEEN 3 AND 30),
  subject TEXT,
  heading TEXT,
  body TEXT,
  updated_at TEXT
);
INSERT INTO service_emails_new (kind, enabled, enabled_at, days, subject, heading, body, updated_at)
  SELECT kind, enabled, enabled_at, days, subject, heading, body, updated_at FROM service_emails;
DROP TABLE service_emails;
ALTER TABLE service_emails_new RENAME TO service_emails;

-- 2. A ticked "Email me a reminder if I don't finish", kept FROM THE TICK: the address typed at checkout, and either the
--    cart's pieces and options (kind 'cart': product ids, quantities, finish and size; never personalised wording or a
--    private listing) or the class, date and seats (kind 'class', made with the pending booking). Deleted when the
--    reminder is claimed to send, when the same address pays, when the box is unticked, by account or guest deletion,
--    and by the daily purge 48 hours after it was saved. A cancelled or abandoned payment keeps it: that is what it is for.
--    handle_hash: the hash of a random handle the browser holds, so re-ticking or changing the email updates one row and
--    unticking deletes it (cart only; NULL for a class).
CREATE TABLE IF NOT EXISTS checkout_reminders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('cart', 'class')),
  handle_hash TEXT UNIQUE,
  email TEXT NOT NULL,
  lines TEXT,
  booking_id INTEGER,
  class_id INTEGER,
  date_id INTEGER,
  seats INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  due_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_checkout_reminders_due ON checkout_reminders(due_at);
CREATE INDEX IF NOT EXISTS idx_checkout_reminders_email ON checkout_reminders(email);
CREATE UNIQUE INDEX IF NOT EXISTS idx_checkout_reminders_booking ON checkout_reminders(booking_id) WHERE booking_id IS NOT NULL;

-- 3. "Don't send me these": a keyed fingerprint of the mailbox (lib/norm-email.ts mailboxKey), its own key, never the
--    address. Not purged: it is what keeps the promise.
CREATE TABLE IF NOT EXISTS cart_reminder_optout (
  email_hash TEXT PRIMARY KEY,
  at TEXT NOT NULL
);

-- 4. Each reminder sent: a keyed fingerprint of the mailbox and a time, so one mailbox gets at most one a week and the
--    whole site stays under an hourly and a daily cap (one atomic claim). Purged after 8 days.
CREATE TABLE IF NOT EXISTS cart_reminder_sends (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email_hash TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cart_reminder_sends_hash ON cart_reminder_sends(email_hash, at);
CREATE INDEX IF NOT EXISTS idx_cart_reminder_sends_at ON cart_reminder_sends(at);
