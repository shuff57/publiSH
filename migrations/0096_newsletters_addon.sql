-- The "Email newsletters" add-on (owner, 2026-12-12; docs/research/email-campaigns-spec.md "Sender decision"): campaigns
-- and automatic emails go through the shared Stalwart on its newsletter-only IP, and need THIS add-on, not the own mail
-- server (which now only keeps a client's mailboxes apart). publiSH's own board: the owner's tick for a client, read by
-- the site over its signed flags (lib/marketing.ts marketingFlagsFor, add-on 'newsletters').
ALTER TABLE marketing_clients ADD COLUMN newsletters INTEGER NOT NULL DEFAULT 0;

-- Newsletters send from news@news.<mail domain> (Phase 3, lhd-ops phase-3.md §24): a subdomain with OUR MX (bounces come
-- back to us even when the client's own mail is elsewhere), our SPF and two DKIM keys; DMARC is the main domain's. The
-- newsletter setup sends that subdomain's records over the same signed route as the mailbox script (POST
-- /api/publish/mail-records with "for": "newsletters"), kept apart from the mailbox records. news_existing_json: what the
-- DNS lookup found on news.<mail domain>. news_at: when the records were sent.
ALTER TABLE site_mail ADD COLUMN news_records_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE site_mail ADD COLUMN news_existing_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE site_mail ADD COLUMN news_at TEXT;
-- DKIM on news.<domain> rotates every 90 days (Phase 3); the new keys sign only once DNS shows them. When the setup
-- sends a new set, the one before is kept here, and either complete set counts as green, so a rotation never stops
-- sending while the client's DNS catches up.
ALTER TABLE site_mail ADD COLUMN news_prev_records_json TEXT NOT NULL DEFAULT '[]';
