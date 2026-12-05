-- 3D4U: the maker page (/maker and the maker section on the home page), editable from
-- Admin → Settings → Maker page. One row. Seeded with the sample copy and stock photos that
-- used to live in lib/site-content.ts, so nothing on the site changes until the maker edits it.
CREATE TABLE maker_page (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  name TEXT NOT NULL,
  portrait TEXT NOT NULL,
  -- Home page, next to the portrait.
  teaser TEXT NOT NULL,
  -- /maker, the italic line under the title.
  intro TEXT NOT NULL,
  -- JSON string[]: story paragraphs, in order.
  story TEXT NOT NULL DEFAULT '[]',
  -- JSON {title,text,image}[]: "How a piece is made", 1 to 4 steps.
  process TEXT NOT NULL DEFAULT '[]',
  -- Optional; the quote block is left out when empty.
  quote TEXT NOT NULL DEFAULT '',
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO maker_page (id, name, portrait, teaser, intro, story, process, quote) VALUES (
  1,
  'The maker',
  '/placeholders/printer-tall.jpg',
  'Each season starts with a short list of ideas and ends with a handful of pieces. Everything else gets cut. What is left is printed slowly, then sanded, sealed and checked by hand before it ships.',
  'A one-person studio that prints a small menu of pieces each season, and takes on a few custom prints alongside it.',
  '["This is placeholder text for the maker’s story: how they started printing, what they like to make, and why the menu stays small.","A season begins with sketches and test prints. Most ideas do not make it. The pieces that do are the ones the maker would want on their own table.","Every piece is printed on the maker’s own machines, then finished by hand. Supports are removed, edges are sanded and the surface is sealed or waxed before it is packed."]',
  '[{"title":"Designed","text":"Each piece is modeled from scratch for the season, then test-printed until the details hold up.","image":"/placeholders/filament-shelf.jpg"},{"title":"Printed","text":"Printed slowly, at fine layer heights, in materials picked for each piece.","image":"/placeholders/printing-vase.jpg"},{"title":"Finished","text":"Sanded, sealed or waxed, and checked by hand before it is boxed.","image":"/placeholders/hand-wave-vase.jpg"}]',
  'I would rather make seven things well than seventy things fast.'
);
