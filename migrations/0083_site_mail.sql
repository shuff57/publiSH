-- A client site's included mailbox (lib/site-mail.ts, docs/mailbox-records.md): the mail records on the board's Own
-- domain fold. Only publiSH's own Worker (the showcase) reads or writes these. 0080/0081 are the own-domain tables,
-- 0082 is held by policy-picker slice 3.
--
-- Mail is kept apart from the website domain on purpose: removing the website domain, or the daily re-check sending
-- the site back to its lefthanddev address, never touches this table.
--
--   mail_domain    the domain the mailbox lives on (theirshop.com): the website domain or a parent of it, typed on
--                  the board. Unique: one site per mail domain.
--   records_json   the records the setup-call script sent (POST /api/publish/mail-records, signed per site), as it
--                  sent them; '[]' until it has. The board never makes records up.
--   existing_json  what the DNS lookup found on the mail domain (their MX, SPF and DMARC, plus every name our records
--                  use), so the card can say where their mail goes now and mark each record found or not.
--   move_ok_at     when the owner ticked "Move their mail here": until then our MX is held back if their mail goes
--                  elsewhere today (the owner's decision, 2026-12-10).
--   stalwart_at    when the script last sent the records.
--   checked_at     when DNS was last looked up (the board looks again at most once a minute).
CREATE TABLE IF NOT EXISTS site_mail (
  site TEXT PRIMARY KEY,
  mail_domain TEXT NOT NULL UNIQUE,
  records_json TEXT NOT NULL DEFAULT '[]',
  existing_json TEXT NOT NULL DEFAULT '{}',
  move_ok_at TEXT,
  stalwart_at TEXT,
  checked_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Nonces of the script's signed requests (lib/signed-mail-records.ts), kept an hour, which is also the rate-limit
-- window (per site). Its own table, so it never shares a quota with the report or the preview password.
CREATE TABLE IF NOT EXISTS mail_record_requests (
  nonce TEXT PRIMARY KEY,
  site TEXT NOT NULL,
  seen_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS mail_record_requests_site ON mail_record_requests (site, seen_at);
