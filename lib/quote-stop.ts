// Stopping a quote's pending payments (lib/quotes.ts), safely: an order is set cancelled only once Stripe confirms its
// PaymentIntent is cancelled, and only if the order still holds what was read (no payment saved on it meanwhile). One
// that went through (or is going through) is left alone, so it is marked paid and never charged twice unflagged; one
// Stripe couldn't be asked about stays pending and is tried again by the daily job (sweepQuotePayments). Relative imports
// only: the daily job (custom-worker.js) uses it.
import { cancelPaymentIntent, getStripeEnv, lookupPaymentIntent, missingMeansGone, stripeAccount } from './stripe';
import { recordTaxTransaction } from './tax';
import { toSql } from './zoned-time';

/** 'stopped': nothing pending is left. 'paying': a payment went through or is going through. 'unknown': Stripe couldn't be asked, the cancel failed, or another request is still making its payment (left pending, tried again later). */
export type StopResult = 'stopped' | 'paying' | 'unknown';

/** PaymentIntent states that have taken (or are taking) the money: never cancel these. */
export const PAYING = ['succeeded', 'processing', 'requires_capture'];

/** An order this young with no payment saved yet may belong to a pay request still making it: never cancelled under it. */
export const MAKING_SECONDS = 180;

const RANK: Record<StopResult, number> = { stopped: 0, unknown: 1, paying: 2 };

type Pending = { id: number; pi: string | null; created_at: string | null; acct: string | null };

/**
 * Cancels every pending payment for a quote where Stripe confirms it; reports the worst it found. Quote orders hold no
 * stock. `onPaid` is told of a payment Stripe shows succeeded (the daily job records it; a pay request leaves it to the
 * webhook and answers "already going through").
 */
export async function stopQuotePayments(
  db: D1Database,
  quoteId: number,
  secretKey = getStripeEnv().secretKey,
  now = new Date(),
  onPaid?: (orderId: number) => Promise<void>
): Promise<StopResult> {
  const pending =
    (await db.prepare(`SELECT id, stripe_payment_intent_id AS pi, created_at, stripe_account AS acct FROM orders WHERE quote_id = ? AND status = 'pending_payment'`).bind(quoteId).all<Pending>()).results ?? [];
  let result: StopResult = 'stopped';
  const worse = (r: StopResult) => {
    if (RANK[r] > RANK[result]) result = r;
  };
  // The cancel acts only on what was read: still waiting, and still with the same payment (or still none).
  const cancel = async (o: Pending) => {
    const r = await db
      .prepare(`UPDATE orders SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending_payment' AND stripe_payment_intent_id IS ?`)
      .bind(o.id, o.pi)
      .run();
    if ((r.meta?.changes ?? 0) !== 1) worse('unknown');
  };
  for (const o of pending) {
    if (!o.pi) {
      // No payment saved yet: a pay request may still be making it. Only an old one is left over from a request that
      // failed, and with the cancel bound to "still none" a payment saved meanwhile is never orphaned.
      const young = !o.created_at || o.created_at > toSql(new Date(now.getTime() - MAKING_SECONDS * 1000));
      if (young) worse('unknown');
      else await cancel(o);
      continue;
    }
    // A payment exists, but no key to ask Stripe with: it can't be known to be stopped.
    if (!secretKey) {
      worse('unknown');
      continue;
    }
    const pi = await lookupPaymentIntent(o.pi, secretKey).catch(() => null);
    // Stripe has no such payment (keys rotated, test to live): it can never be paid, so the order bound to it goes. Only a
    // confirmed 404 under the account and mode the payment was made in (a key for another account, or test instead of
    // live, 404s too); not being able to ask is 'unknown'.
    if (pi === 'missing') {
      if (await missingMeansGone(o.acct, () => stripeAccount(secretKey))) await cancel(o);
      else worse('unknown');
      continue;
    }
    if (!pi) {
      worse('unknown');
      continue;
    }
    if (PAYING.includes(pi.status)) {
      worse('paying');
      if (pi.status === 'succeeded' && pi.metadata?.orderId === String(o.id) && onPaid) await onPaid(o.id).catch(() => {});
      continue;
    }
    if (pi.status !== 'canceled' && !(await cancelPaymentIntent(o.pi, secretKey).catch(() => false))) {
      worse('unknown');
      continue;
    }
    await cancel(o);
  }
  return result;
}

/**
 * A quote order was paid: the quote is paid, with its order. If the quote was already paid by another order, this one is
 * recorded as its second payment (the admin shows "paid twice: refund one"). Shared by markOrderPaid (lib/payments.ts)
 * and the daily job. Never throws (a database without 0106 has no quotes).
 */
export async function markQuotePaid(db: D1Database, orderId: number): Promise<void> {
  try {
    const first = await db
      .prepare(`UPDATE quotes SET status = 'paid', paid_at = CURRENT_TIMESTAMP, order_id = ? WHERE id = (SELECT quote_id FROM orders WHERE id = ?) AND status <> 'paid'`)
      .bind(orderId, orderId)
      .run();
    if ((first.meta?.changes ?? 0) > 0) return;
    const twice = await db
      .prepare(`UPDATE quotes SET also_paid_order_id = ? WHERE id = (SELECT quote_id FROM orders WHERE id = ?) AND status = 'paid' AND order_id IS NOT NULL AND order_id <> ?`)
      .bind(orderId, orderId, orderId)
      .run();
    if ((twice.meta?.changes ?? 0) > 0) console.error('[payments] a quote was paid twice', { orderId });
  } catch (err) {
    console.error('[payments] quote not marked paid', { orderId, err: err instanceof Error ? err.message : err });
  }
}

/**
 * The daily job's record of a payment Stripe shows succeeded whose webhook never came: the order is paid and the quote
 * marked (paid after it was cancelled or expired, so the admin is told), and its sales tax recorded with Stripe as
 * markOrderPaid would. No emails from here: the admin sees the order.
 */
async function recordFoundPayment(db: D1Database, orderId: number, secretKey?: string | null): Promise<void> {
  const r = await db
    .prepare(`UPDATE orders SET status = 'pending', paid_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending_payment' AND quote_id IS NOT NULL`)
    .bind(orderId)
    .run();
  if ((r.meta?.changes ?? 0) !== 1) return;
  console.error('[quotes] a payment the webhook never recorded was found by the daily job', { orderId });
  await markQuotePaid(db, orderId);
  try {
    const t = await db.prepare('SELECT tax_calculation_id FROM orders WHERE id = ?').bind(orderId).first<{ tax_calculation_id: string | null }>();
    if (t?.tax_calculation_id) {
      const txId = await recordTaxTransaction(t.tax_calculation_id, orderId, secretKey);
      await db.prepare('UPDATE orders SET tax_transaction_id = ? WHERE id = ?').bind(txId, orderId).run();
    }
  } catch (err) {
    console.error('[quotes] tax transaction failed', { orderId, err: err instanceof Error ? err.message : err });
  }
}

/** A quote the daily job couldn't settle is tried again the next day, not on every run, so a few stuck ones never block the rest. */
export const RETRY_HOURS = 20;

/**
 * The daily job: pending payments for quotes that can no longer be paid (cancelled, or past their date) are stopped,
 * including any whose cancel failed before; a payment found to have gone through is recorded. Oldest tries first, at
 * most 100 quotes a run. Never throws (a site without migration 0106 has nothing to do).
 */
export async function sweepQuotePayments(db: D1Database, secretKey?: string | null, now = new Date()): Promise<{ quotes: number; left: number }> {
  const rows =
    (
      await db
        .prepare(
          `SELECT DISTINCT q.id AS id, q.stop_tried_at FROM orders o JOIN quotes q ON q.id = o.quote_id
            WHERE o.status = 'pending_payment' AND (q.status <> 'open' OR q.expires_at <= ?) AND (q.stop_tried_at IS NULL OR q.stop_tried_at <= ?)
            ORDER BY q.stop_tried_at IS NOT NULL, q.stop_tried_at, q.id LIMIT 100`
        )
        .bind(toSql(now), toSql(new Date(now.getTime() - RETRY_HOURS * 3_600_000)))
        .all<{ id: number }>()
        .catch(() => ({ results: [] as { id: number }[] }))
    ).results ?? [];
  let left = 0;
  for (const r of rows) {
    const s = await stopQuotePayments(db, r.id, secretKey ?? getStripeEnv().secretKey, now, (orderId) => recordFoundPayment(db, orderId, secretKey)).catch((): StopResult => 'unknown');
    if (s === 'stopped') continue;
    left++;
    await db.prepare(`UPDATE quotes SET stop_tried_at = ? WHERE id = ?`).bind(toSql(now), r.id).run().catch(() => {});
  }
  return { quotes: rows.length, left };
}
