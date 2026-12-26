// A hosted shop's daily tidy of its "Made together" copy (made_together_cache, migration 0111; lib/credits-site.ts):
// a copy older than SHOW_MAX_AGE_SEC is never shown, so its body is emptied, and nothing a partner removed lingers in
// the shop's D1. fetched_at and tried_at stay, so the next page still refreshes it. Outbox rows over 3 days old go
// too (lib/credits-site.ts OUTBOX_MAX_AGE_MS), for a shop nobody signs in to. No imports (custom-worker.js).

/**
 * A copy older than this is not shown at all: a removal or a Hide reaches a shop only when it refreshes, so a shop that
 * can't (no key, publiSH down for days) must not keep showing a credit its partner took back. The same three days the
 * directory gives a shop that stops answering (lib/market.ts MISSED_DAYS).
 */
export const SHOW_MAX_AGE_SEC = 3 * 86_400;

export async function clearOldCreditCopy(db: D1Database, now = Math.floor(Date.now() / 1000)): Promise<void> {
  await db.batch([
    db.prepare(`UPDATE made_together_cache SET body = '' WHERE body != '' AND fetched_at <= ?`).bind(now - SHOW_MAX_AGE_SEC),
    // queued_at is in milliseconds.
    db.prepare('DELETE FROM made_together_outbox WHERE queued_at <= ?').bind((now - SHOW_MAX_AGE_SEC) * 1000),
  ]);
}
