-- Customer tools 7: class passes (lib/class-passes.ts). A client running classes sells a pass: a pack of N classes, or a
-- fixed term of unlimited classes (for example 30 days). Buyers book seats with it instead of paying each time. Built in
-- two PRs; every table, column and index the second (booking with a pass) needs is here now, so this migration never has
-- to change once the first ships.
--
-- The law (sources in lib/class-passes.ts): a pack's classes never expire (CA Civil Code 1749.5, read the safe way); a
-- term pass runs at most 365 days from purchase and never renews itself (so CA's Automatic Renewal Law doesn't apply);
-- an unused pass can be cancelled for a full refund within 5 business days (the Health Studio Services cooling-off rule,
-- Civil Code 1812.85).
--
-- class_pass_settings: the client's switch and the site's daily sales cap (stolen cards).
CREATE TABLE IF NOT EXISTS class_pass_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  daily_cap_cents INTEGER NOT NULL DEFAULT 200000 CHECK (daily_cap_cents BETWEEN 0 AND 2000000),
  updated_at TEXT
);
INSERT OR IGNORE INTO class_pass_settings (id) VALUES (1);

-- class_pass_types: what the client sells.
--   kind 'pack': `credits` classes (one seat on one class date each), never expiring.
--   kind 'term': unlimited classes (one seat per class date) for `term_days` days from purchase.
--   scope 'all': every single-date class, including ones added later; 'chosen': the classes in class_pass_type_classes.
CREATE TABLE IF NOT EXISTS class_pass_types (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('pack', 'term')),
  credits INTEGER,
  term_days INTEGER,
  price_cents INTEGER NOT NULL CHECK (price_cents BETWEEN 100 AND 200000),
  scope TEXT NOT NULL DEFAULT 'all' CHECK (scope IN ('all', 'chosen')),
  visible INTEGER NOT NULL DEFAULT 1 CHECK (visible IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT,
  archived_at TEXT,
  CHECK ((kind = 'pack' AND credits BETWEEN 1 AND 100 AND term_days IS NULL) OR (kind = 'term' AND term_days BETWEEN 1 AND 365 AND credits IS NULL))
);
CREATE TABLE IF NOT EXISTS class_pass_type_classes (
  type_id INTEGER NOT NULL REFERENCES class_pass_types(id),
  class_id INTEGER NOT NULL REFERENCES classes(id),
  PRIMARY KEY (type_id, class_id)
);

-- class_passes: each one sold. What it was sold as (kind, credits, term, scope, price) is copied from its type, so a later
-- change to the type never changes a pass already bought; for scope 'chosen' the classes are copied to class_pass_classes.
-- Only a hash of the code is kept (SHA-256 of a site-labelled, normalised code, as for gift cards) plus its last 4; the
-- code is emailed once and never shown again (a lost one is replaced by a new code, free). The holder's page is reached by
-- a link token that is an HMAC of the pass id and link_version (a key from AUTH_SECRET; nothing of it is stored); a
-- reissue bumps link_version, so every older link stops working.
--   status: pending_payment (paying), active, refunding (its refund is being sent: nothing more can be booked),
--           refunded, cancelled (never paid), closed (a dispute lost, or closed by the client).
--   cancel_by: the last site-local date (YYYY-MM-DD) the holder can cancel an unused pass for a full refund (5 business
--           days from purchase).
--   refund_attempt / refund_cents: the refund being sent. Stripe's idempotency key is class-pass-refund-<id>-<attempt>,
--           so a retry reuses it and never refunds twice. refunded_cents: what Stripe has refunded in all.
CREATE TABLE IF NOT EXISTS class_passes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type_id INTEGER REFERENCES class_pass_types(id),
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('pack', 'term')),
  credits INTEGER,
  term_days INTEGER,
  scope TEXT NOT NULL CHECK (scope IN ('all', 'chosen')),
  price_cents INTEGER NOT NULL,
  tax_cents INTEGER NOT NULL DEFAULT 0,
  tax_calculation_id TEXT,
  tax_transaction_id TEXT,
  holder_name TEXT NOT NULL,
  holder_email TEXT NOT NULL,
  mailbox_key TEXT,
  status TEXT NOT NULL DEFAULT 'pending_payment' CHECK (status IN ('pending_payment', 'active', 'refunding', 'refunded', 'cancelled', 'closed')),
  code_hash TEXT UNIQUE,
  last4 TEXT,
  link_version INTEGER NOT NULL DEFAULT 0,
  payment_intent_id TEXT,
  stripe_account TEXT,
  refunded_cents INTEGER NOT NULL DEFAULT 0,
  refund_attempt INTEGER NOT NULL DEFAULT 0,
  refund_cents INTEGER,
  refund_reason TEXT,
  refund_failed INTEGER NOT NULL DEFAULT 0 CHECK (refund_failed IN (0, 1)),
  -- On a refunded pass, the refund Stripe reported failed after it was counted ("re_... for $12.50"): shown in the admin.
  refund_failed_ref TEXT,
  -- Why a refund was recorded without Stripe's list (the site's key may not read refunds): shown in the admin until fixed.
  refund_note TEXT,
  -- When Stripe last refused the refund (an answer, not silence): Try again sends it under a new attempt.
  refund_failed_at TEXT,
  -- When the refund was last sent to Stripe (set as it starts): one with no answer for REFUND_SILENT_MINUTES is sent again
  -- under the same key (Stripe replays what it did, or does it once), so a refund is never stuck and never doubled.
  refund_sent_at TEXT,
  -- The tax reversed so far for refunds (lib/class-passes.ts syncPassTax): what's left to reverse is refunded_cents
  -- (as tax-including cents) past it, whichever path recorded the refund.
  tax_reversed_cents INTEGER NOT NULL DEFAULT 0,
  -- A reversal sent to Stripe Tax up to this refunded total, not yet confirmed: sent again exactly (the same key and
  -- reference) before any later total, so an answer lost on the way can't make it reverse more than was refunded.
  tax_reverse_to INTEGER,
  -- The daily job last tried to bring its tax records up to date: it takes the least recently tried first.
  tax_checked_at TEXT,
  -- Who is bringing its tax records up to date now, until when ("<SQL time>#<random>"): one at a time, and a crash only
  -- holds it until then. tax_reversed_cents moves up only after Stripe has reversed that much.
  tax_sync_until TEXT,
  -- An unpaid purchase last asked about at Stripe (settleUnpaidPasses): the cleanup moves on through the list.
  checked_at TEXT,
  -- Money came in for a purchase already cancelled: kept and shown in the admin (refund it in Stripe), never deleted.
  paid_late_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  paid_at TEXT,
  ends_at TEXT,
  cancel_by TEXT,
  sending_at TEXT,
  delivered_at TEXT,
  refunded_at TEXT,
  closed_at TEXT,
  scrubbed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_class_passes_status ON class_passes(status, created_at);
CREATE INDEX IF NOT EXISTS idx_class_passes_email ON class_passes(holder_email);
CREATE INDEX IF NOT EXISTS idx_class_passes_mailbox ON class_passes(mailbox_key, created_at) WHERE mailbox_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_class_passes_pi ON class_passes(payment_intent_id) WHERE payment_intent_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS class_pass_classes (
  pass_id INTEGER NOT NULL REFERENCES class_passes(id),
  class_id INTEGER NOT NULL,
  PRIMARY KEY (pass_id, class_id)
);

-- class_pass_moves: the ledger. A pack's classes left = the sum of its moves' credits (a term pass's moves carry 0: they
-- only record each booking).
--   issue (+credits, once paid), hold (-seats, a booking made with it), release (+seats, that booking cancelled in time
--   or by the client), charge (0, the hold kept: the class happened, or a late cancel or no-show), refund (+seats, a
--   charged booking given back by the client), adjust (+/-, by the client, with a reason), close (-what was left, when the
--   pass is refunded or closed).
CREATE TABLE IF NOT EXISTS class_pass_moves (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pass_id INTEGER NOT NULL REFERENCES class_passes(id),
  kind TEXT NOT NULL CHECK (kind IN ('issue', 'hold', 'release', 'charge', 'refund', 'adjust', 'close')),
  credits INTEGER NOT NULL DEFAULT 0,
  booking_id INTEGER,
  reason TEXT,
  -- Who made a client move (adjust, close, refund): the admin's email.
  actor TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_class_pass_moves_pass ON class_pass_moves(pass_id);
CREATE INDEX IF NOT EXISTS idx_class_pass_moves_booking ON class_pass_moves(booking_id) WHERE booking_id IS NOT NULL;
-- A pass is issued once; a booking holds a pass once, settles it once (a charge or a release, never both) and is given
-- back once after a charge. The code checks these too; the indexes keep them true whatever happens.
CREATE UNIQUE INDEX IF NOT EXISTS idx_class_pass_moves_issue ON class_pass_moves(pass_id) WHERE kind = 'issue';
CREATE UNIQUE INDEX IF NOT EXISTS idx_class_pass_moves_booking_hold ON class_pass_moves(booking_id) WHERE booking_id IS NOT NULL AND kind = 'hold';
CREATE UNIQUE INDEX IF NOT EXISTS idx_class_pass_moves_booking_settle ON class_pass_moves(booking_id) WHERE booking_id IS NOT NULL AND kind IN ('charge', 'release');
CREATE UNIQUE INDEX IF NOT EXISTS idx_class_pass_moves_booking_refund ON class_pass_moves(booking_id) WHERE booking_id IS NOT NULL AND kind = 'refund';
-- A pass is closed once (refunded, or a dispute lost).
CREATE UNIQUE INDEX IF NOT EXISTS idx_class_pass_moves_close ON class_pass_moves(pass_id) WHERE kind = 'close';

-- class_pass_disputes: bank disputes (and inquiries) on a pass's payment, one row per Stripe dispute id. A pass is frozen
-- (nothing booked with it) while any of its payment's rows is open; a closed row never opens again.
CREATE TABLE IF NOT EXISTS class_pass_disputes (
  dispute_id TEXT PRIMARY KEY,
  payment_intent_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open', 'won', 'lost', 'closed')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  closed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_class_pass_disputes_pi ON class_pass_disputes(payment_intent_id, status);

-- /classes/passes is now the passes page: a class already saved with that address moves to its own, and its old address
-- sends visitors there whenever the site doesn't sell passes (a live page always wins over a redirect, lib/redirects.ts).
INSERT OR IGNORE INTO page_redirects (from_path, to_path, source) SELECT '/classes/passes', '/classes/passes-class-' || id, 'move' FROM classes WHERE slug = 'passes';
UPDATE classes SET slug = 'passes-class-' || id WHERE slug = 'passes';

-- A booking made with a pass (lib/class-passes.ts, part 2): its pass. Such a booking has amount_cents 0.
ALTER TABLE bookings ADD COLUMN pass_id INTEGER;
CREATE INDEX IF NOT EXISTS idx_bookings_pass ON bookings(pass_id) WHERE pass_id IS NOT NULL;
