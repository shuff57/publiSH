-- Visit counts for a free-trial site (lib/page-views.ts), so the owner and the client can see whether
-- people find it. One row per day and page with a number: no address, browser, cookie or person is kept,
-- and only a trial site (wrangler var TRIAL = "live") ever writes here. The daily purge drops old days.
CREATE TABLE IF NOT EXISTS page_views (
  day TEXT NOT NULL,
  path TEXT NOT NULL,
  views INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, path)
);
