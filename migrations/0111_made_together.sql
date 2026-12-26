-- "Made together" credits on the makers market (lib/credits.ts): a maker marks a piece as made with another listed
-- maker, the partner is emailed and says yes or no, and only then does "Made with <partner>" show (on the piece, in the
-- directory, and on a hosted partner's own shop). publiSH handles no money for this. Every site runs every migration;
-- which tables a Worker uses depends on what it is (the same arrangement as 0089_makers).
--
-- On publiSH's Worker only:
-- maker_credits: one credit. seller_id sells the piece on their own shop; partner_id is credited. piece_ref is the
--   piece's lasting identity: 'site:<slug>' for a hosted shop's piece (its page is <shop>/piece/<slug>), or
--   'card:<photo_key>' for a free card's piece (maker_pieces rows are rewritten on every save and pull, so their ids
--   never last; the photo key does). piece_name, piece_photo and piece_url are what the seller sent; a card piece's
--   own row is read live instead while it exists. status: pending (waiting for the partner) -> accepted, or declined;
--   accepted -> removed when the partner takes their name off. A pending credit older than 30 days has expired and
--   shows nowhere; the daily cleanup deletes it, and a declined or removed one 30 days after (so the seller can't ask
--   that partner about that piece again until then). The seller's Remove deletes the row. A credit shows only while
--   both makers are listed. Deleting a card deletes its credits (ON DELETE CASCADE). No address is kept here.
--   photo_key: a hosted seller's piece photo, fetched from the seller's own site and kept in publiSH's MARKET bucket
--   under credits/ (lib/credit-photos.ts), served at /makers/credit-photo/<id>; piece_photo is where it came from.
--   gone_since: when publiSH's daily cleanup first found a hosted seller's piece missing from the shop's fresh pulls
--   (lib/credits.ts purgeCredits); NULL again once a fresh pull has it. A credit still missing 7 days on is deleted.
--   site_checked_at, site_missing: what the shop itself last said about this piece in the daily pull (publiSH sends
--   the slugs of its credited pieces, the shop answers which are still on it; lib/signed-market.ts): when (ISO text,
--   like makers.refreshed_at) and whether it was missing. NULL until a shop on new enough code has answered.
-- credit_asks: when each seller asked, for the daily limit. Kept a day.
-- credit_nonces: the one-time nonces of hosted sites' signed credit requests (lib/signed-credits.ts), and the
--   hour's count per site. Kept an hour.
CREATE TABLE IF NOT EXISTS maker_credits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  seller_id INTEGER NOT NULL REFERENCES makers(id) ON DELETE CASCADE,
  partner_id INTEGER NOT NULL REFERENCES makers(id) ON DELETE CASCADE,
  piece_ref TEXT NOT NULL,
  piece_name TEXT NOT NULL,
  piece_photo TEXT NOT NULL DEFAULT '',
  piece_url TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'removed')),
  photo_key TEXT,
  created_at INTEGER NOT NULL,
  answered_at INTEGER,
  gone_since INTEGER,
  site_checked_at TEXT,
  site_missing INTEGER NOT NULL DEFAULT 0,
  CHECK (seller_id != partner_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_maker_credits_piece ON maker_credits(seller_id, piece_ref, partner_id);
CREATE INDEX IF NOT EXISTS idx_maker_credits_partner ON maker_credits(partner_id, status);

CREATE TABLE IF NOT EXISTS credit_asks (
  seller_id INTEGER NOT NULL,
  asked_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_credit_asks_seller ON credit_asks(seller_id, asked_at);

CREATE TABLE IF NOT EXISTS credit_nonces (
  nonce TEXT PRIMARY KEY,
  site_key TEXT NOT NULL,
  seen_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_credit_nonces_site ON credit_nonces(site_key, seen_at);

-- On each hosted site:
-- made_together_cache: the site's last good answer from publiSH (lib/credits-site.ts): accepted credits on its own
--   pieces, pieces it helped make, its own requests and the listed makers to pick from. One row. A failed fetch
--   keeps the last answer, so the shop's pages never wait on or break with publiSH. fetched_at: when the kept answer
--   was asked for (seconds); fetched_ms the same in milliseconds, so of two answers the one asked for last is kept
--   even within a second. tried_at: the last try, so a busy page asks at most once an hour. drain_at: when the one
--   caller now sending the outbox claimed it (milliseconds; 0 when nobody is). The daily cleanup empties body once it
--   is over 3 days old.
CREATE TABLE IF NOT EXISTS made_together_cache (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  body TEXT NOT NULL DEFAULT '',
  fetched_at INTEGER NOT NULL DEFAULT 0,
  fetched_ms INTEGER NOT NULL DEFAULT 0,
  tried_at INTEGER NOT NULL DEFAULT 0,
  drain_at INTEGER NOT NULL DEFAULT 0
);

-- made_together_outbox: a piece of this shop's that went (deleted, archived, hidden, unpublished) or changed its name
--   or main photo, still to be told to publiSH (lib/credits-site.ts). One row per piece, the latest change wins;
--   queued_at (milliseconds) only ever grows, so it tells one change from the next. Sent after the save and on later
--   admin loads by one caller at a time; a try publiSH doesn't take backs the row off (attempts, next_try_at in
--   milliseconds: 1 minute, then doubling, at most 6 hours). A row over 3 days old is dropped unsent: by then
--   publiSH's daily pull has shown the change (lib/credits.ts PIECE_GONE).
CREATE TABLE IF NOT EXISTS made_together_outbox (
  slug TEXT PRIMARY KEY,
  gone INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL DEFAULT '',
  photo TEXT NOT NULL DEFAULT '',
  queued_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_try_at INTEGER NOT NULL DEFAULT 0
);
