-- Free link cards on the makers directory (lib/market-cards.ts, publish.lefthanddev.com/makers/new): anyone can have
-- a card that links to their shop anywhere. They sign in with an emailed one-time link; no password, no account.
-- Every site runs every migration, but only publiSH's Worker (SITE=showcase) uses these, the same arrangement as
-- 0072_join and 0089_makers.
--
-- makers.owner_email: the card maker's address (kind = 'card' only; NULL for hosted shops). One card per address.
--   Only for sign-in links and the owner's board; never shown on the directory.
-- maker_pieces.photo_key: the card photo's key in the publish-market R2 bucket, so deleting a card removes its
--   photos at once. NULL for hosted shops, whose photos stay on their own site.
-- card_logins: one row per emailed sign-in link. Only the SHA-256 of the token is kept; the link works once
--   (used_at) and for 15 minutes (expires_at, seconds). Purged daily once expired.
-- card_sessions: a signed-in card maker. Only the SHA-256 of the cookie's value is kept; short-lived (expires_at,
--   seconds). Purged daily once expired, and all of an address's rows go when its card is deleted.
-- card_photo_folders: each address's photo folder in the publish-market bucket (cards/<folder>/), a random id, so a
--   photo's address never shows whose it is. Made on the first upload; deleted with the card, or by the daily sweep
--   (lib/card-purge.ts) once no card uses it and nothing in it is newer than a day.
ALTER TABLE makers ADD COLUMN owner_email TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_makers_owner_email ON makers(owner_email) WHERE owner_email IS NOT NULL;
ALTER TABLE maker_pieces ADD COLUMN photo_key TEXT;
-- Every card photo request looks up whether a listed card uses the photo (app/makers/photo).
CREATE INDEX IF NOT EXISTS idx_maker_pieces_photo_key ON maker_pieces(photo_key) WHERE photo_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS card_logins (
  token_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_card_logins_expires ON card_logins(expires_at);

CREATE TABLE IF NOT EXISTS card_sessions (
  id_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_card_sessions_email ON card_sessions(email);

CREATE TABLE IF NOT EXISTS card_photo_folders (
  email TEXT PRIMARY KEY,
  folder TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);
