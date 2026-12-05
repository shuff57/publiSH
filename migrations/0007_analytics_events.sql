-- Extend page_views with durable visitor identity + dwell time, and add a
-- generic analytics_events table for button clicks and other custom events.

-- 1) page_views: visitor_id (localStorage, 2yr), view_id (per-pageview UUID
-- so dwell updates can target a specific row), dwell_ms (filled by a
-- sendBeacon on route change / pagehide).
ALTER TABLE page_views ADD COLUMN visitor_id TEXT;
ALTER TABLE page_views ADD COLUMN view_id TEXT;
ALTER TABLE page_views ADD COLUMN dwell_ms INTEGER;

CREATE INDEX IF NOT EXISTS idx_page_views_visitor_id ON page_views(visitor_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_page_views_view_id ON page_views(view_id);

-- 2) analytics_events: one row per tracked event (e.g. button clicks).
-- `name` is the event kind ('click', etc.); `meta` is a JSON blob for
-- event-specific fields like the button name.
CREATE TABLE IF NOT EXISTS analytics_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  path TEXT,
  visitor_id TEXT,
  session_id TEXT,
  meta TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_analytics_events_name ON analytics_events(name);
CREATE INDEX IF NOT EXISTS idx_analytics_events_created_at ON analytics_events(created_at);
CREATE INDEX IF NOT EXISTS idx_analytics_events_visitor_id ON analytics_events(visitor_id);
