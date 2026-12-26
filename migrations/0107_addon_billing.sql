-- Monthly add-ons billed on the hosting subscription (lib/billing-addons.ts; publiSH's own Worker only, owner 2026-12-12).
-- One row per site and add-on whose Stripe subscription item publiSH added ('billed'), is adding or removing, or saw
-- removed in Stripe's dashboard ('held': never added back by itself until the owner presses "Bill it again").
-- `attempt`: while 'adding', the one try's name, sent to Stripe as the idempotency key (a new try, a new item).
CREATE TABLE IF NOT EXISTS billing_addons (
  site_key TEXT NOT NULL,
  addon TEXT NOT NULL,
  state TEXT NOT NULL,
  item_id TEXT NOT NULL DEFAULT '',
  attempt TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (site_key, addon)
);
-- Each site's hosting subscription, how often it bills ('month' or 'year', '' if not known yet), and the time (Stripe's,
-- Unix seconds) of the newest look at its items: a subscription event older than that is not written over it.
CREATE TABLE IF NOT EXISTS billing_subscriptions (
  site_key TEXT PRIMARY KEY,
  subscription_id TEXT NOT NULL,
  billing_interval TEXT NOT NULL DEFAULT '',
  items_event_at INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
