// The first-order discount, paid (customer tools 8, PR C; owner 2026-12-13): refunded right after paying, never decided
// before (the amount would tell anyone typing an email whether that address has bought). At Pay the order keeps what the
// rule would give back (orders.first_order_offer_cents, lib/checkout/first-order.ts); once it is paid, it is claimed if
// it is the mailbox's first paid order, and the refund is paid the way the order was paid (a gift card's share back on
// the card, the rest to the bank card), with the same figures on every try:
//   - one person is one MAILBOX (owner: Gmail's dots, +tags and googlemail.com are one inbox; lib/norm-email.ts), for the
//     claim and for the earlier orders it looks for, old ones included (worked out in the query, nothing stored);
//   - the claim (first_order_claims, one per mailbox, kept as a keyed fingerprint, never the address; without a usable
//     key nothing is claimed) is made once, with the amount and its split, and never past the rule's uses (owner: a
//     strict limit, checked in the same statement);
//   - Stripe's refund has a fixed idempotency key and carries the order in its metadata, so a retry after Stripe's key
//     has expired (24 hours) finds it instead of refunding again;
//   - the gift card's share is keyed (lib/gift-redeem.ts refundToCard), so it goes back once;
//   - if the owner refunded the order by hand before a waiting claim was paid, and less is left than the claim, it is
//     closed as superseded rather than paid past what was paid.
// Any order ever paid counts as having ordered, refunded ones too (owner). An order that turns out to get nothing (not
// the mailbox's first, no address, nothing left, the uses spent) is marked checked, so it is looked at once. A claim still
// waiting is tried again where the order is looked at (the owner's order page, the buyer's confirmation page; at most
// every 10 minutes) and by the daily job for 60 days, which only a Worker with the daily trigger runs (4U3D production).
import { cardRefunded, cardRefundedBefore, chargeHold, orderGift, refundToCard, splitRefund } from './gift-redeem';
import { createRefund, listRefunds } from './stripe';
import { reverseTaxForRefund } from './tax';
import { settleShare } from './shop-fee-return';
import { authSecret, hmacHex, labelledKey } from './email-suppression';
import { mailboxKey, mailboxSql } from './norm-email';
import type { FirstOrderPaid } from './checkout/first-order';

const cents = (dollars: number | null | undefined) => Math.round((dollars ?? 0) * 100);
const CARD_KEY = 'first-order';
const stripeKey = (orderId: number) => `first-order-${orderId}`;
const LABEL = 'first-order-claim:v1:';
/** Tries from page views come at most this often (each one asks Stripe). */
const GAP_MINUTES = 10;

interface OrderRow {
  id: number;
  status: string;
  paid_at: string | null;
  email: string | null;
  first_order_rule_id: number | null;
  first_order_offer_cents: number | null;
  first_order_checked_at: string | null;
  total_amount: number;
  refunded_amount: number | null;
  card_refunded_amount: number | null;
  stripe_payment_intent_id: string | null;
  /** publiSH's share of the sale (migration 0133): a refund gives back the share on the goods refunded. */
  fee_cents: number | null;
}

type ClaimState = 'pending' | 'done' | 'superseded';
interface ClaimRow {
  order_id: number;
  refund_cents: number;
  card_cents: number;
  state: ClaimState;
  /** Tried in the last GAP_MINUTES. */
  recent: number;
}

/** A refund Stripe gave up on (nothing went back). */
const refundFailed = (status: string) => status === 'failed' || status === 'canceled';

/** Ever paid: marked paid, or (before paid_at was kept) in a status only a paid order reaches. */
const EVER_PAID = (o: string) => `(${o}.paid_at IS NOT NULL OR ${o}.status NOT IN ('pending_payment', 'cancelled'))`;

export interface SettleOptions {
  /** The cron's Stripe key (no request to read it from). */
  secretKey?: string | null;
  /** The cron's AUTH_SECRET, for the claim's fingerprint (no request to read it from). */
  authSecret?: string;
  /** Try a waiting claim even if it was tried in the last few minutes (the daily job). */
  retryNow?: boolean;
}

/** The claim's key for a mailbox: a keyed fingerprint of its own label; null without a usable key (nothing is claimed). */
export async function claimKey(email: string, secret?: string): Promise<string | null> {
  const key = await labelledKey(LABEL, secret ?? authSecret());
  return key ? `fp:${await hmacHex(key, mailboxKey(email))}` : null;
}

const checked = (db: D1Database, orderId: number) =>
  db.prepare('UPDATE orders SET first_order_checked_at = CURRENT_TIMESTAMP WHERE id = ? AND first_order_checked_at IS NULL').bind(orderId).run();

/**
 * Claims and pays an order's first-order refund, if it has one and is its mailbox's first paid order. Safe to call any
 * number of times, from several places at once: returns what the order gets back (paid or on its way), or null.
 */
export async function settleFirstOrder(db: D1Database, orderId: number, opts: SettleOptions = {}): Promise<FirstOrderPaid | null> {
  const o = await db
    .prepare(
      `SELECT o.id, o.status, o.paid_at, lower(trim(c.email)) AS email, o.first_order_rule_id, o.first_order_offer_cents, o.first_order_checked_at, o.total_amount,
              o.refunded_amount, o.card_refunded_amount, o.stripe_payment_intent_id, o.fee_cents
         FROM orders o LEFT JOIN customers c ON c.id = o.customer_id WHERE o.id = ?`
    )
    .bind(orderId)
    .first<OrderRow>();
  if (!o || !o.paid_at || !(Number(o.first_order_offer_cents) > 0) || o.first_order_checked_at) return null;

  let claim = await claimOf(db, orderId);
  if (!claim) {
    if (!o.email) {
      await checked(db, orderId);
      return null;
    }
    // Never the address: without a key to fingerprint it, nothing is claimed (tried again once the key is there).
    const key = await claimKey(o.email, opts.authSecret);
    if (!key) {
      console.error('[first-order] AUTH_SECRET is missing or short: first-order refunds wait');
      return null;
    }
    // A gift card part still only held: charged first, as a refund does (lib/admin-orders.ts); still held, a later try.
    let g = await orderGift(db, orderId);
    if (g?.state === 'held') {
      await chargeHold(db, orderId);
      g = await orderGift(db, orderId);
      if (g?.state === 'held') return null;
    }
    const giftPaid = g?.state === 'charged' ? g.cents : 0;
    const total = cents(o.total_amount);
    const stripeBefore = cents(o.refunded_amount);
    const cardBefore = cents(o.card_refunded_amount);
    const amount = Math.min(Number(o.first_order_offer_cents), total - stripeBefore - cardBefore);
    if (amount <= 0) {
      await checked(db, orderId);
      return null;
    }
    const split = splitRefund(amount, { card: Math.max(0, giftPaid - cardBefore), stripe: Math.max(0, total - giftPaid - stripeBefore) });
    // The first paid order for this mailbox: no other order of the mailbox ever paid before it (by when it was paid; the
    // lower id on the same second); the claim's key (one per mailbox) settles two at the same moment and outlives a
    // deleted account; and never past the rule's uses (superseded claims don't count), in the same statement.
    await db
      .prepare(
        `INSERT INTO first_order_claims (email, order_id, rule_id, refund_cents, card_cents, state)
         SELECT ?, ?, ?, ?, ?, 'pending'
          WHERE NOT EXISTS (
            SELECT 1 FROM orders x JOIN customers cx ON cx.id = x.customer_id
             WHERE ${mailboxSql('cx.email')} = ? AND x.id <> ? AND ${EVER_PAID('x')}
               AND (x.paid_at IS NULL OR x.paid_at < ? OR (x.paid_at = ? AND x.id < ?)))
            AND ((SELECT a.max_uses FROM auto_discounts a WHERE a.id = ?) IS NULL
                 OR (SELECT COUNT(*) FROM first_order_claims f WHERE f.rule_id = ? AND f.state <> 'superseded')
                    < (SELECT a.max_uses FROM auto_discounts a WHERE a.id = ?))
         ON CONFLICT DO NOTHING`
      )
      .bind(key, orderId, o.first_order_rule_id, split.card + split.stripe, split.card, mailboxKey(o.email), orderId, o.paid_at, o.paid_at, orderId, o.first_order_rule_id, o.first_order_rule_id, o.first_order_rule_id)
      .run();
    claim = await claimOf(db, orderId);
    if (!claim) {
      // Not its mailbox's first paid order, or the rule's uses are spent: nothing, ever.
      await checked(db, orderId);
      return null;
    }
  }
  if (claim.state === 'pending' && (opts.retryNow || !claim.recent)) claim = (await payClaim(db, o, claim, opts)) ?? claim;
  if (claim.state === 'superseded') return null;
  const g = claim.card_cents > 0 ? await orderGift(db, orderId) : null;
  return { cents: claim.refund_cents, giftCents: claim.card_cents, giftLast4: g?.last4 ?? null, pending: claim.state === 'pending' };
}

const claimOf = (db: D1Database, orderId: number) =>
  db
    .prepare(
      `SELECT order_id, refund_cents, card_cents, state,
              CASE WHEN last_tried_at IS NOT NULL AND last_tried_at > datetime('now', '-${GAP_MINUTES} minutes') THEN 1 ELSE 0 END AS recent
         FROM first_order_claims WHERE order_id = ?`
    )
    .bind(orderId)
    .first<ClaimRow>();

async function payClaim(db: D1Database, o: OrderRow, claim: ClaimRow, opts: SettleOptions): Promise<ClaimRow | null> {
  const stripePart = claim.refund_cents - claim.card_cents;
  await db.prepare('UPDATE first_order_claims SET last_tried_at = CURRENT_TIMESTAMP, tries = tries + 1 WHERE order_id = ?').bind(o.id).run();
  try {
    // The PaymentIntent's refunds so far: ours if an earlier try made it but its save failed (Stripe's idempotency key
    // lasts 24 hours; this doesn't expire), and the order's true Stripe figure.
    const all = stripePart > 0 && o.stripe_payment_intent_id
      ? await listRefunds(o.stripe_payment_intent_id, opts.secretKey || undefined)
      : [];
    if (all === 'refused') throw new Error('Stripe would not let this site read the payment’s refunds');
    if (!all) throw new Error('Could not check the payment’s refunds in Stripe');
    const listed = all.filter((r) => !refundFailed(r.status));
    // Ours, whatever became of it. One Stripe made and then failed stays waiting, for the owner: the same key would only
    // replay Stripe's first answer (a success), never a new refund.
    const ours = all.find((r) => r.metadata?.first_order === String(o.id));
    if (ours && refundFailed(ours.status)) throw new Error(`Stripe reports this refund ${ours.status}: refund it by hand`);
    const earlier = ours;
    // Refunded by hand meanwhile, and less left on a side than this claim's part of it: never paid past what was paid.
    // (The parts are fixed: Stripe refuses the same key with another amount.) A part already made doesn't count.
    const g = await orderGift(db, o.id);
    const giftPaid = g?.state === 'charged' ? g.cents : 0;
    const stripeLeft = cents(o.total_amount) - giftPaid - Math.max(cents(o.refunded_amount), listed.reduce((s, r) => s + r.amount, 0));
    const cardLeft = giftPaid - (await cardRefundedBefore(db, o.id, CARD_KEY));
    if ((!earlier && stripePart > stripeLeft) || (claim.card_cents > 0 && claim.card_cents > cardLeft)) {
      await db
        .prepare(`UPDATE first_order_claims SET state = 'superseded', last_error = ? WHERE order_id = ? AND state = 'pending'`)
        .bind('The order was refunded by hand before this could be paid.', o.id)
        .run();
      await checked(db, o.id);
      return claimOf(db, o.id);
    }
    let refundId: string | null = earlier?.id ?? null;
    if (stripePart > 0 && !earlier) {
      if (!o.stripe_payment_intent_id) throw new Error('no PaymentIntent on the order');
      const made = await createRefund({
        paymentIntentId: o.stripe_payment_intent_id,
        amountCents: stripePart,
        idempotencyKey: stripeKey(o.id),
        metadata: { first_order: String(o.id) },
        secretKey: opts.secretKey,
      });
      // Refused outright: nothing went back; it stays waiting, with the reason for the owner.
      if (refundFailed(made.status)) throw new Error(`Stripe reports this refund ${made.status}: refund it by hand`);
      refundId = made.id;
    }
    // Keyed: back on the card once, however many tries.
    if (claim.card_cents > 0) await refundToCard(db, o.id, claim.card_cents, CARD_KEY);
    // The order's refunded figures as they now truly stand (the owner may have refunded while this waited): Stripe's
    // from its own list (ours included), the gift card's from its ledger. MAX, like the admin refund and the
    // charge.refunded webhook, so nothing moves them backwards.
    const stripeNow = stripePart > 0 ? Math.max(listed.reduce((s, r) => s + r.amount, 0), cents(o.refunded_amount)) + (earlier ? 0 : stripePart) : cents(o.refunded_amount);
    const cardNow = claim.card_cents > 0 ? await cardRefunded(db, o.id) : cents(o.card_refunded_amount);
    await db
      .prepare(
        `UPDATE orders SET refunded_amount = MAX(COALESCE(refunded_amount, 0), ?), card_refunded_amount = MAX(COALESCE(card_refunded_amount, 0), ?),
                updated_at = CURRENT_TIMESTAMP WHERE id = ?`
      )
      .bind(stripeNow / 100, cardNow / 100, o.id)
      .run();
    const done = await db
      .prepare(`UPDATE first_order_claims SET state = 'done', stripe_refund_id = ?, refunded_at = CURRENT_TIMESTAMP, last_error = NULL WHERE order_id = ? AND state = 'pending'`)
      .bind(refundId, o.id)
      .run();
    // The tax given back, once (only the try that closed the claim), under its own key: never one an admin refund uses.
    if (done.meta.changes === 1) await reverseTaxForRefund(db, o.id, claim.refund_cents, 0, opts.secretKey, 'first-order');
    // A discount given back after paying lowers what the shop sold for: publiSH's share on the goods the card got back
    // comes back exactly (lib/shop-fee-return.ts). Not yet (Stripe couldn't be asked): the webhook and the scheduled job
    // try again; the claim is paid either way.
    if (o.fee_cents != null && stripePart > 0) {
      await settleShare(db, 'order', o.id, { reason: 'first-order', secretKey: opts.secretKey }).catch((err) =>
        console.error('[first-order] share not given back yet', { orderId: o.id, err: err instanceof Error ? err.message : err })
      );
    }
  } catch (err) {
    const message = err instanceof Error ? err.message.slice(0, 300) : 'error';
    console.error('[first-order] refund not paid yet', { orderId: o.id, err: message });
    await db.prepare('UPDATE first_order_claims SET last_error = ? WHERE order_id = ?').bind(message, o.id).run().catch(() => {});
  }
  return claimOf(db, o.id);
}

/**
 * The daily job: paid orders with a first-order offer not looked at to the end yet (their gift card part was still held,
 * or no key yet), and claims not paid yet (Stripe or the save failed), for 60 days. Each is settled as above.
 */
export async function settleFirstOrders(db: D1Database, opts: SettleOptions = {}): Promise<{ tried: number }> {
  const { results } = await db
    .prepare(
      `SELECT o.id FROM orders o
        WHERE o.first_order_offer_cents > 0 AND o.paid_at IS NOT NULL AND o.first_order_checked_at IS NULL
          AND (NOT EXISTS (SELECT 1 FROM first_order_claims f WHERE f.order_id = o.id)
               OR EXISTS (SELECT 1 FROM first_order_claims f WHERE f.order_id = o.id AND f.state = 'pending'))
          AND o.paid_at > datetime('now', '-60 days')
        ORDER BY o.id LIMIT 50`
    )
    .all<{ id: number }>()
    .catch(() => ({ results: [] as { id: number }[] }));
  let tried = 0;
  for (const r of results ?? []) {
    tried++;
    await settleFirstOrder(db, Number(r.id), { ...opts, retryNow: true }).catch((err) =>
      console.error('[first-order] settle failed', { orderId: r.id, err: err instanceof Error ? err.message : err })
    );
  }
  return { tried };
}

/** The order's first-order refund for the confirmation page and the owner's order page, or null. */
export async function firstOrderClaim(db: D1Database, orderId: number): Promise<{ cents: number; giftCents: number; state: ClaimState; lastError: string | null; refundedAt: string | null } | null> {
  const r = await db
    .prepare('SELECT refund_cents, card_cents, state, last_error, refunded_at FROM first_order_claims WHERE order_id = ?')
    .bind(orderId)
    .first<{ refund_cents: number; card_cents: number; state: ClaimState; last_error: string | null; refunded_at: string | null }>()
    .catch(() => null);
  return r ? { cents: r.refund_cents, giftCents: r.card_cents, state: r.state, lastError: r.last_error, refundedAt: r.refunded_at } : null;
}
