-- Customer tools 1 (lib/service-emails.ts): two service messages the client switches on and words in their own name.
-- They go on the site's normal order-email path (lib/email/transport.ts, the EMAIL binding), never the newsletter's, and
-- carry no offers. One row per kind; written when the client first saves, so a missing row means "off, starter draft".
--   'review_request': the Guest Book email, N days (3 to 30, 7 by default) after an order is marked delivered (a pickup
--                     order is marked delivered when it is collected). Once per order (orders.review_requested_at).
--   'form_autoreply': the "we have your message" note to the address typed into the contact form. Plain text from the
--                     client only, nothing the visitor typed.
-- `heading` is the review email's only; NULL subject/heading/body mean the starter draft in the site's name.
CREATE TABLE IF NOT EXISTS service_emails (
  kind TEXT PRIMARY KEY CHECK (kind IN ('review_request', 'form_autoreply')),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  -- When it was last switched on: nothing due before then is sent (switching on never asks about old orders).
  enabled_at TEXT,
  days INTEGER NOT NULL DEFAULT 7 CHECK (days BETWEEN 3 AND 30),
  subject TEXT,
  heading TEXT,
  body TEXT,
  updated_at TEXT
);

-- Until now every shop site sent the review email 7 days after delivery with no switch. A site that has any paid order
-- keeps sending it exactly as before (on, 7 days, since always); a new site starts with it off.
INSERT OR IGNORE INTO service_emails (kind, enabled, enabled_at, days, updated_at)
  SELECT 'review_request', 1, '2000-01-01 00:00:00', 7, datetime('now')
   WHERE EXISTS (SELECT 1 FROM orders WHERE status NOT IN ('pending_payment', 'cancelled', 'refunded'));

-- "Don't ask me again" from a review email: a keyed fingerprint of the address (lib/review-optout.ts), never the address.
-- Honoured on every later order. Not purged: it is what keeps the promise. Its own key, apart from email_suppressed, so
-- stopping review emails never touches the email list, and leaving the list never stops these.
CREATE TABLE IF NOT EXISTS review_optout (
  email_hash TEXT PRIMARY KEY,
  at TEXT NOT NULL
);

-- The auto-reply's limit (lib/form-autoreply.ts): one note per mailbox a day (robin+1@ and robin@ are one), and a cap
-- per hour and per day for the whole site, so the form can never be used to mail a stranger over and over. A keyed
-- fingerprint and a time, deleted by the daily purge once older than 48 hours (so kept up to about 3 days).
CREATE TABLE IF NOT EXISTS form_autoreplies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email_hash TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_form_autoreplies_hash ON form_autoreplies(email_hash, at);
CREATE INDEX IF NOT EXISTS idx_form_autoreplies_at ON form_autoreplies(at);

-- "Don't send me these" from an auto-reply (lib/form-autoreply.ts): a keyed fingerprint of the mailbox (its own key),
-- never the address. Not purged: it is what keeps the promise. Someone whose address a stranger keeps typing into the
-- form can stop the notes for good.
CREATE TABLE IF NOT EXISTS autoreply_optout (
  email_hash TEXT PRIMARY KEY,
  at TEXT NOT NULL
);
