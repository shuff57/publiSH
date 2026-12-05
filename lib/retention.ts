// Retention purge (privacy policy: "Retention"). Deletes data past the windows below. It runs
// daily from the Worker's scheduled() handler (custom-worker.js, cron in wrangler.toml). Keep the
// windows and app/privacy/page.tsx in step.

export const RETENTION_DAYS = {
  contactMessages: 365,
  emailLog: 90,
  // Data-request log (privacy_requests, migration 0035): a request is deleted this long after it was
  // marked done. Open requests are never purged.
  privacyRequests: 730,
  // Reset tokens are short-lived; expired ones are kept a day for debugging, then deleted.
  resetTokenGraceDays: 1,
} as const;

// Orders of a deleted account keep their shipping address this long after the order last
// changed (delivered), to cover the return window and delivery disputes; then it is cleared.
export const DELETED_ACCOUNT_ADDRESS_HOLD_DAYS = 30;
// Order records (totals, items, dates) are kept this long; past it the address, notes and
// order-view link are cleared from every order. The rows themselves stay (no tax purge code).
export const ORDER_RECORD_YEARS = 7;

// Data-request confirmation links (/privacy/request) last this long; unconfirmed requests are deleted after it.
export const PRIVACY_CONFIRM_TTL_HOURS = 24;

// Restock confirmation links last this long; unconfirmed sign-ups older than that are deleted.
export const STOCK_CONFIRM_TTL_DAYS = 7;

// Longest rate-limit window is 1h (lib/rate-limit.ts); 2h leaves a safety margin.
export const RATE_LIMIT_PURGE_SECONDS = 2 * 60 * 60;

export type PurgeResult = Record<
  'contactMessages' | 'emailLog' | 'resetTokens' | 'stockNotifications' | 'deletedAccountAddresses' | 'oldOrderDetails' | 'rateLimits' | 'privacyRequests' | 'privacyRequestConfirmations',
  number
>;

export async function purgeExpiredData(db: D1Database): Promise<PurgeResult> {
  const ago = (days: number) => `-${days} days`;
  const run = async (sql: string, ...binds: string[]) =>
    (await db.prepare(sql).bind(...binds).run()).meta?.changes ?? 0;
  return {
    contactMessages: await run(
      `DELETE FROM contact_messages WHERE created_at < datetime('now', ?)`,
      ago(RETENTION_DAYS.contactMessages)
    ),
    emailLog: await run(
      `DELETE FROM email_log WHERE created_at < datetime('now', ?)`,
      ago(RETENTION_DAYS.emailLog)
    ),
    resetTokens: await run(
      `DELETE FROM password_reset_tokens WHERE expires_at < datetime('now', ?)`,
      ago(RETENTION_DAYS.resetTokenGraceDays)
    ),
    stockNotifications: await run(
      `DELETE FROM stock_notifications
       WHERE confirmed_at IS NULL AND notified_at IS NULL
         AND (confirm_sent_at IS NULL OR confirm_sent_at < datetime('now', ?))`,
      ago(STOCK_CONFIRM_TTL_DAYS)
    ),
    deletedAccountAddresses: await run(
      `UPDATE orders SET shipping_address = NULL
       WHERE shipping_address IS NOT NULL
         AND customer_id IN (SELECT id FROM customers WHERE email LIKE 'deleted-%@deleted.invalid')
         AND COALESCE(updated_at, created_at) < datetime('now', ?)`,
      ago(DELETED_ACCOUNT_ADDRESS_HOLD_DAYS)
    ),
    // Rate-limit counters (lib/rate-limit.ts) hold client IPs. Windows are at most an hour, so
    // a row older than RATE_LIMIT_PURGE_SECONDS is expired; with the daily run a row lives
    // about a day at most.
    rateLimits: await run(
      `DELETE FROM rate_limits WHERE window_start < CAST(strftime('%s', 'now') AS INTEGER) - ${RATE_LIMIT_PURGE_SECONDS}`
    ),
    // Tolerates a missing table (migration 0035 not applied yet) so the rest of the purge is unaffected.
    privacyRequests: await run(
      `DELETE FROM privacy_requests WHERE status = 'done' AND completed_at < datetime('now', ?)`,
      ago(RETENTION_DAYS.privacyRequests)
    ).catch((err) => {
      console.error('[retention] privacy_requests purge failed', err);
      return 0;
    }),
    // Unconfirmed data requests (migration 0037): the link is dead after the TTL, so the pending row
    // (email, details) goes with it. Tolerates a missing table.
    privacyRequestConfirmations: await run(
      `DELETE FROM privacy_request_confirmations WHERE created_at < datetime('now', ?)`,
      `-${PRIVACY_CONFIRM_TTL_HOURS} hours`
    ).catch((err) => {
      console.error('[retention] privacy_request_confirmations purge failed', err);
      return 0;
    }),
    oldOrderDetails: await run(
      `UPDATE orders SET shipping_address = NULL, notes = NULL, view_token = NULL
       WHERE (shipping_address IS NOT NULL OR notes IS NOT NULL OR view_token IS NOT NULL)
         AND created_at < datetime('now', ?)`,
      `-${ORDER_RECORD_YEARS} years`
    ),
  };
}
