-- Email list (the page builder's "Email sign-up" section, lib/newsletter.ts). publiSH only collects and
-- confirms addresses; the owner downloads the list (since 0087–0097 the site can also send to it itself: lib/campaign-run.ts).
--
-- Double opt-in: a row is on the list only once confirmed_at is set, by the link emailed to the
-- address. Tokens are stored as SHA-256 hashes. confirm_hash is cleared on confirming; leave_hash is
-- the "leave the list" link from the last confirmation email, which deletes the row outright (since 0087 it also
-- keeps a keyed fingerprint of the address, never the address, in email_suppressed: lib/email-suppression.ts).
-- Unconfirmed rows are deleted by the daily cleanup after NEWSLETTER_CONFIRM_TTL_DAYS (lib/retention.ts).
CREATE TABLE IF NOT EXISTS newsletter_subscribers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  confirm_hash TEXT,
  confirm_sent_at TEXT,
  confirmed_at TEXT,
  leave_hash TEXT,
  page TEXT
);
CREATE INDEX IF NOT EXISTS idx_newsletter_confirm ON newsletter_subscribers(confirm_hash);
CREATE INDEX IF NOT EXISTS idx_newsletter_leave ON newsletter_subscribers(leave_hash);

-- Whether the privacy policy describes the email list, and since when (lib/newsletter.ts
-- newsletterPolicy). It is on while a published page shows the sign-up or anyone is on the list;
-- changed_at dates the policy when it turns on or off.
CREATE TABLE IF NOT EXISTS newsletter_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  is_on INTEGER NOT NULL,
  changed_at TEXT NOT NULL
);
