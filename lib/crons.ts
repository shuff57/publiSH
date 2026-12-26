// The Worker's cron triggers (wrangler.toml [triggers]). scheduled() in custom-worker.js branches on event.cron: the
// campaign trigger runs ONLY the email-campaign run (lib/campaign-run.ts); dedicated triggers keep their work separate
// from the daily jobs
// (purge, reminders, digests, ...), so they still run once a day. No imports: the Worker entry reads it.

/**
 * Every 5 minutes: campaign sending (4U3D production only for now; client sites get it with their mail server). The
 * first run of each hour is its full run (flags, bounces, starts); the rest only send, so caps above the 200 one run
 * can send are reached (owner, 2026-12-12: up to 2,000 an hour).
 */
export const CAMPAIGN_CRON = '*/5 * * * *';
/** 4U3D production's daily jobs. */
export const DAILY_CRON = '17 3 * * *';
/**
 * Every hour: the abandoned-cart reminder (lib/cart-reminders.ts) and nothing else, on each Worker of a site that sells
 * or runs classes. It reads the switch first: while a site has cart reminders off, that one read is all it does.
 */
export const CART_CRON = '23 * * * *';

/** Stripe Connect inbox retries, stale checkouts and outstanding share refunds. */
export const CONNECT_RETRY_CRON = '*/10 * * * *';

/** publiSH production only. Advances pending or disconnecting shop domains. */
export const SHOP_DOMAIN_CRON = '*/5 * * * *';
