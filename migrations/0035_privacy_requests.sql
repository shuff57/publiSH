-- Log of data requests (export / delete / correct) so the 45-day response promise on the privacy
-- page can be tracked. Rows are entered by the owner at /admin/privacy-requests when a request
-- arrives by email. received_at is the date the request arrived (the 45 days run from it).
-- Nothing here is created automatically. It only creates a table: apply it to remote D1 BEFORE deploying
-- the code that reads it (docs/RUNBOOK.md section 10); the page shows a message until then.
CREATE TABLE IF NOT EXISTS privacy_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  request_type TEXT NOT NULL,            -- export | delete | correct | other
  details TEXT,
  received_at TEXT NOT NULL,             -- YYYY-MM-DD
  status TEXT NOT NULL DEFAULT 'open',   -- open | done
  completed_at TEXT,
  completed_note TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_privacy_requests_status ON privacy_requests(status, received_at);
