-- Hidelist for the Top Buttons admin panel. A name in this table is
-- filtered out of the Top Buttons display; its underlying clicks remain
-- in analytics_events so un-hiding is reversible.
CREATE TABLE IF NOT EXISTS analytics_button_hidden (
  name TEXT PRIMARY KEY,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
