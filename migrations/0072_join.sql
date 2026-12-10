-- Invite-only intake on publiSH's own site (lib/join.ts, publish.lefthanddev.com/join). The owner makes a
-- one-time invite; the person it is sent to fills in a form; the owner approves it and runs a command that
-- builds their site (scripts/provision-site.ts --request). Only the showcase Worker reads or writes these.
-- The tables exist in every site's database because every site runs the same migrations.
--
-- site_invites: a code is stored only as the SHA-256 of 24 random bytes, never the code itself. It works
-- once (used_at) and for 14 days (expires_at, "YYYY-MM-DD HH:MM:SS" UTC, the same shape as datetime('now')).
-- site_requests: what the person typed. status: new -> approved | declined -> built. "built" blanks every
-- answer (the answers then live in the new site's own Get started, migration 0059). The daily cleanup
-- deletes rows 90 days after they were made, whatever their status (lib/join.ts purgeJoinData).
CREATE TABLE IF NOT EXISTS site_invites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code_hash TEXT NOT NULL UNIQUE,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TEXT NOT NULL,
  used_at TEXT
);

CREATE TABLE IF NOT EXISTS site_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invite_id INTEGER, -- no foreign key: an old invite is deleted before the request it produced
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'approved', 'declined', 'built')),
  name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'shops' CHECK (kind IN ('shops', 'food', 'services', 'events')),
  offer TEXT NOT NULL DEFAULT '',
  tone TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  hours TEXT NOT NULL DEFAULT '',
  owns_domain INTEGER NOT NULL DEFAULT 0,
  domain TEXT NOT NULL DEFAULT '',
  site_key TEXT,
  template TEXT NOT NULL DEFAULT '',
  decided_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_site_requests_key ON site_requests(site_key) WHERE site_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_site_requests_created ON site_requests(created_at);
CREATE INDEX IF NOT EXISTS idx_site_invites_created ON site_invites(created_at);
