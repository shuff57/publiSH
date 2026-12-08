-- Admin → Contacts: everyone the business has heard from, one row per email address.
--
-- The list itself is worked out from tables we already have (customers and their orders, the Guest
-- Book, confirmed restock sign-ups, contact-form messages); see lib/contacts.ts. Only what the owner
-- adds is stored here: a status and private notes, keyed by the normalized address lower(trim(email)).
-- Both are deleted with the person's data (lib/account-deletion.ts) and by the daily cleanup once
-- nothing else about the person is left (lib/retention.ts).

-- contact_messages (0023) now gets a copy of each message from the shared contact service
-- (lhd-contact), sent server to server to /api/contact/copy. The answers to the site's own questions
-- (topic, budget, date) are kept as JSON [{ "label": "...", "value": "..." }].
ALTER TABLE contact_messages ADD COLUMN answers TEXT;
-- The page the message was sent from, and the service's id for it (a retry never stores it twice).
ALTER TABLE contact_messages ADD COLUMN page TEXT;
ALTER TABLE contact_messages ADD COLUMN copy_id TEXT;
-- When the owner first opened the person's page after this message came in.
ALTER TABLE contact_messages ADD COLUMN read_at TEXT;
-- Messages from before this (the old example form) don't count as new.
UPDATE contact_messages SET read_at = created_at WHERE read_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_contact_messages_copy_id ON contact_messages(copy_id) WHERE copy_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_contact_messages_email ON contact_messages(lower(trim(email)));

CREATE TABLE IF NOT EXISTS contact_people (
  email TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('new', 'talking', 'customer', 'closed')),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS contact_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_contact_notes_email ON contact_notes(email, created_at);
