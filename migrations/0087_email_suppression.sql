-- Email campaigns, step 1 (lib/email-suppression.ts): who must never be emailed again, and the per-send leave links.
--
-- email_suppressed: one row per address that left the list, was removed by hand, bounced or complained. Never the
-- address itself: email_hash is a keyed one-way fingerprint of the normalised address (HMAC with a key derived per
-- site from the Worker's AUTH_SECRET; see lib/email-suppression.ts). Without that key nobody can test a guessed
-- address against it, so "Your address has been deleted" stays true. Kept with no expiry (the privacy policy says so).
-- Sign-up checks it (bounced or complained: no confirmation email); confirming a sign-up deletes a left or removed
-- fingerprint; every send (step 2) will check it. A bounced or complained reason is never downgraded to left/removed.
CREATE TABLE IF NOT EXISTS email_suppressed (
  email_hash TEXT PRIMARY KEY,
  reason TEXT NOT NULL CHECK (reason IN ('left', 'removed', 'bounced', 'complained')),
  at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- email_sends: one row per address per campaign, so each email carries its own one-click leave link
-- (/api/newsletter/unsubscribe, RFC 8058). The token is stored as a SHA-256 hash only, like 0058. Leaving through it
-- suppresses the address and deletes its list row and its email_sends rows. Deferred to step 2: the campaigns table
-- (campaign_id has no foreign key yet), send status, sent/failed times, and how long these rows are kept.
CREATE TABLE IF NOT EXISTS email_sends (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id INTEGER NOT NULL,
  email TEXT NOT NULL,
  leave_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (campaign_id, email)
);
CREATE INDEX IF NOT EXISTS idx_email_sends_email ON email_sends(email);
