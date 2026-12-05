-- The page builder (Admin → Pages). One row per editable page ("home", "maker"). A page with no row,
-- or a NULL published doc, shows its built-in layout (components/site-sections/defaults.ts), so the
-- site looks the same until the owner publishes a change.
CREATE TABLE site_pages (
  key TEXT PRIMARY KEY,
  -- JSON PageDoc being edited; NULL when there are no unpublished changes.
  draft TEXT,
  -- JSON PageDoc visitors see; NULL = the built-in layout.
  published TEXT,
  draft_updated_at DATETIME,
  published_at DATETIME
);

-- Every publish, newest first in the editor's History; the last 20 per page are kept.
CREATE TABLE site_page_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  page_key TEXT NOT NULL,
  doc TEXT NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_site_page_versions_key ON site_page_versions (page_key, id);
