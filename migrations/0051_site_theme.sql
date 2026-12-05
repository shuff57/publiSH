-- Page builder, phase 3: the site's look (Admin → Pages → Site style). One row, JSON
-- {palette, accent, fonts, buttons} (lib/site-theme.ts). No row = the original look.
CREATE TABLE site_theme (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  data TEXT NOT NULL,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
