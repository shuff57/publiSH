-- Analytics (page views) + About page editor

-- 1) Page views — one row per public-page hit
CREATE TABLE IF NOT EXISTS page_views (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  path TEXT NOT NULL,
  session_id TEXT,
  referrer TEXT,
  user_agent TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_page_views_created_at ON page_views(created_at);
CREATE INDEX IF NOT EXISTS idx_page_views_path ON page_views(path);
CREATE INDEX IF NOT EXISTS idx_page_views_session_id ON page_views(session_id);

-- 2) About hero (singleton)
CREATE TABLE IF NOT EXISTS about_hero (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  eyebrow TEXT,
  heading TEXT NOT NULL,
  subheading TEXT,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);
-- (seed rows from the original codebase are not in the public copy)
-- 3) About sections — alternating image+text blocks
CREATE TABLE IF NOT EXISTS about_sections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  heading TEXT NOT NULL,
  body TEXT NOT NULL,
  image_url TEXT,
  image_alt TEXT,
  image_left INTEGER NOT NULL DEFAULT 1,
  visible INTEGER NOT NULL DEFAULT 1,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_about_sections_position ON about_sections(position);

-- Seed the four existing hardcoded sections
-- (seed rows from the original codebase are not in the public copy)