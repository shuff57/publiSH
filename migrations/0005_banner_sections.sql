-- Banner singleton + product sections + per-section font config

-- 1) Banner (one row, id=1 enforced)
CREATE TABLE IF NOT EXISTS banner (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  text TEXT NOT NULL,
  visible INTEGER NOT NULL DEFAULT 1,
  font_family TEXT NOT NULL DEFAULT 'Montserrat',
  font_weight INTEGER NOT NULL DEFAULT 400,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);
-- (seed rows from the original codebase are not in the public copy)
-- 2) Sections
CREATE TABLE IF NOT EXISTS sections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  subtitle TEXT,
  visible INTEGER NOT NULL DEFAULT 1,
  position INTEGER NOT NULL DEFAULT 0,
  font_family TEXT,
  font_weight INTEGER,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_sections_position ON sections(position);

-- Default "Collection" section, reserved id=1 (protected in admin)
-- (seed rows from the original codebase are not in the public copy)
-- 3) Products → sections (every product must belong somewhere; seed existing to default)
ALTER TABLE products ADD COLUMN section_id INTEGER REFERENCES sections(id) ON DELETE SET NULL;
UPDATE products SET section_id = 1 WHERE section_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_products_section_id ON products(section_id);
