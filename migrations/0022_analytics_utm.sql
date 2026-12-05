-- UTM campaign attribution for GA-style analytics.
-- utm_source / utm_medium / utm_campaign are read client-side from the landing
-- URL's query string and captured with the page view. They let us separate
-- paid vs organic and recover sources that send no referrer (email, IG bio,
-- QR codes), which otherwise collapse into Direct.
-- Backfill as NULL on existing rows; only links you tag carry these.

ALTER TABLE page_views ADD COLUMN utm_source TEXT;
ALTER TABLE page_views ADD COLUMN utm_medium TEXT;
ALTER TABLE page_views ADD COLUMN utm_campaign TEXT;

CREATE INDEX IF NOT EXISTS idx_page_views_utm_campaign ON page_views(utm_campaign);
