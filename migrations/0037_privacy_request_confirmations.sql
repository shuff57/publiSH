-- Public data-request form (/privacy/request). A visitor enters an email and a request type; we email a
-- link to that address and store the pending request here until the link is clicked. Clicking creates the
-- real privacy_requests row (migration 0035) with source 'web'. Rows here are deleted when the link is
-- used, and by the daily cleanup once the link has expired (lib/retention.ts), so an unconfirmed request
-- is kept for 24 hours at most. Only a SHA-256 hash of the token is stored.
-- Apply to remote D1 BEFORE deploying: the form, /admin/privacy-requests (reads source) and the
-- daily cleanup all use it.
CREATE TABLE IF NOT EXISTS privacy_request_confirmations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,                   -- lower-case
  request_type TEXT NOT NULL,            -- export | delete
  details TEXT,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (email, request_type)
);
CREATE INDEX IF NOT EXISTS idx_privacy_request_confirmations_created ON privacy_request_confirmations(created_at);

-- Where a logged request came from: 'admin' = entered by the owner at /admin/privacy-requests (the owner
-- verifies it, runbook section 8), 'web' = submitted on /privacy/request and confirmed from a link sent
-- to the address (control of the address is proven).
ALTER TABLE privacy_requests ADD COLUMN source TEXT NOT NULL DEFAULT 'admin';
