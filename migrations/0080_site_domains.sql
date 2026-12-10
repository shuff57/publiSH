-- A client site's own domain (lib/custom-domains.ts, docs/custom-domains-design.md): one per site, typed on publiSH's
-- owner board. Cloudflare for SaaS holds it as a custom hostname on the lefthanddev.com zone (cf_id); the board shows
-- the records Cloudflare returned (records_json) and checks them until Cloudflare says the domain is active.
-- Only publiSH's own Worker (the showcase) reads or writes it. 0078 is policy-picker slice 2, 0079 the redirects PR.
--
--   status       pending   Cloudflare is waiting for the client's DNS records
--                verified  Cloudflare says the hostname and its certificate are active
--   verified_at  the first time it was verified (a green tick on the board; nothing changes on the site yet)
--   in_use_at    the first time the site was live after the domain was verified: from then on the domain is the
--                site's address in every stage, until the owner removes it (the owner's decisions, 2026-12-09)
--   checked_at   the last time Cloudflare was asked (the board asks again at most once a minute)
CREATE TABLE IF NOT EXISTS site_domains (
  site TEXT PRIMARY KEY,
  hostname TEXT NOT NULL UNIQUE,
  cf_id TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'verified')),
  records_json TEXT NOT NULL DEFAULT '[]',
  problem TEXT NOT NULL DEFAULT '',
  verified_at TEXT,
  in_use_at TEXT,
  checked_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
