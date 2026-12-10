-- Marketing plan, Phase 0: the monthly report and the owner board's Marketing tab.
--
-- On a client site: nonces of signed report requests from publiSH (lib/signed-report.ts), kept an hour, which is
-- also the rate-limit window. Its own table, so report requests never use up the preview password's quota.
CREATE TABLE IF NOT EXISTS report_requests (
  nonce TEXT PRIMARY KEY,
  seen_at INTEGER NOT NULL
);

-- On publiSH's own database (the owner board, lib/marketing.ts). Records only, like the trial ledger.
-- A client on the Marketing tab: switched on by the owner; the report goes to report_email, else the client's
-- editor email on the ledger.
CREATE TABLE IF NOT EXISTS marketing_clients (
  site_key TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 0,
  report_email TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- The monthly checklist: one row per client, month ("2027-01") and task, when it was ticked done.
CREATE TABLE IF NOT EXISTS marketing_tasks (
  site_key TEXT NOT NULL,
  month TEXT NOT NULL,
  task TEXT NOT NULL,
  done_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (site_key, month, task)
);
-- The operator's note for a month's report, and when that report was emailed (once: claimed before sending).
CREATE TABLE IF NOT EXISTS marketing_reports (
  site_key TEXT NOT NULL,
  month TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  claimed_at TEXT,
  sent_at TEXT,
  error TEXT,
  PRIMARY KEY (site_key, month)
);
