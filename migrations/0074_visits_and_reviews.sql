-- Marketing plan, Phase 0: visits with their source on every site, and review requests after a class.
--
-- Where visits came from (lib/page-views.ts), on every site: per day, the other website's name (only its
-- host, e.g. "instagram.com") and the campaign words in the link (utm_source, utm_medium, utm_campaign).
-- A number per day and source: no address, browser, cookie or person is kept. Read with page_views
-- (migration 0064), which now counts on every site, not only free trials. Both are kept 90 days (the daily purge).
CREATE TABLE IF NOT EXISTS visit_sources (
  day TEXT NOT NULL,
  referrer TEXT NOT NULL DEFAULT '',
  utm_source TEXT NOT NULL DEFAULT '',
  utm_medium TEXT NOT NULL DEFAULT '',
  utm_campaign TEXT NOT NULL DEFAULT '',
  visits INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, referrer, utm_source, utm_medium, utm_campaign)
);

-- Review requests the day after a class (lib/review-links.ts): when the one email went to this booking, so a
-- booking is asked once. Only sent when the site has a Google review link (Get started / Admin → Reviews).
ALTER TABLE bookings ADD COLUMN review_requested_at TEXT;
