-- Page builder, phase 2: pages the owner makes himself (Admin → Pages → New page), shown at /<slug>,
-- and the editable header and footer menus.

-- Custom pages only (NULL for the built-in "home" and "maker"): the address, the name (browser tab
-- and menus) and the description search engines show.
ALTER TABLE site_pages ADD COLUMN slug TEXT;
ALTER TABLE site_pages ADD COLUMN title TEXT;
ALTER TABLE site_pages ADD COLUMN description TEXT NOT NULL DEFAULT '';
ALTER TABLE site_pages ADD COLUMN created_at DATETIME;
CREATE UNIQUE INDEX idx_site_pages_slug ON site_pages (slug) WHERE slug IS NOT NULL;

-- One row per menu: "header" (JSON {items:[{label,href}]}) and "footer" (JSON {heading, items}).
-- No row = the built-in menu (lib/site-menus.ts), so nothing changes until the owner saves one.
CREATE TABLE site_menus (
  key TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
