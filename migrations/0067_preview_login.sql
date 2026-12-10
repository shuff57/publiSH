-- The client's preview password, sealed so only the owner board can read it again (lib/preview-login.ts).
-- Written by scripts/preview-owner.ts; '' for none. Cleared when a site becomes a customer or is taken down.
ALTER TABLE hosted_sites ADD COLUMN preview_login TEXT NOT NULL DEFAULT '';
