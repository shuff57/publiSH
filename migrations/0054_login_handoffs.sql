-- publiSH's one login page (publish.lefthanddev.com/login, lib/auth/handoff.ts): after publiSH checks
-- an admin's email and password with this site, the site hands back a one-time pass that the admin's
-- browser redeems on /login. Only the pass's SHA-256 is kept, for 60 seconds, and redeeming deletes it.
CREATE TABLE IF NOT EXISTS login_handoffs (
  token_hash TEXT PRIMARY KEY,
  admin_id INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_login_handoffs_expires ON login_handoffs (expires_at);
