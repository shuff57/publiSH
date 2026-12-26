-- Shared sections (lib/builder/shared.ts, lib/shared-sections.ts): one section kept once and shown on many
-- pages. A page's section holds only { id, type, shared: <id>, hidden? }; its words, photos, layout and dates
-- live here. It has its own draft and Publish: publishing it changes every published page that uses it at
-- once, and a page's own Publish never changes it.
--   type       the kind of section, fixed when it is made
--   published  JSON { content, layout, show? }: what visitors see on every page that uses it
--   draft      the same, while it has unpublished changes; NULL when there are none
CREATE TABLE shared_sections (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  published TEXT NOT NULL,
  draft TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  published_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
