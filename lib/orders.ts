import {
  getD1,
  dbOrderToOrder,
  dbCustomerToCustomer,
  dbOrderItemToOrderItem,
} from '@/lib/db';
import { artistPickLabel, getArtistPickOrder } from './artist-picks';
import type { Order, Customer, OrderItem } from '@/lib/types';
import { quoteLineName, quoteLines } from '@/lib/quotes';

export interface OrderItemWithProduct extends OrderItem {
  productName: string;
  productSlug: string;
  /** Catalog line was final sale when ordered (false for custom/group lines, which are always final sale). */
  finalSale: boolean;
  /** 4U3D: exactly what the buyer typed for this line, if anything. */
  personalization?: string | null;
}

export interface OrderWithDetails {
  order: Order;
  customer: Customer | null;
  items: OrderItemWithProduct[];
  artistPick?: { extraCents: number };
}

export async function getOrderWithDetails(id: number, options: { showArtistPiece?: boolean } = {}): Promise<OrderWithDetails | null> {
  const db = getD1();

  const orderRow = await db
    .prepare('SELECT * FROM orders WHERE id = ?')
    .bind(id)
    .first<Record<string, unknown>>();

  if (!orderRow) return null;
  const order = dbOrderToOrder(orderRow);

  let customer: Customer | null = null;
  if (order.customerId) {
    const customerRow = await db
      .prepare('SELECT * FROM customers WHERE id = ?')
      .bind(order.customerId)
      .first<Record<string, unknown>>();
    if (customerRow) customer = dbCustomerToCustomer(customerRow);
  }

  const { results: itemRows } = await db
    .prepare(ORDER_ITEMS_WITH_NAMES_SQL)
    .bind(id)
    .all<Record<string, unknown>>();

  const items: OrderItemWithProduct[] = itemRows.map(toOrderItemWithProduct);
  // Lines carry the flag as it was at purchase (order_items.final_sale). Only
  // older lines without a snapshot fall back to the product's current flag.
  const snapshot = new Map(itemRows.map((r) => [r.id as number, r.final_sale as number | null | undefined]));
  const unsnapped = items.filter((it) => snapshot.get(it.id) == null);
  const flagged = await finalSaleProductIds(
    db,
    unsnapped.map((it) => it.productId).filter((pid): pid is number => pid != null)
  );
  for (const it of items) {
    const snap = snapshot.get(it.id);
    it.finalSale = snap != null ? snap === 1 : it.productId != null && flagged.has(it.productId);
  }
  // An order made from a quote has no order_items line (lib/quotes.ts): it shows the quote as its one line.
  if (!items.length && orderRow.quote_id) {
    const q = (await quoteLines(db, [id])).get(id);
    // productId 0 and no slug: there is no piece to link to.
    if (q) items.push({ id: 0, orderId: id, productId: 0, quantity: 1, unitPrice: q.amount, size: null, productName: quoteLineName(q.description), productSlug: '', finalSale: false, personalization: null });
  }

  if (typeof orderRow.artist_pick_extra_cents === 'number') {
    const pick = await getArtistPickOrder(db, id);
    const masked = options.showArtistPiece ? items : items.map((item) => ({
      ...item, productId: 0, productSlug: '', productName: pick ? artistPickLabel(pick.title) : 'Artist’s Pick',
      size: null, personalization: null,
    }));
    return { order, customer, items: masked, artistPick: { extraCents: orderRow.artist_pick_extra_cents } };
  }
  return { order, customer, items };
}

/**
 * Which of these product ids are flagged final sale. Read separately from the
 * order query and tolerant of a database without the final_sale column (before
 * migration 0032): that reads as "none flagged" rather than failing the page.
 * Pass strict to let a database error throw instead, for callers (the cart
 * lookup) that must tell "none flagged" apart from "could not check".
 */
export async function finalSaleProductIds(
  db: D1Database,
  ids: number[],
  opts: { strict?: boolean } = {}
): Promise<Set<number>> {
  const unique = [...new Set(ids.filter((n) => Number.isInteger(n)))];
  if (unique.length === 0) return new Set();
  try {
    const { results } = await db
      .prepare(`SELECT id FROM products WHERE final_sale = 1 AND id IN (${unique.map(() => '?').join(',')})`)
      .bind(...unique)
      .all<{ id: number }>();
    return new Set(results.map((r) => r.id));
  } catch (err) {
    if (opts.strict) throw err;
    console.error('[orders] final_sale lookup failed (migration 0032 not applied?)', err);
    return new Set();
  }
}

/** Every line of an order with its product name and slug. */
export const ORDER_ITEMS_WITH_NAMES_SQL = `
  SELECT order_items.*,
         products.name AS product_name,
         products.slug AS product_slug
    FROM order_items
    LEFT JOIN products ON products.id = order_items.product_id
   WHERE order_items.order_id = ?
   ORDER BY order_items.id`;

export function toOrderItemWithProduct(row: Record<string, unknown>): OrderItemWithProduct {
  return {
    ...dbOrderItemToOrderItem(row),
    productName: orderItemDisplayName({
      productId: (row.product_id as number | null) ?? null,
      productName: (row.product_name as string | null) ?? null,
    }),
    productSlug: (row.product_slug as string | null) ?? '',
    personalization: (row.personalization as string | null) ?? null,
    // Filled in by getOrderWithDetails via finalSaleProductIds (kept out of this
    // query so order reads still work before migration 0032 reaches the database).
    finalSale: false,
  };
}

/** Name for an order line: the product name, or "(deleted product)" if the product is gone. */
export function orderItemDisplayName(x: { productId: number | null; productName: string | null }): string {
  if (x.productName) return x.productName;
  return '(deleted product)';
}

/** Order lines in the shape the confirmation email takes, including the final-sale flag. */
export function toConfirmationItems(items: OrderItemWithProduct[]) {
  return items.map((it) => ({
    productName: it.productName,
    quantity: it.quantity,
    unitPrice: it.unitPrice,
    size: it.size,
    finalSale: it.finalSale,
    personalization: it.personalization ?? null,
  }));
}
