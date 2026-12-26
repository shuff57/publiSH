-- Email campaigns, step 3 (lib/campaign-run.ts, lib/campaign-schedule.ts): scheduling, repeats and batch sending.
-- Nothing is sent until a sender exists (step 5): every run is a no-op while any lock holds.

-- One row per address per run of a campaign (0087 made the table). A run's rows are enqueued ONCE, as 'queued' with a
-- placeholder leave_hash (never a real token's hash), in the same batch that starts the run; then each is claimed as
-- 'sending' with a fresh hashed leave token in one statement just before the sender is called. A row left in 'sending' (a crash mid-send) is never retried, so nobody gets it twice.
-- 'skipped': the address left, was suppressed or stopped being confirmed before its turn.
ALTER TABLE email_sends ADD COLUMN status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'sent', 'failed', 'skipped', 'bounced'));
ALTER TABLE email_sends ADD COLUMN sent_at TEXT;
ALTER TABLE email_sends ADD COLUMN error TEXT;
CREATE INDEX IF NOT EXISTS idx_email_sends_run ON email_sends(campaign_id, status);

-- Scheduling. send_at (0088) is the UTC moment; local_at is the site-clock anchor ('YYYY-MM-DDTHH:00') a repeat counts
-- from (next = anchor + runs × interval, so months never drift). A repeating campaign stays 'scheduled' and each
-- occurrence is its own child row (parent_id) that is sent like a one-off. failing_since: when the sender first failed
-- without a success since; after 24 hours the run is marked failed with fail_note.
ALTER TABLE email_campaigns ADD COLUMN repeat TEXT NOT NULL DEFAULT 'none' CHECK (repeat IN ('none', 'week', 'month'));
ALTER TABLE email_campaigns ADD COLUMN local_at TEXT;
ALTER TABLE email_campaigns ADD COLUMN runs INTEGER NOT NULL DEFAULT 0;
ALTER TABLE email_campaigns ADD COLUMN parent_id INTEGER;
ALTER TABLE email_campaigns ADD COLUMN started_at TEXT;
ALTER TABLE email_campaigns ADD COLUMN failing_since TEXT;
ALTER TABLE email_campaigns ADD COLUMN fail_note TEXT;
CREATE INDEX IF NOT EXISTS idx_email_campaigns_due ON email_campaigns(status, send_at);
-- One run per occurrence of a repeating campaign, whatever two hourly runs do at once.
CREATE UNIQUE INDEX IF NOT EXISTS idx_email_campaigns_occurrence ON email_campaigns(parent_id, send_at) WHERE parent_id IS NOT NULL;

-- The hourly cap, across every campaign: one counter per UTC hour ('YYYY-MM-DDTHH'). Each send first reserves a slot
-- (an upsert that only raises n while n < cap), then claims its row, and gives the slot back if the claim misses; so two
-- runs at once can never pass the cap. Counting email_sends instead would drop when a leaver's rows are deleted. Old
-- hours are purged by the run.
CREATE TABLE IF NOT EXISTS email_send_hours (
  hour TEXT PRIMARY KEY,
  n INTEGER NOT NULL DEFAULT 0
);

-- publiSH's own board: the owner-set hourly cap for a client's campaigns (null: the default, 200). It reaches the site
-- over the signed marketing-flags answer (lib/signed-flags.ts). The board card that sets it is step 6.
ALTER TABLE marketing_clients ADD COLUMN mail_cap INTEGER;
