-- Configurable banner colors. Defaults match the previously hardcoded values
-- (#0A0A0A on black, white text), so existing installs render identically.
ALTER TABLE banner ADD COLUMN bg_color TEXT NOT NULL DEFAULT '#0A0A0A';
ALTER TABLE banner ADD COLUMN text_color TEXT NOT NULL DEFAULT '#FFFFFF';
