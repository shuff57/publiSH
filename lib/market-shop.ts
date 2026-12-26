import { readDollars } from './owner-input';
import { readShopCart, type CartItem, type CartQuoteLine, type MarketCart } from './market-shop-cart';
import { shopUuidValid } from './market-shop-pilot';
import { salesFeeCents } from './sales-share';

export interface MarketShop {
  slug: string;
  name: string;
  item_name: string;
  description: string;
  price_cents: number;
  photo: string;
  published: number;
  stripe_account: string | null;
  stripe_card_status: ShopCardPaymentStatus | null;
}

export type ShopCardPaymentStatus = 'active' | 'pending' | 'restricted';

export interface MarketShopOrder {
  id: string;
  shop_slug: string;
  listing_id: string;
  item_name: string;
  amount_cents: number;
  prior_cents: number;
  fee_cents: number | null;
  month: string;
  created_at: number;
  stripe_account: string;
  stripe_session: string | null;
  state: 'open' | 'paid' | 'expired';
  fulfilled_at: number | null;
  cart_id: string | null;
  stripe_refund_id: string | null;
  refund_status: ShopRefundStatus | null;
  dispute_status: ShopDisputeStatus | null;
}

export type ShopRefundStatus = 'pending' | 'succeeded' | 'failed';
export type ShopDisputeStatus = 'open' | 'lost' | 'closed';

export type ShopOrderLine = { listing_id: string; item_name: string; unit_cents: number; quantity: number };

export const SHOP_ORDER_FILTERS = [
  { value: 'open', label: 'Open' },
  { value: 'all', label: 'All' },
  { value: 'fulfilled', label: 'Fulfilled' },
  { value: 'awaiting-payment', label: 'Awaiting payment' },
  { value: 'disputed', label: 'Disputed' },
  { value: 'closed', label: 'Closed' },
] as const;

type ShopOrderFilter = typeof SHOP_ORDER_FILTERS[number]['value'];

export function shopOrderFilter(value: unknown): ShopOrderFilter {
  return SHOP_ORDER_FILTERS.find(filter => filter.value === value)?.value ?? 'open';
}

export function shopOrderStatus(order: MarketShopOrder) {
  if (order.dispute_status === 'lost') return 'Dispute lost';
  if (order.dispute_status === 'closed') return 'Dispute closed';
  if (order.dispute_status === 'open') return 'Disputed';
  if (order.refund_status === 'succeeded') return 'Refunded';
  if (order.refund_status === 'pending') return 'Refund pending';
  if (order.fulfilled_at) return 'Fulfilled';
  if (order.state === 'paid') return 'Paid';
  return order.state === 'open' ? 'Awaiting payment' : 'Closed';
}

export const shopOrderReference = (id: string) => `#${id.slice(0, 8).toUpperCase()}`;

export const shopMonth = (date = new Date()) => date.toISOString().slice(0, 7);
export const orderIdValid = shopUuidValid;

/** The month's fee so far: the bands in lib/sales-share.ts, which the Shop plan's price copy reads too. */
export const monthlyMarketFee = salesFeeCents;

export function marketSaleFee(priorCents: number, amountCents: number): number {
  return monthlyMarketFee(priorCents + amountCents) - monthlyMarketFee(priorCents);
}

const shopColumns = 'slug, name, item_name, description, price_cents, photo, published, stripe_account, stripe_card_status';

export const ownedMarketShop = (db: D1Database, email: string) =>
  db.prepare(`SELECT ${shopColumns} FROM market_shops WHERE email = ?`).bind(email).first<MarketShop>();

export const publicMarketShop = (db: D1Database, slug: string) =>
  db.prepare(`SELECT ${shopColumns} FROM market_shops WHERE slug = ? AND published = 1`).bind(slug).first<MarketShop>();

export async function saveMarketShop(db: D1Database, email: string, form: FormData) {
  const text = (key: string) => String(form.get(key) ?? '').trim();
  const name = text('name');
  const item = text('item');
  const description = text('description');
  const cents = readDollars(text('price'));
  const legacy = form.has('item');
  if (!name || name.length > 80 || (legacy && (!item || item.length > 100 || !description || description.length > 800 || !cents || cents < 50))) return false;
  const prefix = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 44).replace(/^-|-$/g, '') || 'shop';
  const slug = `${prefix}-${crypto.randomUUID().slice(0, 12).replace('-', '')}`;
  const published = form.get('action') === 'publish' ? 1 : 0;
  if (!legacy) {
    await db.prepare(
      `INSERT INTO market_shops (slug, email, name, item_name, description, price_cents, published)
       VALUES (?, ?, ?, '', '', 50, ?)
       ON CONFLICT(email) DO UPDATE SET name = excluded.name, published = excluded.published`
    ).bind(slug, email, name, published).run();
    return true;
  }
  // An in-flight form from the one-item pilot can still update that shop's first listing.
  await db.batch([
    db.prepare(
      `INSERT INTO market_shops (slug, email, name, item_name, description, price_cents, published)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(email) DO UPDATE SET name = excluded.name, item_name = excluded.item_name,
         description = excluded.description, price_cents = excluded.price_cents, published = excluded.published`
    ).bind(slug, email, name, item, description, cents, published),
    db.prepare(
      `INSERT INTO market_shop_listings (shop_slug, id, name, description, price_cents, active)
       SELECT slug, 'first', item_name, description, price_cents, 1 FROM market_shops WHERE email = ?
       ON CONFLICT(shop_slug, id) DO UPDATE SET name = excluded.name, description = excluded.description,
         price_cents = excluded.price_cents`
    ).bind(email),
  ]);
  return true;
}

export const shopOrder = (db: D1Database, id: string) =>
  db.prepare('SELECT * FROM market_shop_orders WHERE id = ?').bind(id).first<MarketShopOrder>();

export const ownedShopOrder = (db: D1Database, email: string, id: string) => db.prepare(
  `SELECT o.* FROM market_shop_orders o JOIN market_shops s ON s.slug = o.shop_slug
   WHERE s.email = ? AND o.id = ? AND o.stripe_session IS NOT NULL`
).bind(email, id).first<MarketShopOrder>();

export const openShopOrder = (db: D1Database, slug: string) =>
  db.prepare("SELECT * FROM market_shop_orders WHERE shop_slug = ? AND state = 'open'").bind(slug).first<MarketShopOrder>();

export async function marketCart(db: D1Database, cookie: string | null) {
  const cart = readShopCart(cookie);
  if (!cart) return null;
  const order = await db.prepare(
    "SELECT * FROM market_shop_orders WHERE cart_id = ? AND shop_slug = ? AND state IN ('open', 'paid')"
  ).bind(cart.id, cart.shop).first<MarketShopOrder>();
  return order?.state === 'paid' ? null : { cart, order };
}

export async function shopSales(db: D1Database, slug: string, month = shopMonth()) {
  const row = await db.prepare("SELECT COUNT(*) AS orders, COALESCE(SUM(amount_cents), 0) AS cents, COALESCE(SUM(fee_cents), 0) AS fees FROM market_shop_orders WHERE shop_slug = ? AND month = ? AND state = 'paid' AND refund_status IS NOT 'succeeded'")
    .bind(slug, month).first<{ orders: number; cents: number; fees: number }>();
  return row ?? { orders: 0, cents: 0, fees: 0 };
}

export function reserveShopOrder(db: D1Database, slug: string, account: string, listing = 'first', now = new Date()) {
  return reserveOrder(db, slug, account, [{ id: listing, quantity: 1 }], null, now);
}

export function reserveShopCartOrder(db: D1Database, cart: MarketCart, account: string, quote: CartQuoteLine[], now = new Date()) {
  return reserveOrder(db, cart.shop, account, quote, cart.id, now);
}

// Resolve each requested listing once per write inside the same D1 transaction. A missing listing or
// changed quote prevents the entire reservation, so checkout and the saved order always use the same prices.
const orderSelection = `WITH chosen AS (
  SELECT l.id, l.name, l.price_cents, json_extract(p.value, '$.quantity') AS quantity, p.key AS position
  FROM json_each(?) p JOIN market_shop_listings l ON l.id = json_extract(p.value, '$.id')
  WHERE l.shop_slug = ? AND l.active = 1
    AND (json_extract(p.value, '$.price_cents') IS NULL OR l.price_cents = json_extract(p.value, '$.price_cents'))
)`;

async function reserveOrder(db: D1Database, slug: string, account: string, selection: CartItem[], cartId: string | null, now: Date) {
  const items = JSON.stringify(selection);
  const id = crypto.randomUUID();
  const month = shopMonth(now);
  const [orders] = await db.batch<MarketShopOrder>([
    db.prepare(`${orderSelection}
      INSERT INTO market_shop_orders (id, shop_slug, item_name, amount_cents, prior_cents, month, created_at, stripe_account, listing_id, cart_id)
      SELECT ?, s.slug, CASE WHEN COUNT(*) = 1 THEN MAX(c.name) ELSE SUM(c.quantity) || ' items' END,
        SUM(c.price_cents * c.quantity),
        COALESCE((SELECT SUM(amount_cents) FROM market_shop_orders WHERE shop_slug = s.slug AND month = ? AND state = 'paid' AND refund_status IS NOT 'succeeded'), 0),
        ?, ?, ?, CASE WHEN COUNT(*) = 1 THEN MAX(c.id) ELSE '' END, ?
      FROM market_shops s CROSS JOIN chosen c WHERE s.slug = ? AND s.published = 1
      GROUP BY s.slug HAVING COUNT(*) = ? ON CONFLICT DO NOTHING RETURNING *`
    ).bind(items, slug, id, month, month, Math.floor(now.getTime() / 1000), account, cartId, slug, selection.length),
    db.prepare(`${orderSelection}
      INSERT INTO market_shop_order_lines (order_id, position, listing_id, item_name, unit_cents, quantity)
      SELECT ?, c.position, c.id, c.name, c.price_cents, c.quantity FROM chosen c
      WHERE EXISTS (SELECT 1 FROM market_shop_orders WHERE id = ?)`
    ).bind(items, slug, id, id),
  ]);
  return orders.results[0] ?? null;
}

export async function shopOrderLines(db: D1Database, order: MarketShopOrder): Promise<ShopOrderLine[]> {
  const { results } = await db.prepare(
    'SELECT listing_id, item_name, unit_cents, quantity FROM market_shop_order_lines WHERE order_id = ? ORDER BY position'
  ).bind(order.id).all<ShopOrderLine>();
  // Older orders predate item snapshots, and already contain the sole purchased listing's name and price.
  if (results.length || order.cart_id) return results;
  return [{ listing_id: order.listing_id, item_name: order.item_name, unit_cents: order.amount_cents, quantity: 1 }];
}

const shopOrderWhere: Record<ShopOrderFilter, string> = {
  open: " AND state = 'paid' AND fulfilled_at IS NULL AND dispute_status IS NULL AND (refund_status IS NULL OR refund_status = 'failed')",
  all: '',
  fulfilled: " AND state = 'paid' AND fulfilled_at IS NOT NULL AND dispute_status IS NULL AND (refund_status IS NULL OR refund_status = 'failed')",
  'awaiting-payment': " AND state = 'open'",
  disputed: " AND dispute_status IS NOT NULL",
  closed: " AND (state = 'expired' OR refund_status = 'succeeded')",
};

export async function shopOrders(db: D1Database, slug: string, filter: ShopOrderFilter = 'all') {
  return (await db.prepare(
    `SELECT * FROM market_shop_orders WHERE shop_slug = ? AND stripe_session IS NOT NULL${shopOrderWhere[filter]}
     ORDER BY ${filter === 'open' ? 'created_at ASC, id ASC' : 'created_at DESC, id DESC'} LIMIT 100`
  ).bind(slug).all<MarketShopOrder>()).results;
}

export const fulfillShopOrder = (db: D1Database, email: string, id: string) => db.prepare(
  `UPDATE market_shop_orders SET fulfilled_at = COALESCE(fulfilled_at, unixepoch())
   WHERE id = ? AND state = 'paid' AND dispute_status IS NULL AND (refund_status IS NULL OR refund_status = 'failed')
   AND shop_slug = (SELECT slug FROM market_shops WHERE email = ?) RETURNING id`
).bind(id, email).first<{ id: string }>();

export const shopOrderAccounts = async (db: D1Database, slug: string) =>
  (await db.prepare(
    "SELECT DISTINCT stripe_account FROM market_shop_orders WHERE shop_slug = ? AND state = 'paid' AND stripe_session IS NOT NULL"
  ).bind(slug).all<{ stripe_account: string }>()).results;

export function shopDisputeUpdate(
  db: D1Database, order: Pick<MarketShopOrder, 'id' | 'shop_slug' | 'stripe_account'>,
  status: ShopDisputeStatus | null, checkedAt: number,
) {
  // A slower request must not replace a hold already confirmed by a newer Stripe lookup.
  return db.prepare(
    `UPDATE market_shop_orders SET dispute_status = ?, dispute_checked_at = ?
     WHERE id = ? AND shop_slug = ? AND stripe_account = ? AND state = 'paid' AND dispute_checked_at <= ?
     RETURNING dispute_status`
  ).bind(status, checkedAt, order.id, order.shop_slug, order.stripe_account, checkedAt);
}

export async function recordShopRefund(db: D1Database, order: MarketShopOrder, refundId: string, status: ShopRefundStatus) {
  // A concurrent submit or refresh may have already recorded a newer status.
  const updated = await db.prepare(
    `UPDATE market_shop_orders SET stripe_refund_id = ?, refund_status = ?
     WHERE id = ? AND state = 'paid' AND stripe_refund_id IS ? AND refund_status IS ?
     RETURNING refund_status`
  ).bind(refundId, status, order.id, order.stripe_refund_id, order.refund_status)
    .first<{ refund_status: ShopRefundStatus }>();
  return updated?.refund_status ?? (await shopOrder(db, order.id))?.refund_status ?? null;
}
