-- Editable Home page: hero, image+text sections, brand strip.
-- Buttons stored as JSON arrays of {label, href}, capped at 3 in app code.

-- 1) Home hero (singleton)
CREATE TABLE IF NOT EXISTS home_hero (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  eyebrow TEXT,
  heading TEXT NOT NULL,
  subheading TEXT,
  image_url TEXT,
  image_alt TEXT,
  buttons TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);
-- (seed rows from the original codebase are not in the public copy)
-- 2) Home image+text sections — alternating, reorderable
CREATE TABLE IF NOT EXISTS home_sections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  heading TEXT NOT NULL,
  body TEXT NOT NULL,
  image_url TEXT,
  image_alt TEXT,
  image_left INTEGER NOT NULL DEFAULT 1,
  visible INTEGER NOT NULL DEFAULT 1,
  buttons TEXT NOT NULL DEFAULT '[]',
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_home_sections_position ON home_sections(position);

-- 3) Home brand strip (singleton, 3 cells stored as JSON)
CREATE TABLE IF NOT EXISTS home_brand_strip (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  items TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);
-- (seed rows from the original codebase are not in the public copy)