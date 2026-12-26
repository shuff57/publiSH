// Cancelling an order that was never paid (lib/payments.ts re-exports it): the order flips once, the stock it held is
// given back, and so is any gift card amount it held (lib/gift-redeem.ts). Relative imports only: the daily job uses it.
import { releaseHold } from './gift-redeem';
import { later } from './later';
import { sendRestockAlerts } from './stock-notifications';

/**
 * Cancel an order that was never paid and give back the stock and gift card amount it held. Idempotent: only the call
 * that flips pending_payment to cancelled gives anything back. Returns true if it cancelled.
 *
 * On a drop shop, whoever asked to hear when a piece is back is emailed after the answer (lib/stock-notifications.ts).
 * `announce: false` on the way to an order (app/api/checkout/session), which often takes the stock it just gave back:
 * checkout sends once it is over, so nobody is told about a piece that was never really free. In a scheduled run
 * nothing is sent from here; the run sends at its end (custom-worker.js).
 */
export async function cancelPendingOrder(db: D1Database, orderId: number, { announce = true }: { announce?: boolean } = {}): Promise<boolean> {
  const claim = await db
    .prepare(`UPDATE orders SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending_payment'`)
    .bind(orderId)
    .run();
  if (claim.meta.changes === 0) return false;
  const { results: movements } = await db
    .prepare('SELECT product_id, SUM(delta) AS delta FROM stock_movements WHERE order_id = ? GROUP BY product_id HAVING SUM(delta) < 0')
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
    if (announce) void later(sendRestockAlerts(db));
  }
  await releaseHold(db, orderId);
  return true;
}
