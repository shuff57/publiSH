// Settling gift card holds (lib/gift-redeem.ts) that have waited too long: a hold keeps the holder's money from them, so
// an order (or class booking) still holding a card after STALE_HOLD_HOURS is settled with Stripe. Used by the daily job
// AND lazily, where a card is used or looked at (checking a code, checkout, Admin → Gift cards): most client Workers
// have no daily trigger (scripts/new-site.mjs), and a declined card plus a closed tab must never strand a card.
// - Still waiting for payment: gone (cancelled at Stripe, or no such payment under a key known to be good) or cancelled
//   now with Stripe's confirmation → the order is cancelled, which gives back its stock and its hold. Paid or paying
//   (succeeded, processing, requires_capture) → left for the webhook (or the success page) to mark paid.
// - Already paid (a charge that failed to land) → charged now. Cancelled (a release that failed to land), or gone → the
//   hold is given back.
// Relative imports only (custom-worker.js).
import { cancelPendingOrder } from './order-cancel';
import { cancelPendingBooking } from './class-payments';
import { chargeHold, OPEN_HOLD_SQL, releaseHold } from './gift-redeem';
import { toSql } from './zoned-time';
import { missingMeansGone } from './stripe';

export const STALE_HOLD_HOURS = 2;
const WAITING = ['requires_payment_method', 'requires_confirmation', 'requires_action'];

export interface SettleStripe {
  lookup: (pi: string) => Promise<{ status: string } | 'missing' | null>;
  cancel: (pi: string) => Promise<boolean>;
  /** The current key's Stripe account and mode (lib/stripe.ts stripeAccount): a 404 means "gone" only when it is the one the payment was made under. */
  account?: () => Promise<string | null>;
}

type Hold = { order_id: number | null; booking_id: number | null; created_at: string };

/** A buyer part-way through 3-D Secure (requires_action) is left this long before the payment is stopped. */
export const ACTION_GRACE_HOURS = 24;

/**
 * Settles stale holds: on one card (where a card is used), or the oldest across the site (the daily job, Admin → Gift
 * cards), at most `limit`. `olderThanHours` 0 settles every hold on the card now (Admin → Gift cards, Release hold): a
 * payment going through is still left alone, and Stripe not knowing a payment counts as gone (`missingIsGone`). Never
 * throws. `announce`: see lib/order-cancel.ts.
 */
export async function settleHolds(
  db: D1Database,
  stripe: SettleStripe,
  o: { cardId?: number; now?: Date; limit?: number; olderThanHours?: number; missingIsGone?: boolean; announce?: boolean } = {}
): Promise<{ orders: number; bookings: number; freed: number; charged: number }> {
  const now = o.now ?? new Date();
  const hours = o.olderThanHours ?? STALE_HOLD_HOURS;
  const out = { orders: 0, bookings: 0, freed: 0, charged: 0 };
  const holds =
    (
      await db
        .prepare(
          `SELECT h.order_id, h.booking_id, h.created_at FROM gift_card_moves h
            WHERE h.created_at ${hours > 0 ? '<' : '<='} ? ${o.cardId ? 'AND h.card_id = ?' : ''} AND ${OPEN_HOLD_SQL}
            ORDER BY h.id LIMIT ?`
        )
        .bind(...[toSql(new Date(now.getTime() - hours * 3_600_000)), ...(o.cardId ? [o.cardId] : []), o.limit ?? 100])
        .all<Hold>()
        .catch(() => ({ results: [] as Hold[] }))
    ).results ?? [];
  let current: Promise<string | null> | null = null;
  const account = () => (current ??= stripe.account ? stripe.account().catch(() => null) : Promise.resolve(null));
  const actionGraceEnds = toSql(new Date(now.getTime() - ACTION_GRACE_HOURS * 3_600_000));
  /**
   * Its payment is gone (or now cancelled, Stripe confirming). A paid or paying one never is; a 404 counts only under the
   * account and mode it was made in; a buyer in the middle of 3-D Secure gets a day.
   */
  const gone = async (pi: string | null, recorded: string | null, heldAt: string) => {
    if (!pi) return true;
    const p = await stripe.lookup(pi).catch(() => null);
    // Release hold (a person deciding, in Admin → Gift cards) takes Stripe's "no such payment" as it is.
    if (p === 'missing') return o.missingIsGone === true || missingMeansGone(recorded, account);
    if (p?.status === 'canceled') return true;
    if (p?.status === 'requires_action' && heldAt > actionGraceEnds) return false;
    return p && WAITING.includes(p.status) ? stripe.cancel(pi).catch(() => false) : false;
  };
  for (const h of holds) {
    if (h.order_id) {
      out.orders++;
      const row = await db
        .prepare('SELECT status, stripe_payment_intent_id AS pi, stripe_account AS acct FROM orders WHERE id = ?')
        .bind(h.order_id)
        .first<{ status: string; pi: string | null; acct: string | null }>();
      if (!row || row.status === 'cancelled') {
        await releaseHold(db, h.order_id);
        out.freed++;
      } else if (row.status === 'pending_payment') {
        if ((await gone(row.pi, row.acct, h.created_at)) && (await cancelPendingOrder(db, h.order_id, { announce: o.announce }).catch(() => false))) out.freed++;
      } else {
        await chargeHold(db, h.order_id);
        out.charged++;
      }
    } else if (h.booking_id) {
      out.bookings++;
      const row = await db
        .prepare('SELECT status, payment_intent_id AS pi, stripe_account AS acct FROM bookings WHERE id = ?')
        .bind(h.booking_id)
        .first<{ status: string; pi: string | null; acct: string | null }>();
      if (!row || row.status === 'cancelled') {
        await releaseHold(db, { bookingId: h.booking_id });
        out.freed++;
      } else if (row.status === 'pending_payment') {
        if ((await gone(row.pi, row.acct, h.created_at)) && (await cancelPendingBooking(db, h.booking_id).catch(() => false))) {
          await releaseHold(db, { bookingId: h.booking_id });
          out.freed++;
        }
      } else {
        await chargeHold(db, { bookingId: h.booking_id });
        out.charged++;
      }
    }
  }
  return out;
}

/** The daily job's sweep: the oldest stale holds across the site. */
export const sweepGiftHolds = (db: D1Database, stripe: SettleStripe, now?: Date) => settleHolds(db, stripe, { now, limit: 100 });
