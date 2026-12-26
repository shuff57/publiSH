-- Google Search Console for client sites (SEO gaps item 4, owner 2026-12-12): publiSH's board verifies the site's host under our own Google service account with a DNS TXT record, adds it to
-- Search Console as a Domain property (sc-domain:<property>) and submits its sitemap (lib/search-console.ts). The TXT
-- stays in DNS for good. Client access to their own Search Console comes later, as its own change. publiSH's own board
-- only; one row per site.
--   property     the host verified: the client's own domain exactly as the site uses it (only a leading www. left off,
--                never the domain above it), else the site's lefthanddev.com address
--   token        the TXT value Google gave for it ("google-site-verification=...")
--   txt_seen_at  when DNS last showed the TXT; verified_at / added_at / sitemap_at: when each step went through
--   error        the last step's refusal, as a code (never a key, a token or Google's raw words)
CREATE TABLE site_search (
  site TEXT PRIMARY KEY,
  property TEXT NOT NULL,
  token TEXT NOT NULL DEFAULT '',
  token_at TEXT,
  txt_seen_at TEXT,
  verified_at TEXT,
  added_at TEXT,
  sitemap_at TEXT,
  error TEXT NOT NULL DEFAULT '',
  checked_at TEXT
);

-- A property belongs to one site: two sites never share a verified host.
CREATE UNIQUE INDEX site_search_property ON site_search (property);
