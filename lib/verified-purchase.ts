import { NOT_PAID_SQL_LIST } from '@/lib/types';

/**
 * The "Verified Purchase" rule for a product review: the customer has an order containing the product whose status
 * is not pending_payment, cancelled or refunded (a fully refunded order is not a sale; a partial refund keeps its
 * status and still counts). Checked once, when the review is posted.
 */
export const VERIFIED_PURCHASE_SQL = `SELECT 1 AS x FROM order_items oi
  JOIN orders o ON o.id = oi.order_id
  WHERE o.customer_id = ? AND oi.product_id = ? AND o.status NOT IN (${NOT_PAID_SQL_LIST}) LIMIT 1`;

export async function hasVerifiedPurchase(db: D1Database, customerId: number, productId: number): Promise<boolean> {
  return Boolean(await db.prepare(VERIFIED_PURCHASE_SQL).bind(customerId, productId).first());
}
