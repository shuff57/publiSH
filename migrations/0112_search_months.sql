-- Google Search Console's numbers for the monthly report (SEO gaps item 4, part 3b, owner 2026-12-13): for each site in
-- Search Console (site_search, migration 0108), publiSH's daily job reads last month from Google's searchAnalytics
-- (lib/search-numbers.ts) and keeps it here, for Admin → Report and the monthly email. Every site in Search Console
-- gets them, not only SEO tracking's. publiSH's own board only; one row per site and month. Aggregates only: Google's
-- own counts for searches, never anything about a visitor.
--   property     the Search Console property read (site_search.property); a row whose property or host isn't the
--                site's current one is never shown
--   host         the host the numbers are for (the page filter): the site's own domain as it uses it (www. kept), or
--                its lefthanddev.com address
--   clicks / impressions / position   the month's totals; position is null when there were no impressions
--   queries_json / pages_json         the top 5 searches and pages, by clicks
--   final        0: read on the 1st with Google's fresh (not yet final) last days; 1: final numbers (from the 5th)
CREATE TABLE site_search_month (
  site TEXT NOT NULL,
  month TEXT NOT NULL,
  property TEXT NOT NULL,
  host TEXT NOT NULL,
  clicks INTEGER NOT NULL DEFAULT 0,
  impressions INTEGER NOT NULL DEFAULT 0,
  position REAL,
  queries_json TEXT NOT NULL DEFAULT '[]',
  pages_json TEXT NOT NULL DEFAULT '[]',
  final INTEGER NOT NULL DEFAULT 0,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (site, month)
);
