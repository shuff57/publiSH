// Starting a gift card purchase or top-up from a request (app/api/gift-cards/buy, app/api/gift-cards/load), the same way
// for both: within the daily limits (lib/gift-cards.ts startPurchase), clearing unfinished forms when a limit is hit, and
// saving its payment with the Stripe account it was made in.
import { cancelGiftPurchase, getPurchase, settleUnpaidPurchases, startPurchase, type PurchaseInput } from '@/lib/gift-cards';
import { constantTimeEqual } from '@/lib/auth/hex';
import { giftBase, sendGiftMail } from '@/lib/gift-card-send';
import { cancelPaymentIntent, lookupPaymentIntent, missingMeansGone, stripeAccount } from '@/lib/stripe';
import { mailboxKey } from '@/lib/norm-email';
import { saleFee } from '@/lib/shop-fee';

/** The share on a started purchase, stored before Stripe is asked (0 without one). */
export async function giftShare(db: D1Database, purchaseId: number, amountCents: number, priorCents: number | null): Promise<number> {
  if (priorCents === null) return 0;
  const fee = saleFee(priorCents, amountCents, amountCents);
  await db.prepare('UPDATE gift_card_purchases SET fee_cents = ? WHERE id = ?').bind(fee, purchaseId).run();
  return fee;
}

/** An unpaid purchase this old may be settled with Stripe when a daily limit is hit (its buyer has had time to pay). */
export const UNFINISHED_MINUTES = 15;

/**
 * Starts a purchase (a top-up with `load`). When a limit is hit: unpaid forms count while they can be paid, so this
 * buyer's and the site's ones nobody finished (older than 15 minutes) are settled with Stripe first, and it is tried once
 * more. Null when a limit is still reached.
 */
export async function startPurchaseSettling(
  db: D1Database,
  input: PurchaseInput,
  load?: { cardId: number },
  fee?: { month: string }
): Promise<{ id: number; viewToken: string; feePriorCents: number | null } | null> {
  const started = await startPurchase(db, input, new Date(), load, fee);
  if (started) return started;
  const base = giftBase();
  if (!base) return null;
  const o = {
    base,
    lookup: (pi: string) => lookupPaymentIntent(pi),
    cancel: (pi: string) => cancelPaymentIntent(pi),
    account: () => stripeAccount(),
    before: new Date(Date.now() - UNFINISHED_MINUTES * 60_000),
  };
  // A small budget per request (each purchase is asked about at most every few minutes, so requests share the work).
  await settleUnpaidPurchases(db, sendGiftMail, { ...o, limit: 2, mailbox: mailboxKey(input.buyerEmail) });
  await settleUnpaidPurchases(db, sendGiftMail, { ...o, limit: 3 });
  return startPurchase(db, input, new Date(), load, fee);
}

/**
 * Saves a purchase's PaymentIntent with the Stripe account and mode it was made in (a later "no such payment" is trusted
 * only under the same one). If the purchase was stopped meanwhile (a newer form from the page replaced it), its payment can
 * never be recorded: it is cancelled, and false is returned so no form gets it.
 */
export async function savePurchasePayment(db: D1Database, purchaseId: number, paymentIntentId: string, brokerFee?: number): Promise<boolean> {
  const saved = await db
    .prepare(`UPDATE gift_card_purchases SET payment_intent_id = ?, stripe_account = ?, fee_cents = CASE WHEN fee_basis_cents IS NULL THEN NULL ELSE COALESCE(?, fee_cents) END WHERE id = ? AND status = 'pending_payment'`)
    .bind(paymentIntentId, await stripeAccount(), brokerFee ?? null, purchaseId)
    .run();
  if ((saved.meta?.changes ?? 0) === 1) return true;
  await cancelPaymentIntent(paymentIntentId).catch(() => false);
  return false;
}

const WAITING = ['requires_payment_method', 'requires_confirmation', 'requires_action'];

/**
 * This page's earlier purchase or top-up (`replaces`: its id and view token), replaced by a new one: stopped, but only
 * where Stripe confirms nothing was paid, so a retry never leaves the old one counting against the limits. True if it
 * stopped one (its place against the per-address start cap is then freed too).
 */
export async function dropEarlier(db: D1Database, raw: unknown): Promise<boolean> {
  const r = (raw && typeof raw === 'object' ? raw : {}) as { purchaseId?: unknown; viewToken?: unknown };
  if (!Number.isInteger(r.purchaseId) || typeof r.viewToken !== 'string') return false;
  const p = await getPurchase(db, r.purchaseId as number);
  if (!p || p.status !== 'pending_payment' || !p.view_token || !constantTimeEqual(p.view_token, r.viewToken)) return false;
  if (p.payment_intent_id) {
    const pi = await lookupPaymentIntent(p.payment_intent_id);
    // Stripe not knowing the payment means it's gone only under the account and mode it was made in (a key for another
    // account, or test instead of live, 404s too).
    if (pi === 'missing') {
      if (!(await missingMeansGone(p.stripe_account, () => stripeAccount()))) return false;
    } else if (!(pi && (pi.status === 'canceled' || (WAITING.includes(pi.status) && (await cancelPaymentIntent(p.payment_intent_id).catch(() => false)))))) return false;
  }
  return cancelGiftPurchase(db, p.id);
}
