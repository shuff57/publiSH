-- Geography + device classification for GA-style analytics.
-- country : ISO-2 from Cloudflare's cf-ipcountry header, captured server-side
--           at insert time (no client involvement, no PII beyond country).
-- ua_class: coarse device category (mobile/tablet/desktop/bot) derived from the
--           user_agent we already store.
-- Both backfill as NULL on existing rows and render as "Unknown".

ALTER TABLE page_views ADD COLUMN country TEXT;
ALTER TABLE page_views ADD COLUMN ua_class TEXT;

CREATE INDEX IF NOT EXISTS idx_page_views_country ON page_views(country);
CREATE INDEX IF NOT EXISTS idx_page_views_ua_class ON page_views(ua_class);

-- country on events too, so monetization/event geo can be added later without
-- another migration. Enriched the same way as page_views.
ALTER TABLE analytics_events ADD COLUMN country TEXT;
