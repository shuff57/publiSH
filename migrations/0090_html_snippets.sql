-- HTML snippets (lib/html-snippets.ts): bits of markup the platform owner writes for one site, like a drawn app
-- mockup, placed on pages by the HTML block section. Only the platform owner can write them; a site admin can
-- place, move and hide the block. html is stored already cleaned (an allowlist of tags and attributes, no style,
-- no script, no forms or frames) and is cleaned again every time a page is drawn from it.
CREATE TABLE IF NOT EXISTS html_snippets (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  html TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
