-- "Mark as sent" on publiSH's owner board (lib/trials.ts markSent): when the owner last sent a site's stage
-- message, and which one (Stage.sentKey, e.g. "reminder:last:<trial end>"). A site whose current message is
-- the one marked sent is not "needs a look". Additive only: both columns are nullable, nothing is rewritten.
ALTER TABLE hosted_sites ADD COLUMN message_sent_at TEXT;
ALTER TABLE hosted_sites ADD COLUMN message_sent_kind TEXT;
