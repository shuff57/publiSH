// AI credits: each site has a monthly allowance (lib/sites.ts aiCredits: Site plan 500, Shop 1,500;
// 0 = Ask AI is off). Used credits are counted per calendar month in D1 (migration 0053). A request's credits are
// taken before the AI is asked and given back when its answer can't be used (lib/ai/run.ts).
// A shop listed on publiSH's makers directory has Ask AI off (lib/market-listing.ts): its limit reads as 0, with
// `off: 'market'` so the admin can say why, or `off: 'market_leaving'` after the owner unticked the listing and before
// the directory has taken the shop down.
import { site } from '@/lib/site';
import { marketAiBlock } from '@/lib/market-listing';
import { MARKET_LEAVING } from '@/lib/market-crafts';
import { aiReady } from './client';

export const monthOf = (now = new Date()) => now.toISOString().slice(0, 7);

export interface Credits {
  limit: number;
  used: number;
  left: number;
  /** Why Ask AI is off although the plan has credits: the shop is listed on the makers directory, or is leaving it. */
  off?: 'market' | 'market_leaving';
}

/** What the admin says when Ask AI is refused. */
export const aiOffMessage = (c: Credits) =>
  c.off === 'market'
    ? 'Ask AI is off while your shop is listed in the makers market, so nothing on your site goes to an AI provider. Turn the listing off in Settings to use it again.'
    : c.off === 'market_leaving'
      ? MARKET_LEAVING
      : 'Ask AI is not switched on for this site.';

export async function getCredits(db: D1Database, now = new Date()): Promise<Credits> {
  const plan = site().aiCredits ?? 0;
  const block = plan > 0 ? await marketAiBlock(db) : null;
  const off = block === 'listed' ? ('market' as const) : block === 'leaving' ? ('market_leaving' as const) : undefined;
  const limit = off ? 0 : plan;
  let used = 0;
  try {
    const row = await db.prepare('SELECT used FROM ai_usage WHERE month = ?').bind(monthOf(now)).first<{ used: number }>();
    used = row?.used ?? 0;
  } catch (err) {
    console.error('[ai] credits read failed', err);
  }
  return { limit, used, left: Math.max(0, limit - used), ...(off ? { off } : {}) };
}

export async function spendCredits(db: D1Database, cost: number, now = new Date()): Promise<void> {
  await db
    .prepare('INSERT INTO ai_usage (month, used) VALUES (?, ?) ON CONFLICT(month) DO UPDATE SET used = used + excluded.used, updated_at = CURRENT_TIMESTAMP')
    .bind(monthOf(now), cost)
    .run();
}

/**
 * Takes `cost` credits from this month only if they still fit under `limit`, in one statement, so requests sent at the
 * same time can never go over (lib/ai/run.ts takes them before the AI is asked). The month's new total, or null when
 * they don't fit and nothing was taken.
 */
export async function reserveCredits(db: D1Database, cost: number, limit: number, now = new Date()): Promise<number | null> {
  const row = await db
    .prepare(
      `INSERT INTO ai_usage (month, used) SELECT ?, ? WHERE ? <= ?
       ON CONFLICT(month) DO UPDATE SET used = used + excluded.used, updated_at = CURRENT_TIMESTAMP
         WHERE used + excluded.used <= ?
       RETURNING used`
    )
    .bind(monthOf(now), cost, cost, limit, limit)
    .first<{ used: number }>();
  return row ? row.used : null;
}

/** Gives back credits taken by reserveCredits when the AI's answer could not be used (same month as taken). */
export async function refundCredits(db: D1Database, cost: number, now = new Date()): Promise<void> {
  await db
    .prepare('UPDATE ai_usage SET used = MAX(0, used - ?), updated_at = CURRENT_TIMESTAMP WHERE month = ?')
    .bind(cost, monthOf(now))
    .run();
}

/** For the admin's forms: this month's credits when Ask AI is on (plan and key), else null. */
export async function productAiCredits(db: D1Database): Promise<{ left: number; limit: number } | null> {
  const c = await getCredits(db);
  return c.limit > 0 && aiReady() ? { left: c.left, limit: c.limit } : null;
}
