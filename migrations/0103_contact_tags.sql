-- Customer tools 2: tags and ready-made groups in Admin → Contacts (lib/contact-tags.ts, lib/contact-groups.ts), and a
-- campaign's audience (lib/campaigns.ts, lib/campaign-run.ts).

-- The owner's own labels. Admin only: never shown to the person, never in an email. AUTOINCREMENT so a deleted tag's id
-- is never used again: a campaign aimed at a deleted tag can't quietly reach a new tag's people. name_key is the name in
-- lower case, any letters (lib/contact-tags.ts tagKey: SQLite's NOCASE knows only A-Z), and makes two tags the same.
CREATE TABLE IF NOT EXISTS contact_tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Who has which tag, by normalized address (the same key as contact_people and contact_notes). Deleted with the
-- person's data (lib/account-deletion.ts) and, like their notes, 90 days after the site holds nothing else about them
-- (lib/retention.ts). Deleting a tag deletes its rows in the same batch (no foreign keys: D1 and the tests differ).
CREATE TABLE IF NOT EXISTS contact_tag_people (
  tag_id INTEGER NOT NULL,
  email TEXT NOT NULL,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (tag_id, email)
);
CREATE INDEX IF NOT EXISTS idx_contact_tag_people_email ON contact_tag_people(email);

-- Who a campaign goes to: NULL is the whole email list (as before); 'group:<key>' or 'tag:<id>' is the part of the list
-- in that group or with that tag. Only confirmed list members are ever enqueued, whatever this says.
ALTER TABLE email_campaigns ADD COLUMN audience TEXT;
