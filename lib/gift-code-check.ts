// Checking a typed gift card code on a request (the balance page, checkout's gift card field, checkout itself, a class
// booking, a top-up), with the guessing budget per address (only misses count, so a holder using a real card never uses
// it up, and nobody can lock a card's owner out). Every miss reads the same. A card found with a hold gone stale (its
// order left unpaid) is settled first (lib/gift-hold-sweep.ts), so its money is back without waiting for a daily job
// most Workers don't have.
import { checkRateLimit, clientIp, isRateLimited } from '@/lib/rate-limit';
import { cardForCode, OPEN_HOLD_SQL, type CardFound } from '@/lib/gift-redeem';
import { settleHolds, STALE_HOLD_HOURS } from '@/lib/gift-hold-sweep';
import { cancelPaymentIntent, lookupPaymentIntent, stripeAccount } from '@/lib/stripe';
import { toSql } from '@/lib/zoned-time';

export const GIFT_NOT_FOUND = 'We couldn’t find that gift card code. Check it against your email and try again.';

export type CodeCheck = { ok: true; card: CardFound } | { ok: false; status: 404 | 429; error: string; retryAfterSec?: number };

/** The request-time Stripe calls for settling holds. */
export const requestStripe = { lookup: (pi: string) => lookupPaymentIntent(pi), cancel: (pi: string) => cancelPaymentIntent(pi), account: () => stripeAccount() };

/** `announce`: see lib/order-cancel.ts. */
export async function checkGiftCode(db: D1Database, req: Request, code: unknown, { announce = true }: { announce?: boolean } = {}): Promise<CodeCheck> {
  const ip = clientIp(req) ?? 'unknown';
  const r = await isRateLimited(db, 'giftMiss', ip);
  if (!r.allowed) return { ok: false, status: 429, error: 'Too many tries. Please wait a while and try again.', retryAfterSec: r.retryAfterSec };
  let card = await cardForCode(db, code);
  if (!card) {
    await checkRateLimit(db, 'giftMiss', ip);
    return { ok: false, status: 404, error: GIFT_NOT_FOUND };
  }
  const stale = await db
    .prepare(
      `SELECT 1 AS x FROM gift_card_moves h WHERE h.card_id = ? AND h.created_at < ? AND ${OPEN_HOLD_SQL} LIMIT 1`
    )
    .bind(card.id, toSql(new Date(Date.now() - STALE_HOLD_HOURS * 3_600_000)))
    .first()
    .catch(() => null);
  if (stale) {
    await settleHolds(db, requestStripe, { cardId: card.id, limit: 10, announce });
    card = (await cardForCode(db, code)) ?? card;
  }
  return { ok: true, card };
}
