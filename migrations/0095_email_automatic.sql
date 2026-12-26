-- Email campaigns, step 4 (lib/campaign-auto.ts): the three automatic emails, off until the client switches each on.
-- One template row per kind ('welcome', 'order_thanks', 'class_followup'; parent_id NULL, status 'draft', a starter
-- draft in the site's name). The welcome's sends sit directly under its template (once per person: UNIQUE(campaign_id,
-- email)). An order's thank-you and a class's follow-up are each their own small run (a child row, parent_id = the
-- template) keyed by trigger_key ('order:<id>', 'date:<id>', 'course:<class id>'): once per order and once per class
-- date or course (owner, 2026-12-12), whatever two hourly runs do at once.

ALTER TABLE email_campaigns ADD COLUMN trigger_key TEXT;
-- The automatic email is switched on (templates only), since when (nothing due before then is sent: switching on never
-- thanks old orders), and the thank-you's delay in days after the order (1 to 14, 3 by default).
ALTER TABLE email_campaigns ADD COLUMN auto_on INTEGER NOT NULL DEFAULT 0;
ALTER TABLE email_campaigns ADD COLUMN auto_on_at TEXT;
ALTER TABLE email_campaigns ADD COLUMN auto_days INTEGER NOT NULL DEFAULT 3 CHECK (auto_days BETWEEN 1 AND 14);

-- 0091's one-run-per-occurrence index is for repeats only: two orders (or classes) due in the same second are two runs.
DROP INDEX IF EXISTS idx_email_campaigns_occurrence;
CREATE UNIQUE INDEX IF NOT EXISTS idx_email_campaigns_occurrence ON email_campaigns(parent_id, send_at) WHERE parent_id IS NOT NULL AND trigger_key IS NULL;
-- One run per order, class date or course.
CREATE UNIQUE INDEX IF NOT EXISTS idx_email_campaigns_trigger ON email_campaigns(parent_id, trigger_key) WHERE trigger_key IS NOT NULL;
-- One template per automatic kind.
CREATE UNIQUE INDEX IF NOT EXISTS idx_email_campaigns_template ON email_campaigns(kind) WHERE parent_id IS NULL AND kind != 'campaign';
