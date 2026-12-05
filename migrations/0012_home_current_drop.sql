-- Make Current Drop a managed section (singleton, non-deletable, reorderable).
-- The product grid body is auto-populated from products; the section only stores
-- heading, subtitle (in `body`), visibility, position, and buttons.

ALTER TABLE home_sections ADD COLUMN kind TEXT NOT NULL DEFAULT 'image_text';

CREATE INDEX IF NOT EXISTS idx_home_sections_kind ON home_sections(kind);

-- Bump existing image_text positions so current_drop can take position 0.
-- Idempotent: only runs when current_drop has not yet been seeded.
UPDATE home_sections
SET position = position + 1
WHERE NOT EXISTS (SELECT 1 FROM home_sections WHERE kind = 'current_drop');

-- Seed the singleton current_drop row at position 0.
-- (seed rows from the original codebase are not in the public copy)