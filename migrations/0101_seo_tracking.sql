-- The "SEO tracking" add-on (owner, 2026-12-12; docs/research/seo-gaps-spec.md section 5). publiSH's own board:
-- the owner's tick for a client and the one competitor's address watched for the same phrases. The site reads the tick
-- over its signed flags (lib/marketing.ts marketingFlagsFor, add-on 'seo'): with it, Get started takes up to 10 phrases.
ALTER TABLE marketing_clients ADD COLUMN seo INTEGER NOT NULL DEFAULT 0;
ALTER TABLE marketing_clients ADD COLUMN seo_competitor TEXT NOT NULL DEFAULT '';

-- A month's results for one client, as the job on our own server sends them over a signed request
-- (POST /api/publish/seo-results; lib/signed-seo-results.ts). Aggregates only: each phrase's Google position and its
-- change, the competitor's position, keyword ideas, and the site audit's counts. Stored as cleaned JSON
-- (lib/seo-tracking.ts readSeoPush), never the body as sent. A month sent again replaces the one before.
CREATE TABLE seo_results (
  site_key TEXT NOT NULL,
  month TEXT NOT NULL,
  results_json TEXT NOT NULL,
  received_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (site_key, month)
);

-- One-time nonces of those requests, an hour each (replays refused), and the per-site hourly cap.
CREATE TABLE seo_push_requests (
  nonce TEXT PRIMARY KEY,
  site TEXT NOT NULL,
  seen_at INTEGER NOT NULL
);
CREATE INDEX seo_push_requests_site ON seo_push_requests (site, seen_at);
