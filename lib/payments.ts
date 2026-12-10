// Turning a successful Stripe payment into a paid order. Used by the Stripe webhook and by the
// order confirmation page, so an order is marked paid even if the webhook is slow or (in local
// development) not forwarded. Both paths are idempotent: the order flips once, and only the
// call that flips it sends the emails.
import { sendAdminOrderAlert, sendOrderConfirmation } from './email/send';
import { getOrderWithDetails, toConfirmationItems } from './orders';
import { cancelPaymentIntent, retrievePaymentIntent } from './stripe';
import { recordTaxTransaction } from './tax';
import { constantTimeEqual } from './auth/hex';

/** Mark an order paid. Returns true if this call did it (and sent the emails). */
export async function markOrderPaid(db: D1Database, orderId: number): Promise<boolean> {
  const res = await db
    .prepare(
      `UPDATE orders SET status = 'pending', paid_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND status = 'pending_payment'`
    )
    .bind(orderId)
    .run();
  if (res.meta.changes !== 1) return false;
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
      .prepare('SELECT fulfillment, shipping_amount, tax_amount, discount_amount, discount_code FROM orders WHERE id = ?')
      .bind(orderId)
      .first<{ fulfillment: 'ship' | 'pickup'; shipping_amount: number; tax_amount: number | null; discount_amount: number | null; discount_code: string | null }>()
      .catch(() => null);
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
      notes: details.order.notes,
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
  if (row.status !== 'pending_payment' || !row.stripe_payment_intent_id) return row.status;
  const pi = await retrievePaymentIntent(row.stripe_payment_intent_id);
  // The PaymentIntent must belong to this order: metadata is set by our checkout route.
  if (pi?.status === 'succeeded' && pi.metadata?.orderId === String(orderId)) {
    await markOrderPaid(db, orderId);
    return 'pending';
  }
  return row.status;
}

/**
 * Cancel an order that was never paid and give back the stock it held. Idempotent: only the
 * call that flips pending_payment to cancelled restores stock. Returns true if it cancelled.
 */
export async function cancelPendingOrder(db: D1Database, orderId: number): Promise<boolean> {
  const claim = await db
    .prepare(`UPDATE orders SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending_payment'`)
    .bind(orderId)
    .run();
  if (claim.meta.changes === 0) return false;
  const { results: movements } = await db
    .prepare('SELECT product_id, delta FROM stock_movements WHERE order_id = ? AND delta < 0')
    .bind(orderId)
    .all<{ product_id: number; delta: number }>();
  if (movements.length > 0) {
    await db.batch(
      movements.flatMap((m) => [
        db.prepare('UPDATE products SET stock_qty = stock_qty + ? WHERE id = ?').bind(-m.delta, m.product_id),
        db
          .prepare('INSERT INTO stock_movements (product_id, delta, reason, order_id) VALUES (?, ?, ?, ?)')
          .bind(m.product_id, -m.delta, `cancel:${orderId}`, orderId),
      ])
    );
  }
  return true;
}

/**
 * The buyer changed their cart or address after an order was started: cancel the old unpaid
 * order (and its PaymentIntent) so its stock is free again. Needs the order's view token, so
 * only the browser that created the order can do it.
 */
export async function abandonOrder(db: D1Database, orderId: number, viewToken: string): Promise<void> {
  const row = await db
    .prepare('SELECT status, view_token, stripe_payment_intent_id FROM orders WHERE id = ?')
    .bind(orderId)
    .first<{ status: string; view_token: string | null; stripe_payment_intent_id: string | null }>();
  if (!row || row.status !== 'pending_payment' || !row.view_token || !constantTimeEqual(row.view_token, viewToken)) return;
  // A payment that already went through must not be cancelled.
  if (row.stripe_payment_intent_id) {
    const pi = await retrievePaymentIntent(row.stripe_payment_intent_id);
    if (pi && ['succeeded', 'processing', 'requires_capture'].includes(pi.status)) return;
    await cancelPaymentIntent(row.stripe_payment_intent_id).catch(() => {});
  }
  await cancelPendingOrder(db, orderId);
}
