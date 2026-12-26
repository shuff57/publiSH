-- Email campaigns, step 6 (lib/retention.ts ageSendRecords): a send record keeps the address 90 days.
--
-- After that the daily cleanup replaces email_sends.email with 'fp:' + the address's keyed fingerprint (the same
-- fingerprint email_suppressed keeps, lib/email-suppression.ts), never the address. The row keeps its leave_hash, so the
-- leave link in that email still works: leaving through it finds the list row by the same fingerprint, stored here in
-- newsletter_subscribers.email_hash (set on confirming, and by the cleanup in the same batch that ages that address's
-- rows, so an aged row's list row can always be found). Totals on email_campaigns are counters and never change.
ALTER TABLE newsletter_subscribers ADD COLUMN email_hash TEXT;
CREATE INDEX IF NOT EXISTS idx_newsletter_email_hash ON newsletter_subscribers(email_hash);
-- The cleanup looks for rows still holding an address past the window.
CREATE INDEX IF NOT EXISTS idx_email_sends_age ON email_sends(COALESCE(sent_at, created_at));

-- Step 6, caps above 200 an hour (owner, 2026-12-12): the campaign run goes every 5 minutes ("*/5 * * * *", lib/crons.ts).
-- The first run of each UTC hour is its full run (the board's flags, the bounce poll, starting what's due): it claims the
-- hour (opened = 1, only once) and, when every lock passes, records the hour's cap. The hour's other runs only send, and
-- only while the cap is recorded; a server refusing everything pauses the rest of the hour (paused = 1).
ALTER TABLE email_send_hours ADD COLUMN opened INTEGER NOT NULL DEFAULT 0;
ALTER TABLE email_send_hours ADD COLUMN cap INTEGER;
ALTER TABLE email_send_hours ADD COLUMN paused INTEGER NOT NULL DEFAULT 0;
-- The 5-minute runs ask "is anything queued?" first: answered from this index, not a scan of every send record.
CREATE INDEX IF NOT EXISTS idx_email_sends_queued ON email_sends(id) WHERE status = 'queued';

-- The shared newsletter address's hourly budget (owner, 2026-12-12: every client's newsletters go from one IP): one
-- owner-set number on publiSH's board, all clients together; none: DEFAULT_MAIL_BUDGET (25). The board hands each client
-- with Email newsletters and green records its share in the signed flags (lib/marketing.ts mailShare).
ALTER TABLE marketing_settings ADD COLUMN mail_hour_budget INTEGER;
-- Stalwart caps the newsletter IP per day AND per hour (Phase 3, lhd-ops phase-3.md §24), so the budget is a pair: the day
-- half here; none: DEFAULT_MAIL_DAY_BUDGET. Each client's share of it reaches the site in the signed flags (mailDay).
ALTER TABLE marketing_settings ADD COLUMN mail_day_budget INTEGER;
-- The hour's full run also records this site's share of the day (null: none given); every run's slot checks the day's
-- total across the hour rows against it.
ALTER TABLE email_send_hours ADD COLUMN day_cap INTEGER;

-- Each site's share of the shared budget, per UTC hour ('H2027-01-10T10') and per UTC day ('D2027-01-10'), fixed for
-- that hour or day (lib/marketing.ts mailShare): the first share a site gets in a period stands, and a site that turns
-- green later in it gets at most what is still unallocated, so shares never add up to more than the period's budget.
-- That budget is fixed too, at the period's first allocation (mail_share_budgets): a changed budget applies from the
-- next hour or day for everyone. Both kept a week.
CREATE TABLE IF NOT EXISTS mail_shares (
  period TEXT NOT NULL,
  site_key TEXT NOT NULL,
  share INTEGER NOT NULL,
  PRIMARY KEY (period, site_key)
);
CREATE TABLE IF NOT EXISTS mail_share_budgets (
  period TEXT PRIMARY KEY,
  budget INTEGER NOT NULL
);
