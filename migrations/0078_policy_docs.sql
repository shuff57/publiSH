-- Edited copies of the policy pages (docs/policy-picker-design.md, slice 2; lib/policy-docs.ts). A site owner can
-- turn a ready-made policy into their own text. While a row exists the public page shows it instead of the
-- ready-made one; deleting it ("Back to ready-made") brings the ready-made page back.
--   blocks        JSON: headings, paragraphs and bullet lists with the site's details as {{tokens}} (lib/policy-blocks.ts)
--   based_on_kind the pack it was copied from; based_on_date the day that pack's wording last changed then
--   features      JSON list of the site's parts when it was copied, for the "your site now has..." notice
--   edited_at     when the owner last saved it: the date the page shows
CREATE TABLE policy_docs (
  page TEXT PRIMARY KEY CHECK (page IN ('privacy', 'terms', 'returns', 'shipping')),
  blocks TEXT NOT NULL,
  based_on_kind TEXT NOT NULL CHECK (based_on_kind IN ('shops', 'food', 'services', 'events')),
  based_on_date TEXT NOT NULL,
  features TEXT NOT NULL DEFAULT '[]',
  edited_at TEXT NOT NULL
);

-- The last ten saved versions of each page (the newest first), to look back at or restore.
CREATE TABLE policy_doc_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  page TEXT NOT NULL CHECK (page IN ('privacy', 'terms', 'returns', 'shipping')),
  blocks TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX idx_policy_doc_versions_page ON policy_doc_versions(page, id);
