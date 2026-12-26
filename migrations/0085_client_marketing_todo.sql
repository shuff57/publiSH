-- The client's own monthly marketing to-do (owner's direction change, 2026-12-10: clients do their own marketing).
-- Nothing from 0075 is dropped: marketing_tasks and marketing_reports.note stay, unused.
--
-- On a client site (Admin → Report, lib/marketing-todo.ts): the items the client ticks by hand, one row per month and
-- item. A new month has no rows, so it starts unticked; nothing is carried over. The items the site can see for itself
-- (Guest Book replies, Checks) are worked out when the page loads and never stored here.
CREATE TABLE IF NOT EXISTS marketing_ticks (
  month TEXT NOT NULL,
  item TEXT NOT NULL,
  done_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (month, item)
);
-- The client's own off switch for the monthly report email (one row; none means on).
CREATE TABLE IF NOT EXISTS marketing_prefs (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  report_off INTEGER NOT NULL DEFAULT 0,
  changed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- On publiSH's own database (the owner board, lib/marketing.ts). marketing_clients.enabled now reads as "report on"
-- for a Live client, and a site with no row counts as on. No owner has had that switch before, so every existing row
-- starts on (under 0075 it meant "on done-for-you marketing", which is gone).
UPDATE marketing_clients SET enabled = 1;
-- The add-ons the owner sells (near cost): haSHtag access and the client's own mail server. Private: only the site
-- itself reads them, over a request signed with its own report key (app/api/publish/marketing-flags), never in the
-- public status check. The board stays the one place they are set.
ALTER TABLE marketing_clients ADD COLUMN hashtag INTEGER NOT NULL DEFAULT 0;
ALTER TABLE marketing_clients ADD COLUMN own_mail INTEGER NOT NULL DEFAULT 0;
-- The minutes log: each row is time spent on one setup part (site, shop, google, hashtag, mail: each with a flat
-- price, lib/marketing.ts SETUP_PARTS) or general help. The board shows, per part, the minutes logged next to the
-- minutes its price pays for at the owner's rate.
CREATE TABLE IF NOT EXISTS marketing_minutes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_key TEXT NOT NULL,
  day TEXT NOT NULL,
  part TEXT NOT NULL CHECK (part IN ('site', 'shop', 'google', 'hashtag', 'mail', 'help')),
  minutes INTEGER NOT NULL CHECK (minutes > 0),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS marketing_minutes_site ON marketing_minutes (site_key, day);
-- The board's Marketing settings (one row): the owner's hourly rate, in cents. None: the $35 basis (lib/marketing.ts).
CREATE TABLE IF NOT EXISTS marketing_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  hourly_rate_cents INTEGER,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- One-time numbers of the signed flags requests above (lib/signed-flags.ts), kept an hour so a request can't be
-- replayed. publiSH's own table: every site asks it, so unlike report_requests there is no shared hourly cap.
CREATE TABLE IF NOT EXISTS flags_requests (
  nonce TEXT PRIMARY KEY,
  seen_at INTEGER NOT NULL
);
