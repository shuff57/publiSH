-- Editing revisions change whenever a page draft or live page changes, including writes made outside the editor.
ALTER TABLE site_pages ADD COLUMN edit_revision TEXT;
UPDATE site_pages SET edit_revision = lower(hex(randomblob(16))) WHERE edit_revision IS NULL;
CREATE TRIGGER site_pages_edit_revision_insert AFTER INSERT ON site_pages
WHEN NEW.edit_revision IS NULL
BEGIN
  UPDATE site_pages SET edit_revision = lower(hex(randomblob(16))) WHERE key = NEW.key;
END;
CREATE TRIGGER site_pages_edit_revision_update AFTER UPDATE OF draft, published ON site_pages
WHEN NEW.edit_revision IS OLD.edit_revision
BEGIN
  UPDATE site_pages SET edit_revision = lower(hex(randomblob(16))) WHERE key = NEW.key;
END;

-- Menu edits cover two rows. The claim is held only within the atomic D1 batch that writes both.
CREATE TABLE site_menu_revision (id INTEGER PRIMARY KEY CHECK (id = 1), revision TEXT NOT NULL, claim TEXT);
INSERT INTO site_menu_revision (id, revision) VALUES (1, lower(hex(randomblob(16))));
CREATE TRIGGER site_menus_edit_revision_insert AFTER INSERT ON site_menus
WHEN NEW.key IN ('header', 'footer') AND (SELECT claim FROM site_menu_revision WHERE id = 1) IS NULL
BEGIN
  UPDATE site_menu_revision SET revision = lower(hex(randomblob(16))) WHERE id = 1;
END;
CREATE TRIGGER site_menus_edit_revision_update AFTER UPDATE ON site_menus
WHEN (NEW.key IN ('header', 'footer') OR OLD.key IN ('header', 'footer')) AND (SELECT claim FROM site_menu_revision WHERE id = 1) IS NULL
BEGIN
  UPDATE site_menu_revision SET revision = lower(hex(randomblob(16))) WHERE id = 1;
END;
CREATE TRIGGER site_menus_edit_revision_delete AFTER DELETE ON site_menus
WHEN OLD.key IN ('header', 'footer') AND (SELECT claim FROM site_menu_revision WHERE id = 1) IS NULL
BEGIN
  UPDATE site_menu_revision SET revision = lower(hex(randomblob(16))) WHERE id = 1;
END;
