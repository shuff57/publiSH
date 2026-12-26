-- Deploy the compatibility release to all writers and readers before running
-- this migration. D1 applies each migration atomically. A UNIQUE violation
-- identifies the conflicting table and key columns and rolls back this file.
-- Reconcile the 3d4u and 4u3d rows in that database before retrying.
-- Stable identifiers such as maker slugs, Stripe references and hashes keep 3d4u.

-- Publish the marker, renamed rows and writer guards in the same transaction.
-- Record whether the ledger had this site before any rows are moved.
CREATE TABLE IF NOT EXISTS site_key_4u3d_migrated (
  applied INTEGER PRIMARY KEY CHECK (applied = 1),
  had_row INTEGER NOT NULL CHECK (had_row IN (0, 1))
);
INSERT OR IGNORE INTO site_key_4u3d_migrated (applied, had_row)
VALUES (1, EXISTS (SELECT 1 FROM hosted_sites WHERE site_key IN ('3d4u', '4u3d')));

UPDATE hosted_sites SET site_key = '4u3d' WHERE site_key = '3d4u';
UPDATE billing_subscriptions SET site_key = '4u3d' WHERE site_key = '3d4u';
UPDATE billing_addons SET site_key = '4u3d' WHERE site_key = '3d4u';
UPDATE addon_price_moves SET site_key = '4u3d' WHERE site_key = '3d4u';
UPDATE marketing_clients SET site_key = '4u3d' WHERE site_key = '3d4u';
UPDATE marketing_tasks SET site_key = '4u3d' WHERE site_key = '3d4u';
UPDATE marketing_reports SET site_key = '4u3d' WHERE site_key = '3d4u';
UPDATE marketing_minutes SET site_key = '4u3d' WHERE site_key = '3d4u';
UPDATE mail_shares SET site_key = '4u3d' WHERE site_key = '3d4u';
UPDATE seo_results SET site_key = '4u3d' WHERE site_key = '3d4u';
UPDATE site_domains SET site = '4u3d' WHERE site = '3d4u';
UPDATE site_mail SET site = '4u3d' WHERE site = '3d4u';
UPDATE site_search SET site = '4u3d' WHERE site = '3d4u';
UPDATE site_search_month SET site = '4u3d' WHERE site = '3d4u';
UPDATE site_search_released SET site = '4u3d' WHERE site = '3d4u';
UPDATE makers SET site_key = '4u3d' WHERE site_key = '3d4u';
UPDATE market_refreshes SET site_key = '4u3d' WHERE site_key = '3d4u';
UPDATE site_requests SET site_key = '4u3d' WHERE site_key = '3d4u';
UPDATE credit_nonces SET site_key = '4u3d' WHERE site_key = '3d4u';
UPDATE mail_record_requests SET site = '4u3d' WHERE site = '3d4u';
UPDATE seo_push_requests SET site = '4u3d' WHERE site = '3d4u';

-- A pre-A webhook can also cross the migration between its ledger insert and
-- update, or read the renamed ledger and misclassify an invoice as unknown.
-- Require the explicit timestamp sent by A/B before acknowledging any event.
-- RAISE(ABORT) also rejects INSERT OR IGNORE, so the webhook returns 500.
CREATE TABLE billing_events_explicit_timestamp (
  event_id TEXT PRIMARY KEY,
  received_at TEXT NOT NULL
);
INSERT INTO billing_events_explicit_timestamp (event_id, received_at)
SELECT event_id, received_at FROM billing_events;
DROP TABLE billing_events;
ALTER TABLE billing_events_explicit_timestamp RENAME TO billing_events;

CREATE TRIGGER IF NOT EXISTS billing_events_require_explicit_timestamp
BEFORE INSERT ON billing_events
WHEN NEW.received_at IS NULL
BEGIN
  SELECT RAISE(ABORT, '0137: billing event requires compatibility release');
END;

-- Reject late writes from pre-A code, including INSERT OR IGNORE and UPSERT.
-- The compatible releases resolve the key inside each statement.
CREATE TRIGGER IF NOT EXISTS hosted_sites_reject_3d4u_insert
BEFORE INSERT ON hosted_sites
WHEN NEW.site_key = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in hosted_sites');
END;

CREATE TRIGGER IF NOT EXISTS hosted_sites_reject_3d4u_update
BEFORE UPDATE OF site_key ON hosted_sites
WHEN NEW.site_key = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in hosted_sites');
END;

CREATE TRIGGER IF NOT EXISTS billing_subscriptions_reject_3d4u_insert
BEFORE INSERT ON billing_subscriptions
WHEN NEW.site_key = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in billing_subscriptions');
END;

CREATE TRIGGER IF NOT EXISTS billing_subscriptions_reject_3d4u_update
BEFORE UPDATE OF site_key ON billing_subscriptions
WHEN NEW.site_key = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in billing_subscriptions');
END;

CREATE TRIGGER IF NOT EXISTS billing_addons_reject_3d4u_insert
BEFORE INSERT ON billing_addons
WHEN NEW.site_key = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in billing_addons');
END;

CREATE TRIGGER IF NOT EXISTS billing_addons_reject_3d4u_update
BEFORE UPDATE OF site_key ON billing_addons
WHEN NEW.site_key = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in billing_addons');
END;

CREATE TRIGGER IF NOT EXISTS addon_price_moves_reject_3d4u_insert
BEFORE INSERT ON addon_price_moves
WHEN NEW.site_key = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in addon_price_moves');
END;

CREATE TRIGGER IF NOT EXISTS addon_price_moves_reject_3d4u_update
BEFORE UPDATE OF site_key ON addon_price_moves
WHEN NEW.site_key = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in addon_price_moves');
END;

CREATE TRIGGER IF NOT EXISTS marketing_clients_reject_3d4u_insert
BEFORE INSERT ON marketing_clients
WHEN NEW.site_key = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in marketing_clients');
END;

CREATE TRIGGER IF NOT EXISTS marketing_clients_reject_3d4u_update
BEFORE UPDATE OF site_key ON marketing_clients
WHEN NEW.site_key = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in marketing_clients');
END;

CREATE TRIGGER IF NOT EXISTS marketing_tasks_reject_3d4u_insert
BEFORE INSERT ON marketing_tasks
WHEN NEW.site_key = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in marketing_tasks');
END;

CREATE TRIGGER IF NOT EXISTS marketing_tasks_reject_3d4u_update
BEFORE UPDATE OF site_key ON marketing_tasks
WHEN NEW.site_key = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in marketing_tasks');
END;

CREATE TRIGGER IF NOT EXISTS marketing_reports_reject_3d4u_insert
BEFORE INSERT ON marketing_reports
WHEN NEW.site_key = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in marketing_reports');
END;

CREATE TRIGGER IF NOT EXISTS marketing_reports_reject_3d4u_update
BEFORE UPDATE OF site_key ON marketing_reports
WHEN NEW.site_key = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in marketing_reports');
END;

CREATE TRIGGER IF NOT EXISTS marketing_minutes_reject_3d4u_insert
BEFORE INSERT ON marketing_minutes
WHEN NEW.site_key = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in marketing_minutes');
END;

CREATE TRIGGER IF NOT EXISTS marketing_minutes_reject_3d4u_update
BEFORE UPDATE OF site_key ON marketing_minutes
WHEN NEW.site_key = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in marketing_minutes');
END;

CREATE TRIGGER IF NOT EXISTS mail_shares_reject_3d4u_insert
BEFORE INSERT ON mail_shares
WHEN NEW.site_key = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in mail_shares');
END;

CREATE TRIGGER IF NOT EXISTS mail_shares_reject_3d4u_update
BEFORE UPDATE OF site_key ON mail_shares
WHEN NEW.site_key = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in mail_shares');
END;

CREATE TRIGGER IF NOT EXISTS seo_results_reject_3d4u_insert
BEFORE INSERT ON seo_results
WHEN NEW.site_key = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in seo_results');
END;

CREATE TRIGGER IF NOT EXISTS seo_results_reject_3d4u_update
BEFORE UPDATE OF site_key ON seo_results
WHEN NEW.site_key = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in seo_results');
END;

CREATE TRIGGER IF NOT EXISTS site_domains_reject_3d4u_insert
BEFORE INSERT ON site_domains
WHEN NEW.site = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in site_domains');
END;

CREATE TRIGGER IF NOT EXISTS site_domains_reject_3d4u_update
BEFORE UPDATE OF site ON site_domains
WHEN NEW.site = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in site_domains');
END;

CREATE TRIGGER IF NOT EXISTS site_mail_reject_3d4u_insert
BEFORE INSERT ON site_mail
WHEN NEW.site = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in site_mail');
END;

CREATE TRIGGER IF NOT EXISTS site_mail_reject_3d4u_update
BEFORE UPDATE OF site ON site_mail
WHEN NEW.site = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in site_mail');
END;

CREATE TRIGGER IF NOT EXISTS site_search_reject_3d4u_insert
BEFORE INSERT ON site_search
WHEN NEW.site = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in site_search');
END;

CREATE TRIGGER IF NOT EXISTS site_search_reject_3d4u_update
BEFORE UPDATE OF site ON site_search
WHEN NEW.site = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in site_search');
END;

CREATE TRIGGER IF NOT EXISTS site_search_month_reject_3d4u_insert
BEFORE INSERT ON site_search_month
WHEN NEW.site = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in site_search_month');
END;

CREATE TRIGGER IF NOT EXISTS site_search_month_reject_3d4u_update
BEFORE UPDATE OF site ON site_search_month
WHEN NEW.site = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in site_search_month');
END;

CREATE TRIGGER IF NOT EXISTS site_search_released_reject_3d4u_insert
BEFORE INSERT ON site_search_released
WHEN NEW.site = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in site_search_released');
END;

CREATE TRIGGER IF NOT EXISTS site_search_released_reject_3d4u_update
BEFORE UPDATE OF site ON site_search_released
WHEN NEW.site = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in site_search_released');
END;

CREATE TRIGGER IF NOT EXISTS makers_reject_3d4u_insert
BEFORE INSERT ON makers
WHEN NEW.site_key = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in makers');
END;

CREATE TRIGGER IF NOT EXISTS makers_reject_3d4u_update
BEFORE UPDATE OF site_key ON makers
WHEN NEW.site_key = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in makers');
END;

CREATE TRIGGER IF NOT EXISTS market_refreshes_reject_3d4u_insert
BEFORE INSERT ON market_refreshes
WHEN NEW.site_key = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in market_refreshes');
END;

CREATE TRIGGER IF NOT EXISTS market_refreshes_reject_3d4u_update
BEFORE UPDATE OF site_key ON market_refreshes
WHEN NEW.site_key = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in market_refreshes');
END;

CREATE TRIGGER IF NOT EXISTS site_requests_reject_3d4u_insert
BEFORE INSERT ON site_requests
WHEN NEW.site_key = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in site_requests');
END;

CREATE TRIGGER IF NOT EXISTS site_requests_reject_3d4u_update
BEFORE UPDATE OF site_key ON site_requests
WHEN NEW.site_key = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in site_requests');
END;

CREATE TRIGGER IF NOT EXISTS credit_nonces_reject_3d4u_insert
BEFORE INSERT ON credit_nonces
WHEN NEW.site_key = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in credit_nonces');
END;

CREATE TRIGGER IF NOT EXISTS credit_nonces_reject_3d4u_update
BEFORE UPDATE OF site_key ON credit_nonces
WHEN NEW.site_key = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in credit_nonces');
END;

CREATE TRIGGER IF NOT EXISTS mail_record_requests_reject_3d4u_insert
BEFORE INSERT ON mail_record_requests
WHEN NEW.site = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in mail_record_requests');
END;

CREATE TRIGGER IF NOT EXISTS mail_record_requests_reject_3d4u_update
BEFORE UPDATE OF site ON mail_record_requests
WHEN NEW.site = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in mail_record_requests');
END;

CREATE TRIGGER IF NOT EXISTS seo_push_requests_reject_3d4u_insert
BEFORE INSERT ON seo_push_requests
WHEN NEW.site = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in seo_push_requests');
END;

CREATE TRIGGER IF NOT EXISTS seo_push_requests_reject_3d4u_update
BEFORE UPDATE OF site ON seo_push_requests
WHEN NEW.site = '3d4u'
BEGIN
  SELECT RAISE(ABORT, '0137: legacy 3d4u key rejected in seo_push_requests');
END;
