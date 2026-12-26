// Turning a successful Stripe payment into a paid order. Used by the Stripe webhook and by the
// order confirmation page, so an order is marked paid even if the webhook is slow or (in local
// development) not forwarded. Both paths are idempotent: the order flips once, and only the
// call that flips it sends the emails.
import { sendAdminOrderAlert, sendOrderConfirmation } from './email/send';
import { getOrderWithDetails, toConfirmationItems } from './orders';
import { cancelPaymentIntent, retrievePaymentIntent } from './stripe';
import { recordTaxTransaction } from './tax';
import { constantTimeEqual } from './auth/hex';
import { forgetPaidTicks } from './cart-reminders';
import { markQuotePaid } from './quote-stop';
import { chargeHold, orderGift } from './gift-redeem';
import { cancelPendingOrder } from './order-cancel';
import { settleFirstOrder } from './first-order';
import type { FirstOrderPaid } from './checkout/first-order';

/**
 * Mark an order paid. Returns true if this call did it (and sent the emails). An order made from a quote (lib/quotes.ts) is
 * marked paid even if cancelling the quote had already cancelled it: the money arrived (a race), so it is never lost; the
 * quote then shows "paid after you cancelled" for the client to refund or honour.
 */
export async function markOrderPaid(db: D1Database, orderId: number): Promise<boolean> {
  const paid = (where: string) =>
    db.prepare(`UPDATE orders SET status = 'pending', paid_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND ${where}`).bind(orderId).run();
  let res: D1Result;
  try {
    res = await paid(`(status = 'pending_payment' OR (status = 'cancelled' AND quote_id IS NOT NULL AND paid_at IS NULL))`);
  } catch (err) {
    // A database without migration 0106 (no orders.quote_id): every other order is still marked paid.
    if (!/quote_id/.test(err instanceof Error ? err.message : String(err))) throw err;
    res = await paid(`status = 'pending_payment'`);
  }
  if (res.meta.changes !== 1) return false;
  await markQuotePaid(db, orderId);
  // A gift card amount held for this order (lib/gift-redeem.ts) becomes a sale.
  await chargeHold(db, orderId);
  // Paid: the buyer's "remind me" ticks saved before now go (lib/cart-reminders.ts). Never blocks the order.
  const who = await db.prepare('SELECT c.email FROM orders o JOIN customers c ON c.id = o.customer_id WHERE o.id = ?').bind(orderId).first<{ email: string }>().catch(() => null);
  if (who?.email) await forgetPaidTicks(db, who.email);
  // Sales tax: turn the checkout's calculation into a transaction for Stripe's tax reports. A failure
  // never blocks the order; it is logged, and the admin order page shows the tax was not recorded.
  try {
    const t = await db.prepare('SELECT tax_calculation_id FROM orders WHERE id = ?').bind(orderId).first<{ tax_calculation_id: string | null }>();
    if (t?.tax_calculation_id) {
      const txId = await recordTaxTransaction(t.tax_calculation_id, orderId);
      await db.prepare('UPDATE orders SET tax_transaction_id = ? WHERE id = ?').bind(txId, orderId).run();
    }
  } catch (err) {
    console.error('[payments] tax transaction failed', { orderId, err: err instanceof Error ? err.message : err });
  }

  // The first-order discount (lib/first-order.ts): claimed and given back now, before the emails, so they can say it. Never
  // blocks the order or its emails; a claim left unpaid is tried again by the daily job.
  let firstOrder: FirstOrderPaid | null = null;
  try {
    firstOrder = await settleFirstOrder(db, orderId);
  } catch (err) {
    console.error('[payments] first-order refund failed', { orderId, err: err instanceof Error ? err.message : err });
  }

  // Each side effect is isolated so one failure cannot skip the others. Failures are logged
  // (sendEmail also writes email_log) and never retried, to avoid double-sending.
  let details: Awaited<ReturnType<typeof getOrderWithDetails>> = null;
  try {
    details = await getOrderWithDetails(orderId);
  } catch (err) {
    console.error('[payments] load order for emails failed', { orderId, err });
  }
  if (details?.customer) {
    const items = toConfirmationItems(details.items);
    const extra = await db
      .prepare('SELECT fulfillment, shipping_amount, tax_amount, discount_amount, COALESCE(discount_code, auto_discount_label) AS discount_code FROM orders WHERE id = ?')
      .bind(orderId)
      .first<{ fulfillment: 'ship' | 'pickup'; shipping_amount: number; tax_amount: number | null; discount_amount: number | null; discount_code: string | null }>()
      .catch(() => null);
    const giftPaid = await orderGift(db, orderId);
    const order = {
      id: details.order.id,
      totalAmount: details.order.totalAmount,
      shippingAddress: details.order.shippingAddress,
      createdAt: details.order.createdAt,
      fulfillment: extra?.fulfillment ?? 'ship',
      shippingAmount: extra?.shipping_amount ?? 0,
      taxAmount: extra?.tax_amount ?? 0,
      discountAmount: extra?.discount_amount ?? 0,
      discountCode: extra?.discount_code ?? null,
      giftAmount: giftPaid ? giftPaid.cents / 100 : 0,
      giftLast4: giftPaid?.last4 ?? null,
      notes: details.order.notes,
      firstOrder,
      firstOrderBackCents: firstOrder?.cents ?? 0,
      proudToPayAmount: (details.artistPick?.extraCents ?? 0) / 100,
      artistPick: Boolean(details.artistPick),
    };
    try {
      await sendOrderConfirmation({
        customer: { name: details.customer.name, email: details.customer.email },
        order,
        items,
        viewToken: details.order.viewToken,
      });
    } catch (err) {
      console.error('[payments] order confirmation email failed', { orderId, err });
    }
    try {
      await sendAdminOrderAlert({
        customer: { name: details.customer.name, email: details.customer.email, phone: details.customer.phone },
        order,
        items,
      });
    } catch (err) {
      console.error('[payments] admin order alert failed', { orderId, err });
    }
  }
  return true;
}

/**
 * If an order is still waiting for payment, ask Stripe whether its PaymentIntent succeeded
 * and mark it paid if so. Returns the order's status afterwards.
 */
export async function syncOrderPayment(db: D1Database, orderId: number): Promise<string | null> {
  const row = await db
    .prepare('SELECT status, stripe_payment_intent_id FROM orders WHERE id = ?')
    .bind(orderId)
    .first<{ status: string; stripe_payment_intent_id: string | null }>();
  if (!row) return null;
  // An order made from a quote, cancelled while its payment was landing (lib/quote-stop.ts only cancels where Stripe
  // confirms, but a race with the webhook is possible): ask Stripe before saying no payment was taken.
  if (row.status === 'cancelled' && row.stripe_payment_intent_id) {
    const quoteOrder = await db.prepare('SELECT 1 AS x FROM orders WHERE id = ? AND quote_id IS NOT NULL AND paid_at IS NULL').bind(orderId).first().catch(() => null);
    if (!quoteOrder) return row.status;
  } else if (row.status !== 'pending_payment' || !row.stripe_payment_intent_id) return row.status;
  const pi = await retrievePaymentIntent(row.stripe_payment_intent_id);
  // The PaymentIntent must belong to this order: metadata is set by our checkout route.
  if (pi?.status === 'succeeded' && pi.metadata?.orderId === String(orderId)) {
    await markOrderPaid(db, orderId);
    return 'pending';
  }
  return row.status;
}

// Cancelling an unpaid order (stock and any gift card hold given back) lives in lib/order-cancel.ts, so the daily job can
// use it; re-exported here for everyone else.
export { cancelPendingOrder } from './order-cancel';

/**
 * The buyer changed their cart or address after an order was started: cancel the old unpaid
 * order (and its PaymentIntent) so its stock is free again. Needs the order's view token, so
 * only the browser that created the order can do it. `announce`: see cancelPendingOrder.
 */
export async function abandonOrder(db: D1Database, orderId: number, viewToken: string, opts: { announce?: boolean } = {}): Promise<void> {
  const row = await db
    .prepare('SELECT status, view_token, stripe_payment_intent_id FROM orders WHERE id = ?')
    .bind(orderId)
    .first<{ status: string; view_token: string | null; stripe_payment_intent_id: string | null }>();
  if (!row || row.status !== 'pending_payment' || !row.view_token || !constantTimeEqual(row.view_token, viewToken)) return;
  // A payment that already went through must not be cancelled.
  if (row.stripe_payment_intent_id) {
    const pi = await retrievePaymentIntent(row.stripe_payment_intent_id);
    if (pi && ['succeeded', 'processing', 'requires_capture'].includes(pi.status)) return;
    if (pi?.status !== 'canceled' && !(await cancelPaymentIntent(row.stripe_payment_intent_id).catch(() => false))) return;
  }
  await cancelPendingOrder(db, orderId, opts);
}

/** Reclaim abandoned mystery inventory before offering the collection again. */
export async function expireArtistPickHolds(db: D1Database, menuId: number, opts: { announce?: boolean } = {}) {
  const { results } = await db.prepare(`SELECT o.id, o.view_token FROM orders o
    JOIN artist_pick_orders a ON a.order_id = o.id
    WHERE a.menu_id = ? AND o.status = 'pending_payment' AND o.view_token IS NOT NULL
      AND o.created_at < datetime('now', '-30 minutes') ORDER BY o.id LIMIT 12`)
    .bind(menuId).all<{ id: number; view_token: string }>();
  await Promise.allSettled(results.map((row) => abandonOrder(db, row.id, row.view_token, opts)));
}
