-- Admin → Settings → Admins: a signed-in admin invites someone by email; they set their own password through a
-- one-time link (lib/admin-invites.ts). Only the token's SHA-256 is kept; a link works once, for 24 hours.
CREATE TABLE IF NOT EXISTS admin_invites (
  token_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  invited_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);
CREATE INDEX IF NOT EXISTS admin_invites_email ON admin_invites (email);
