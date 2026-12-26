// publiSH's share of a sale (lib/shop-fee.ts), at Stripe: giving it back when goods are refunded or a chargeback is lost,
// and ending unpaid checkouts when their reservation ends. Relative imports only: the Worker's scheduled job uses it.
//
// Giving the share back (owner, 2026-12-19; the split 2026-12-20): exactly the share on the goods refunded, a refund being
// split between goods, sales tax and shipping in proportion as Stripe Tax splits it (lib/shop-fee.ts refundedGoods). Made
// with Stripe's application-fee refunds (POST /v1/application_fees/{fee}/refunds with an exact amount, on the PLATFORM
// account: no Stripe-Account header), never refund_application_fee on the card refund: that rounds each refund on its own
// (so partial refunds can drift by a cent), and a dashboard refund or a lost chargeback never sets it. One rule
// whichever way the shop refunds: the Refund button, the first-order refund, a gift card purchase's refund, a refund made
// in the Stripe dashboard (charge.refunded) and a lost chargeback all end in settleShare, which works out the share due
// back from the sale's stored figures and Stripe's own cumulative refunds, and refunds only the difference. So:
//   - two paths settling the same sale at once can't both give it back: the refund's idempotency key is the fee and the
//     amount already refunded AT STRIPE when it was read, so the second gets Stripe's idempotency error (and is settled on
//     its next try, from the new figure);
//   - the shares of several partial refunds add up to the share on their total (rounded on the cumulative figure);
//   - never more than Stripe took (the fee's own amount caps it) or than is due.
import { cancelPendingOrder } from './order-cancel';
import { cancelGiftPurchase } from './gift-cards';
import { connectConfig } from './stripe-connect';
import { connectSeller } from './stripe-connect-store';
import { cancelPaymentIntent, fetchStripeShop, getStripeEnv, hasStripeKeys, lookupPaymentIntent, missingMeansGone, stripeAccount, stripeShopHeaders, STRIPE_CALL_TIMEOUT_MS } from './stripe';
import { feeMonth, goodsRefundedSql, RESERVATION_MINUTES, refundedGoods, shareDue, shopShareExempt } from './shop-fee';

const STRIPE_API = 'https://api.stripe.com/v1';

export type FeeSale = 'order' | 'purchase';

/**
 * One pricing decision for an order, gift card or top-up. A missing Connect seller
 * or a failed lookup must stop checkout before the sale is reserved. Otherwise a second lookup when creating the
 * payment could succeed and collect nothing. Remove at most one expired reservation within the checkout time budget.
 * `announce`: see lib/order-cancel.ts.
 */
export async function saleShareMonth(db: D1Database, opts: { announce?: boolean } = {}): Promise<{ month: string } | 'unavailable' | undefined> {
  if (!connectConfig()) return undefined;
  if (!hasStripeKeys() || !(await connectSeller(db).catch(() => null))?.account_id) return 'unavailable';
  if (shopShareExempt()) return undefined;
  await endStaleCheckoutsBriefly(db, opts);
  return { month: feeMonth() };
}

interface SaleRow {
  fee_cents: number | null;
  fee_basis_cents: number | null;
  /** What the card was charged for the sale (refunds are split in proportion to basis ÷ charge). */
  fee_charge_cents: number | null;
  fee_refunded_basis_cents: number | null;
  fee_refunded_cents: number | null;
  application_fee_id: string | null;
  pi: string | null;
  /** Orders: Stripe's part of refunds (dollars, cumulative; lib/refund-record.ts). */
  refunded_amount?: number | null;
  lost: number;
}

const load = (db: D1Database, sale: FeeSale, id: number) =>
  sale === 'order'
    ? db
        .prepare(
          `SELECT o.fee_cents, o.fee_basis_cents, o.fee_charge_cents, o.fee_refunded_basis_cents, o.fee_refunded_cents, o.application_fee_id,
                  o.stripe_payment_intent_id AS pi, o.refunded_amount,
                  EXISTS (SELECT 1 FROM stripe_connect_disputes d WHERE d.order_id = o.id AND d.status = 'lost') AS lost
             FROM orders o WHERE o.id = ?`
        )
        .bind(id)
        .first<SaleRow>()
    : db
        .prepare(
          `SELECT p.fee_cents, p.fee_basis_cents, p.fee_charge_cents, p.fee_refunded_basis_cents, p.fee_refunded_cents, p.application_fee_id,
                  p.payment_intent_id AS pi,
                  EXISTS (SELECT 1 FROM gift_card_disputes d WHERE d.purchase_id = p.id AND d.state = 'lost') AS lost
             FROM gift_card_purchases p WHERE p.id = ?`
        )
        .bind(id)
        .first<SaleRow>();

const table = (sale: FeeSale) => (sale === 'order' ? 'orders' : 'gift_card_purchases');

export interface ShareState {
  /** The share due back now (cumulative). */
  dueCents: number;
  /** The share given back so far (Stripe's figure once asked). */
  returnedCents: number;
}

/** Asks Stripe on the platform account (an application fee is the platform's), never on the shop's. */
async function platform(secretKey: string, path: string, init: { method?: 'GET' | 'POST'; body?: string; idempotencyKey?: string } = {}) {
  const res = await fetchStripeShop(`${STRIPE_API}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      ...await stripeShopHeaders(secretKey, null),
      ...(init.body !== undefined ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      ...(init.idempotencyKey ? { 'Idempotency-Key': init.idempotencyKey } : {}),
    },
    ...(init.body !== undefined ? { body: init.body } : {}),
    signal: AbortSignal.timeout(STRIPE_CALL_TIMEOUT_MS),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as { error?: { code?: string; type?: string } } | null;
    throw new Error(`Stripe application fee request failed (${res.status}, ${err?.error?.code ?? err?.error?.type ?? 'unknown'})`);
  }
  return res.json() as Promise<Record<string, unknown>>;
}

/**
 * The application fee Stripe made on a sale's payment (fee_...), from its charge (read on the shop's account), kept on the
 * sale. Null when the payment has none yet (not paid, or no fee).
 */
export async function rememberApplicationFee(db: D1Database, sale: FeeSale, id: number, secretKey = getStripeEnv().secretKey): Promise<string | null> {
  const row = await load(db, sale, id);
  if (!row || !(Number(row.fee_cents) > 0) || !row.pi || !secretKey) return row?.application_fee_id ?? null;
  if (row.application_fee_id) return row.application_fee_id;
  const res = await fetchStripeShop(`${STRIPE_API}/payment_intents/${encodeURIComponent(row.pi)}?expand[]=latest_charge`, {
    headers: await stripeShopHeaders(secretKey),
    signal: AbortSignal.timeout(STRIPE_CALL_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Stripe could not read the payment (${res.status})`);
  const pi = (await res.json()) as { latest_charge?: { application_fee?: string | { id?: string } | null } | string | null };
  const charge = typeof pi.latest_charge === 'object' ? pi.latest_charge : null;
  const fee = typeof charge?.application_fee === 'string' ? charge.application_fee : charge?.application_fee?.id ?? null;
  if (!fee) return null;
  await db.prepare(`UPDATE ${table(sale)} SET application_fee_id = ? WHERE id = ? AND application_fee_id IS NULL`).bind(fee, id).run();
  return fee;
}

/**
 * Brings a sale's share given back up to what is due: the share on the goods refunded so far (cardRefundedCents, when the
 * caller knows Stripe's cumulative figure; an order reads its own refunded_amount), or all of it once a chargeback is
 * lost. Also records the goods refunded, so the month's total is net of them for every sale priced afterwards. Throws when
 * Stripe couldn't be asked or refused (the caller's retry, the webhook's or the scheduled job's, settles it later); null
 * for a sale that carries no share.
 */
export async function settleShare(
  db: D1Database,
  sale: FeeSale,
  id: number,
  opts: { reason: string; cardRefundedCents?: number; secretKey?: string | null } = { reason: 'refund' }
): Promise<ShareState | null> {
  const row = await load(db, sale, id);
  const fee = Number(row?.fee_cents ?? 0);
  const basis = Number(row?.fee_basis_cents ?? 0);
  // The sale still counted towards its month when its incremental fee rounded to zero. Keep the net sales
  // correct even when there is no fee to refund. shareDue returns zero before any Stripe request below.
  if (!row || row.fee_cents == null || basis <= 0) return null;
  const lost = Number(row.lost) === 1;
  const known = Math.max(
    Number(row.fee_refunded_basis_cents ?? 0),
    refundedGoods(basis, row.fee_charge_cents, sale === 'order' ? Math.round(Number(row.refunded_amount ?? 0) * 100) : 0),
    refundedGoods(basis, row.fee_charge_cents, opts.cardRefundedCents ?? 0)
  );
  const goods = lost ? basis : Math.min(basis, known);
  if (goods > Number(row.fee_refunded_basis_cents ?? 0)) {
    await db
      .prepare(`UPDATE ${table(sale)} SET fee_refunded_basis_cents = MAX(COALESCE(fee_refunded_basis_cents, 0), ?) WHERE id = ?`)
      .bind(goods, id)
      .run();
  }
  const due = shareDue(fee, basis, goods, lost);
  const stored = Number(row.fee_refunded_cents ?? 0);
  if (due <= stored) return { dueCents: due, returnedCents: stored };
  const secretKey = opts.secretKey || connectConfig()?.secretKey || null;
  if (!secretKey) throw new Error('No Stripe Connect key to give the share back with');
  const feeId = await rememberApplicationFee(db, sale, id, secretKey);
  if (!feeId) throw new Error('Stripe has no application fee on this payment yet');
  const at = await platform(secretKey, `/application_fees/${encodeURIComponent(feeId)}`);
  const taken = Number(at.amount ?? 0);
  const before = Number(at.amount_refunded ?? 0);
  const target = Math.min(due, taken);
  // Refunds Stripe has that aren't recorded here (one made whose answer never came back): read from Stripe and recorded,
  // so the order page's sum of records is what really came back.
  const recorded = Number(
    (await db.prepare(`SELECT COALESCE(SUM(amount_cents), 0) AS c FROM shop_fee_refunds WHERE ${sale === 'order' ? 'order_id' : 'purchase_id'} = ?`).bind(id).first<{ c: number }>())?.c ?? 0
  );
  if (before > recorded) {
    const list = await platform(secretKey, `/application_fees/${encodeURIComponent(feeId)}/refunds?limit=100`);
    for (const r of (Array.isArray(list.data) ? list.data : []) as { id?: string; amount?: number; metadata?: Record<string, string> }[]) {
      if (!r.id || !(Number(r.amount) > 0)) continue;
      await db
        .prepare(
          `INSERT INTO shop_fee_refunds (refund_id, order_id, purchase_id, amount_cents, target_cents, reason) VALUES (?, ?, ?, ?, ?, 'found at Stripe')
           ON CONFLICT(refund_id) DO NOTHING`
        )
        .bind(r.id, sale === 'order' ? id : null, sale === 'purchase' ? id : null, Number(r.amount), Number(r.metadata?.share_due ?? 0) || Number(r.amount))
        .run();
    }
  }
  let after = before;
  if (target > before) {
    const amount = target - before;
    const body = new URLSearchParams({ amount: String(amount), [`metadata[${sale}]`]: String(id), 'metadata[share_due]': String(target) });
    const made = await platform(secretKey, `/application_fees/${encodeURIComponent(feeId)}/refunds`, {
      method: 'POST',
      body: body.toString(),
      // From the figure read: a second settle racing this one, which read the same figure, gets Stripe's idempotency error
      // instead of a second refund (even for another amount).
      idempotencyKey: `shop-fee-${feeId}-from-${before}`,
    });
    after = before + amount;
    await db
      .prepare(
        `INSERT INTO shop_fee_refunds (refund_id, order_id, purchase_id, amount_cents, target_cents, reason) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(refund_id) DO NOTHING`
      )
      .bind(String(made.id ?? `${feeId}-from-${before}`), sale === 'order' ? id : null, sale === 'purchase' ? id : null, amount, target, opts.reason)
      .run();
  }
  await db
    .prepare(`UPDATE ${table(sale)} SET fee_refunded_cents = MIN(?, MAX(COALESCE(fee_refunded_cents, 0), ?)) WHERE id = ?`)
    .bind(fee, after, id)
    .run();
  return { dueCents: due, returnedCents: Math.max(stored, Math.min(fee, after)) };
}

/**
 * The few stale checkouts a buyer's own request ends before its sale is priced: one, within INLINE_SWEEP_MS, so a slow
 * Stripe never holds up Pay. Pricing doesn't depend on it (an unended checkout still counts, the safe direction); the
 * scheduled job ends the rest, and one cut off here (cancelled at Stripe, order not yet) is finished by the next sweep.
 */
export const INLINE_SWEEP_MS = 2000;
export async function endStaleCheckoutsBriefly(db: D1Database, { announce }: { announce?: boolean } = {}): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    endStaleCheckouts(db, { limit: 1, announce }),
    new Promise<void>((resolve) => { timer = setTimeout(resolve, INLINE_SWEEP_MS); }),
  ]);
  clearTimeout(timer);
}

/** The order (or gift card purchase) a payment belongs to, for the webhook. */
export async function saleForPayment(db: D1Database, paymentIntentId: string): Promise<{ sale: FeeSale; id: number } | null> {
  const o = await db.prepare('SELECT id FROM orders WHERE stripe_payment_intent_id = ? AND fee_basis_cents > 0').bind(paymentIntentId).first<{ id: number }>();
  if (o) return { sale: 'order', id: o.id };
  const p = await db.prepare('SELECT id FROM gift_card_purchases WHERE payment_intent_id = ? AND fee_basis_cents > 0').bind(paymentIntentId).first<{ id: number }>();
  return p ? { sale: 'purchase', id: p.id } : null;
}

/**
 * The scheduled job: sales with a share still due back (a refund or a lost chargeback whose share Stripe couldn't be asked
 * for at the time), settled. Never throws.
 */
export async function settleShares(db: D1Database, secretKey: string, limit = 20): Promise<{ tried: number; failed: number }> {
  const out = { tried: 0, failed: 0 };
  // Reconcile the goods and the fee independently. A refund can lower the month's net sales without changing
  // the rounded share. A lost dispute may also arrive after the last cent of the fee was already returned.
  const goods = 'COALESCE(fee_refunded_basis_cents, 0)';
  const returned = 'COALESCE(fee_refunded_cents, 0)';
  const due = `MIN(fee_cents, (2 * fee_cents * MIN(fee_basis_cents, ${goods}) + fee_basis_cents) / (2 * fee_basis_cents))`;
  const incomplete = `(${goods} < fee_basis_cents OR ${returned} < fee_cents)`;
  const refunded = goodsRefundedSql('CAST(ROUND(COALESCE(refunded_amount, 0) * 100) AS INTEGER)');
  try {
    const { results: orders } = await db
      .prepare(
        `SELECT id FROM orders WHERE fee_basis_cents > 0 AND fee_cents IS NOT NULL
           AND (${goods} < ${refunded} OR ${returned} < ${due}
                OR (${incomplete} AND EXISTS (SELECT 1 FROM stripe_connect_disputes d WHERE d.order_id = orders.id AND d.status = 'lost')))
         ORDER BY id LIMIT ?`
      )
      .bind(limit)
      .all<{ id: number }>();
    const { results: purchases } = await db
      .prepare(
        `SELECT id FROM gift_card_purchases WHERE fee_basis_cents > 0 AND fee_cents IS NOT NULL
           AND (${returned} < ${due}
                OR (${incomplete} AND EXISTS (SELECT 1 FROM gift_card_disputes d WHERE d.purchase_id = gift_card_purchases.id AND d.state = 'lost')))
         ORDER BY id LIMIT ?`
      )
      .bind(limit)
      .all<{ id: number }>();
    for (const [sale, rows] of [['order', orders], ['purchase', purchases]] as const) {
      for (const r of rows ?? []) {
        out.tried++;
        await settleShare(db, sale, Number(r.id), { reason: 'retry', secretKey }).catch((err) => {
          out.failed++;
          console.error('[shop-fee] share not given back yet', { sale, id: r.id, err: err instanceof Error ? err.message : err });
        });
      }
    }
  } catch (err) {
    console.error('[shop-fee] settling shares failed', err instanceof Error ? err.message : err);
  }
  return out;
}

const PAYING = ['succeeded', 'processing', 'requires_capture'];

/**
 * Unpaid Connect checkouts end when their RESERVATION_MINUTES end. Their
 * PaymentIntent is cancelled at Stripe (on the shop's account: a direct charge), then the order is cancelled the way any
 * stopped checkout is (lib/order-cancel.ts: its stock and gift card hold given back), which gives its place in the month
 * back. Only once Stripe confirms the cancel (or that the payment is gone under the account it was made in): a payment
 * going through is left for the webhook to mark paid, and a cancelled PaymentIntent can't be paid afterwards. Use the
 * recorded Stripe account to find exempt checkouts, whose fee fields are empty.
 * Never throws.
 */
export async function endStaleCheckouts(
  db: D1Database,
  o: { limit?: number; secretKey?: string | null; lookup?: typeof lookupPaymentIntent; cancel?: typeof cancelPaymentIntent; announce?: boolean } = {}
): Promise<{ orders: number; purchases: number }> {
  const out = { orders: 0, purchases: 0 };
  const key = o.secretKey ?? getStripeEnv().secretKey;
  const lookup = o.lookup ?? lookupPaymentIntent;
  const cancel = o.cancel ?? cancelPaymentIntent;
  const ended = async (pi: string | null, recorded: string | null) => {
    if (!pi) return true;
    const p = await lookup(pi, key).catch(() => null);
    if (p === 'missing') return missingMeansGone(recorded, () => stripeAccount(key));
    if (!p || PAYING.includes(p.status)) return false;
    return p.status === 'canceled' || (await cancel(pi, key).catch(() => false));
  };
  const cutoff = `datetime('now', '-${RESERVATION_MINUTES} minutes')`;
  try {
    const account = key ? await stripeAccount(key) : null;
    // Check the least recently attempted checkouts first, even when Stripe keeps some in processing.
    const checkedAt = Date.now();
    const { results: orders } = await db.prepare(
      `UPDATE orders SET connect_checkout_checked_at = ?
       WHERE id IN (
         SELECT id FROM orders
         WHERE status = 'pending_payment' AND (connect_checkout = 1 OR fee_basis_cents IS NOT NULL OR stripe_account = ?)
           AND (stripe_payment_intent_id IS NULL OR stripe_account = ?)
           AND created_at < ${cutoff} ORDER BY connect_checkout_checked_at, id LIMIT ?
       ) RETURNING id, stripe_payment_intent_id AS pi, stripe_account AS acct`
    ).bind(checkedAt, account, account, o.limit ?? 20).all<{ id: number; pi: string | null; acct: string | null }>();
    for (const r of orders ?? []) {
      if ((await ended(r.pi, r.acct)) && (await cancelPendingOrder(db, r.id, { announce: o.announce }))) out.orders++;
    }
    const { results: purchases } = await db.prepare(
      `UPDATE gift_card_purchases SET connect_checkout_checked_at = ?
       WHERE id IN (
         SELECT id FROM gift_card_purchases
         WHERE status = 'pending_payment' AND (connect_checkout = 1 OR fee_basis_cents IS NOT NULL OR stripe_account = ?)
           AND (payment_intent_id IS NULL OR stripe_account = ?)
           AND created_at < ${cutoff} ORDER BY connect_checkout_checked_at, id LIMIT ?
       ) RETURNING id, payment_intent_id AS pi, stripe_account AS acct`
    ).bind(checkedAt, account, account, o.limit ?? 20).all<{ id: number; pi: string | null; acct: string | null }>();
    for (const r of purchases ?? []) {
      if ((await ended(r.pi, r.acct)) && (await cancelGiftPurchase(db, r.id))) out.purchases++;
    }
  } catch (err) {
    console.error('[shop-fee] ending stale checkouts failed', err instanceof Error ? err.message : err);
  }
  return out;
}
