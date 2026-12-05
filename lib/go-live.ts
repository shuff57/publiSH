// The Go Live switch: the shop's live/offline state (shop_settings, migration 0045) and whether
// checkout is ready enough to go live. Enforcement: lib/shop-gate.ts (pages) and the checkout API.
import { getStripeEnv } from './stripe';

export interface ShopStatus {
  live: boolean;
  /** Shown on /offline. */
  offlineMessage: string;
  liveChangedAt: string | null;
}

export const DEFAULT_OFFLINE_MESSAGE = 'Opening soon. In the meantime, you can ask about a bespoke piece or a repair.';

export async function getShopStatus(db: D1Database): Promise<ShopStatus> {
  try {
    const row = await db
      .prepare('SELECT live, offline_message, live_changed_at FROM shop_settings WHERE id = 1')
      .first<{ live: number; offline_message: string; live_changed_at: string | null }>();
    if (row) return { live: Boolean(row.live), offlineMessage: row.offline_message, liveChangedAt: row.live_changed_at };
  } catch {
    // Database without migration 0045: the gate fails open too, so report live.
  }
  return { live: true, offlineMessage: DEFAULT_OFFLINE_MESSAGE, liveChangedAt: null };
}

export async function setShopStatus(db: D1Database, s: { live?: boolean; offlineMessage?: string }): Promise<void> {
  const sets: string[] = [];
  const binds: unknown[] = [];
  if (s.live !== undefined) {
    sets.push('live = ?', 'live_changed_at = CURRENT_TIMESTAMP');
    binds.push(s.live ? 1 : 0);
  }
  if (s.offlineMessage !== undefined) {
    sets.push('offline_message = ?');
    binds.push(s.offlineMessage);
  }
  if (sets.length) await db.prepare(`UPDATE shop_settings SET ${sets.join(', ')} WHERE id = 1`).bind(...binds).run();
}

/**
 * What stops checkout from taking real money. Production (SHOP_ENV=production) needs Stripe LIVE
 * keys; staging and local accept test keys. An empty list means the shop may go live.
 */
export function goLiveProblems(env: Record<string, string | undefined> = process.env as Record<string, string | undefined>): string[] {
  const { secretKey, publishableKey, webhookSecret } = getStripeEnv();
  const production = env.SHOP_ENV === 'production';
  const problems: string[] = [];
  if (!secretKey) problems.push('The Stripe secret key is not set.');
  else if (production && !secretKey.startsWith('sk_live_') && !secretKey.startsWith('rk_live_')) problems.push('The Stripe secret key is a test key, not a live one.');
  if (!publishableKey) problems.push('The Stripe publishable key is not set.');
  else if (production && !publishableKey.startsWith('pk_live_')) problems.push('The Stripe publishable key is a test key, not a live one.');
  if (!webhookSecret) problems.push('The Stripe webhook secret is not set, so paid orders would never be marked paid.');
  return problems;
}
