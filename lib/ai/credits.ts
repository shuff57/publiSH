// AI credits: each site has a monthly allowance (lib/sites.ts aiCredits: Site plan 500, Shop 1,500;
// 0 = Ask AI is off). Used credits are counted per calendar month in D1 (migration 0053). A request
// is only counted when the AI's answer was used.
import { site } from '@/lib/site';
import { aiReady } from './client';

export const monthOf = (now = new Date()) => now.toISOString().slice(0, 7);

export interface Credits {
  limit: number;
  used: number;
  left: number;
}

export async function getCredits(db: D1Database, now = new Date()): Promise<Credits> {
  const limit = site().aiCredits ?? 0;
  let used = 0;
  try {
    const row = await db.prepare('SELECT used FROM ai_usage WHERE month = ?').bind(monthOf(now)).first<{ used: number }>();
    used = row?.used ?? 0;
  } catch (err) {
    console.error('[ai] credits read failed', err);
  }
  return { limit, used, left: Math.max(0, limit - used) };
}

export async function spendCredits(db: D1Database, cost: number, now = new Date()): Promise<void> {
  await db
    .prepare('INSERT INTO ai_usage (month, used) VALUES (?, ?) ON CONFLICT(month) DO UPDATE SET used = used + excluded.used, updated_at = CURRENT_TIMESTAMP')
    .bind(monthOf(now), cost)
    .run();
}

/** For the admin's forms: this month's credits when Ask AI is on (plan and key), else null. */
export async function productAiCredits(db: D1Database): Promise<{ left: number; limit: number } | null> {
  const c = await getCredits(db);
  return c.limit > 0 && aiReady() ? { left: c.left, limit: c.limit } : null;
}
