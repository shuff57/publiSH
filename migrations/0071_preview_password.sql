-- The board's "New password" (lib/preview-password.ts): when an admin's password last changed, so sessions
-- signed in before it end (lib/auth/config.ts), and the signed requests already seen, so none is used twice.
ALTER TABLE admin_users ADD COLUMN password_changed_at TEXT;
CREATE TABLE IF NOT EXISTS signed_requests (
  nonce TEXT PRIMARY KEY,
  seen_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_signed_requests_seen ON signed_requests(seen_at);
