import { dropHoldStatement } from '../gift-redeem';
/** Sum requested qty per productId so duplicate cart lines (e.g. two sizes of
 *  one product) are checked and decremented against stock as one demand. */
export function aggregateQtyByProduct(
  lines: ReadonlyArray<{ productId: number; qty: number }>
): Map<number, number> {
  const out = new Map<number, number>();
  for (const l of lines) out.set(l.productId, (out.get(l.productId) ?? 0) + l.qty);
  return out;
}

export interface StockDecrement {
  productId: number;
  qty: number;
  /** True when the conditional stock UPDATE reported meta.changes === 1. */
  applied: boolean;
}

/**
 * Statements that undo a partially applied checkout, to run in ONE db.batch:
 * - every decrement that actually applied is restored and gets a compensating
 *   +qty stock_movements row (audit trail kept; order_id is SET NULL when the
 *   order row is deleted, the reason text keeps the order number);
 * - movement rows for decrements that never applied are deleted (they record
 *   a change that did not happen);
 * - the order's items and the order row are deleted.
 */
export function buildCheckoutRollback(
  db: D1Database,
  orderId: number,
  decrements: ReadonlyArray<StockDecrement>,
  /** The order holds a gift card amount (lib/gift-redeem.ts): it goes too. Only then, so a database without gift cards never needs their table. */
  giftHold = false
): D1PreparedStatement[] {
  const stmts: D1PreparedStatement[] = [];
  for (const d of decrements) {
    if (d.applied) {
      stmts.push(
        db.prepare('UPDATE products SET stock_qty = stock_qty + ? WHERE id = ?').bind(d.qty, d.productId),
        db
          .prepare(
            'INSERT INTO stock_movements (product_id, delta, reason, order_id) VALUES (?, ?, ?, ?)'
          )
          .bind(d.productId, d.qty, `rollback:order:${orderId}`, orderId)
      );
    } else {
      stmts.push(
        db
          .prepare('DELETE FROM stock_movements WHERE order_id = ? AND product_id = ? AND delta < 0')
          .bind(orderId, d.productId)
      );
    }
  }
  stmts.push(
    // A gift card amount held for it: the order never existed, so neither did the hold.
    ...(giftHold ? [dropHoldStatement(db, orderId)] : []),
    db.prepare('DELETE FROM order_items WHERE order_id = ?').bind(orderId),
    db.prepare('DELETE FROM orders WHERE id = ?').bind(orderId)
  );
  return stmts;
}
