-- Per-side design mockups. mockup_url stays the primary (active-side) preview
-- for backward compat; mockup_urls is a JSON map { side: url } so saved designs,
-- cart, and group orders can show every decorated side, not just the front.
ALTER TABLE customizations ADD COLUMN mockup_urls TEXT NOT NULL DEFAULT '{}';
