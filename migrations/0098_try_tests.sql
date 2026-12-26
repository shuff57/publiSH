-- Try-it tests (lib/try-tests.ts): the owner tries a second version (B) of one section of a published page, and
-- each page load shows A or B at random. No cookie, no browser storage, no IP or browser string: only daily totals
-- per test and version. Kept while the test runs and 90 days after it ends (lib/retention.ts), then deleted.

CREATE TABLE IF NOT EXISTS try_tests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  page_key TEXT NOT NULL,
  -- The page's address when the test started (kept in step when a page the owner made moves).
  path TEXT NOT NULL,
  section_id TEXT NOT NULL,
  section_name TEXT NOT NULL,
  -- The section as published when the test started (A), and the version tried (B), as JSON.
  a_json TEXT NOT NULL,
  b_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'kept_a', 'kept_b', 'stopped')),
  started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ended_at TEXT
);

-- At most one running test per page.
CREATE UNIQUE INDEX IF NOT EXISTS idx_try_tests_running ON try_tests(page_key) WHERE status = 'running';
CREATE INDEX IF NOT EXISTS idx_try_tests_ended ON try_tests(ended_at);

-- One row per test, day and version: page loads that showed it, and how many of those had a click on a link or button.
CREATE TABLE IF NOT EXISTS try_test_days (
  test_id INTEGER NOT NULL,
  day TEXT NOT NULL,
  version TEXT NOT NULL CHECK (version IN ('a', 'b')),
  views INTEGER NOT NULL DEFAULT 0,
  clicks INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (test_id, day, version)
);
