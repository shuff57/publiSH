// Records the cumulative refunded amount from Stripe's charge.refunded webhook. MAX() keeps the
// larger value, so a stale or out-of-order event (or the Refund button, lib/admin-orders.ts, which
// also uses MAX) can never move the number backwards on an order already marked refunded.

export async function recordChargeRefund(
  db: D1Database,
  paymentIntentId: string,
  amountRefundedCents: number
): Promise<void> {
  await db
    .prepare(
      `UPDATE orders SET refunded_amount = MAX(COALESCE(refunded_amount, 0), ?), updated_at = CURRENT_TIMESTAMP
       WHERE stripe_payment_intent_id = ?`
    )
    .bind(amountRefundedCents / 100, paymentIntentId)
    .run();
}
