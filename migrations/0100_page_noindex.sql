-- "Hide this page from search" (SEO gaps item 2, owner 2026-12-12; Admin → Pages → Page settings): any page, built in or
-- the owner's own. 1 = the page's robots meta says noindex and the page is left out of sitemap.xml. It stays on the site,
-- and robots.txt does not shut it off (a search engine has to read the page to see the noindex).
ALTER TABLE site_pages ADD COLUMN noindex INTEGER NOT NULL DEFAULT 0;
