-- Moved addresses (lib/redirects.ts). When an address on the site finds no page, the Worker looks here and
-- sends the visitor on with a 301 (custom-worker.js). A live page always wins over a row here.
--   from_path  the old address, lower case, no trailing slash, no query ("/about-us", "/blog/our-story")
--   to_key     one of the owner's own pages (site_pages.key): follows that page when it moves again
--   to_path    or a built-in page of the site ("/", "/maker", "/custom#form"), never another site
--   source     'move' (a page's address changed), 'gone' (a page was deleted or unpublished and the owner
--              chose where its visitors go) or 'owner' (added by hand, e.g. an address of a site they had before)
CREATE TABLE page_redirects (
  from_path TEXT PRIMARY KEY,
  to_key TEXT,
  to_path TEXT,
  source TEXT NOT NULL CHECK (source IN ('move', 'gone', 'owner')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK ((to_key IS NULL) <> (to_path IS NULL))
);

CREATE INDEX page_redirects_to_key ON page_redirects (to_key);
