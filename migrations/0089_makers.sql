-- The makers directory (lib/market.ts, publish.lefthanddev.com/makers). publiSH pulls a signed card from each
-- hosted site once a day (lib/signed-market.ts) and keeps it here; the owner approves each maker on publiSH's
-- /admin/makers before it shows. Every site runs every migration; which tables a Worker uses depends on what it is.
--
-- On publiSH's Worker only (the same arrangement as 0072_join):
-- makers: one row per listed shop. slug is the site key; kind 'card' (a free link card) is for a later step.
--   status: pending (new, waiting for the owner) -> listed -> hidden. hidden_by says who hid it: 'owner' (stays
--   hidden whatever the site says) or 'site' (opted out or stopped answering; back to listed, or pending if the
--   owner never approved it, once it answers again). approved_at: the owner approved it at least once.
--   site_off: what the site itself last said, kept even while the owner hides the row: 1 when it answered "not
--   listed", is paused (an ended trial too) or has not answered for 3 days; 0 when it answered with its card. The
--   owner's Approve lists a maker only while site_off = 0.
-- maker_pieces: up to 8 pieces per maker, replaced on every pull. Photos stay on the maker's own site.
-- market_refreshes: when each site last asked for a "Refresh now" (one per 10 minutes).
-- market_refresh_nonces: the one-time nonces of those asks.
CREATE TABLE IF NOT EXISTS makers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('hosted', 'card')),
  site_key TEXT UNIQUE,
  owner_sub TEXT,
  name TEXT NOT NULL,
  craft TEXT NOT NULL,
  town TEXT NOT NULL DEFAULT '',
  blurb TEXT NOT NULL DEFAULT '',
  portrait TEXT NOT NULL DEFAULT '',
  shop_url TEXT NOT NULL,
  tools_note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'listed', 'hidden')),
  hidden_by TEXT CHECK (hidden_by IN ('owner', 'site')),
  approved_at TEXT,
  refreshed_at TEXT,
  site_off INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_makers_status ON makers(status, craft);

CREATE TABLE IF NOT EXISTS maker_pieces (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  maker_id INTEGER NOT NULL REFERENCES makers(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  price_cents INTEGER,
  currency TEXT NOT NULL DEFAULT 'USD',
  photo TEXT NOT NULL,
  url TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_maker_pieces_maker ON maker_pieces(maker_id, position);

CREATE TABLE IF NOT EXISTS market_refreshes (
  site_key TEXT PRIMARY KEY,
  asked_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS market_refresh_nonces (
  nonce TEXT PRIMARY KEY,
  seen_at INTEGER NOT NULL
);

-- On each hosted site:
-- market_listing: the owner's opt-in (Admin → Settings → Makers market). One row. While listed = 1, Ask AI is off
--   on the site (lib/ai/credits.ts). card_out: this site has answered publiSH's signed pull with its card and has not
--   answered "not listed" since, so publiSH may still be showing it; Ask AI stays off until it is 0 again.
-- market_requests: the one-time nonces of publiSH's signed pulls, and the hour's count (lib/signed-market.ts).
CREATE TABLE IF NOT EXISTS market_listing (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  listed INTEGER NOT NULL DEFAULT 0,
  craft TEXT NOT NULL DEFAULT '',
  town TEXT NOT NULL DEFAULT '',
  tools_note TEXT NOT NULL DEFAULT '',
  card_out INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS market_requests (
  nonce TEXT PRIMARY KEY,
  seen_at INTEGER NOT NULL
);
