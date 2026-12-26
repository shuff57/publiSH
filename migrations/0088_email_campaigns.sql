-- Email campaigns, step 2 (lib/campaigns.ts, lib/campaign-blocks.ts): the campaigns written in Admin → Email.
--
-- blocks_json holds structured blocks only (heading, text, photo, button, product, class), never HTML; each block is
-- checked when saved and again when an email or a preview is made from it. Step 2 writes drafts only: there is no
-- sending yet (no cron, no real sender). status, send_at, sent_at and the counts are here so step 3 needs no rebuild.
-- Deferred: email_sends.status/sent_at and its link to this table (step 3; a foreign key would need a table rebuild).
CREATE TABLE IF NOT EXISTS email_campaigns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL DEFAULT 'campaign' CHECK (kind IN ('campaign', 'welcome', 'order_thanks', 'class_followup')),
  subject TEXT NOT NULL DEFAULT '',
  preheader TEXT NOT NULL DEFAULT '',
  blocks_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'scheduled', 'sending', 'sent', 'failed')),
  send_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  sent_at TEXT,
  sent_count INTEGER NOT NULL DEFAULT 0,
  bounced_count INTEGER NOT NULL DEFAULT 0,
  left_count INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_email_campaigns_status ON email_campaigns(status);
