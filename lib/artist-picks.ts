import { hasOrderPolicies } from '@/lib/legal';
import { NOT_PAID_SQL_LIST } from '@/lib/types';
import type { ArtistPickInput } from './artist-pick-pricing';

interface Collection {
  menu_id: number;
  price_cents: number;
  size_note: string;
  enabled: number;
  title: string;
  slug: string;
  status: string;
  cover: string | null;
  note: string;
}

export interface CollectionPiece {
  id: number;
  slug: string;
  name: string;
  price: number;
  wasPrice: number | null;
  image: string | null;
  available: number;
}

export interface ArtistPickOrder {
  order_id: number;
  menu_id: number;
  product_id: number;
  extra_cents: number;
  artist_note: string;
  chosen_at: string | null;
  revealed_at: string | null;
  status: string;
  customer_id: number;
  title: string;
  slug: string;
}

const COLLECTION_SQL = `SELECT c.*, m.title, m.slug, m.status, m.cover, m.note
  FROM artist_pick_collections c JOIN menus m ON m.id = c.menu_id`;

export async function getArtistCollection(db: D1Database, menu: number | string) {
  const key = typeof menu === 'number' ? 'c.menu_id' : 'm.slug';
  return db.prepare(`${COLLECTION_SQL} WHERE ${key} = ?`).bind(menu).first<Collection>();
}

export async function currentArtistCollection(db: D1Database) {
  if (!hasOrderPolicies()) return null;
  return db.prepare(`${COLLECTION_SQL} WHERE m.status = 'current' AND c.enabled = 1`).first<Collection>();
}

export async function collectionPieces(db: D1Database, menuId: number) {
  const { results } = await db.prepare(`
    SELECT p.id, p.slug, p.name, p.price, p.was_price AS wasPrice, json_extract(p.images, '$[0]') AS image,
      COALESCE(i.stock_qty, 0) > 0 AS available
    FROM artist_pick_members a JOIN products p ON p.id = a.product_id
    LEFT JOIN artist_pick_inventory i ON i.menu_id = a.menu_id AND i.product_id = a.product_id
    WHERE a.menu_id = ? AND p.visible = 1 AND p.archived_at IS NULL AND p.private_token IS NULL
    ORDER BY p.position, p.id`).bind(menuId).all<CollectionPiece>();
  return results;
}

export async function artistPickPriceIsCurrent(db: D1Database, input: ArtistPickInput) {
  const collection = await currentArtistCollection(db);
  return collection?.menu_id === input.menuId && collection.price_cents === input.baseCents;
}

// Pending checkouts also claim a piece. A failed or fully refunded checkout no longer does.
const UNOWNED = `NOT EXISTS (
  SELECT 1 FROM order_items oi JOIN orders o ON o.id = oi.order_id
  WHERE o.customer_id = ? AND oi.product_id = i.product_id AND o.id <> ?
    AND o.status NOT IN ('cancelled', 'refunded')
)`;

export async function reserveArtistPick(db: D1Database, orderId: number, customerId: number, input: ArtistPickInput) {
  // Candidate selection, the availability test and the stock writes all happen inside one DB statement.
  const res = await db.prepare(`
    INSERT INTO artist_pick_orders (order_id, menu_id, product_id, extra_cents)
    SELECT ?, i.menu_id, i.product_id, ? FROM artist_pick_inventory i
    JOIN artist_pick_collections c ON c.menu_id = i.menu_id JOIN menus m ON m.id = c.menu_id
    WHERE i.menu_id = ? AND c.enabled = 1 AND m.status = 'current' AND c.price_cents = ?
      AND i.stock_qty > 0 AND ${UNOWNED}
      AND NOT EXISTS (
        SELECT 1 FROM artist_pick_orders held JOIN orders o ON o.id = held.order_id
        WHERE held.menu_id = i.menu_id AND o.customer_id = ? AND o.status = 'pending_payment'
      )
    ORDER BY i.position, i.product_id LIMIT 1 RETURNING order_id`)
    .bind(orderId, input.extraCents, input.menuId, input.baseCents, customerId, orderId, customerId).first();
  return Boolean(res);
}

export async function getArtistPickOrder(db: D1Database, orderId: number) {
  return db.prepare(`SELECT a.*, o.customer_id, o.status, m.title, m.slug FROM artist_pick_orders a
    JOIN orders o ON o.id = a.order_id JOIN menus m ON m.id = a.menu_id WHERE a.order_id = ?`)
    .bind(orderId).first<ArtistPickOrder>();
}

export async function makerChoices(db: D1Database, order: ArtistPickOrder) {
  const { results } = await db.prepare(`SELECT i.product_id, i.name FROM artist_pick_inventory i
    WHERE i.menu_id = ? AND ((i.stock_qty > 0 AND ${UNOWNED}) OR i.product_id = ?)
    ORDER BY i.position, i.product_id`)
    .bind(order.menu_id, order.customer_id, order.order_id, order.product_id).all<{ product_id: number; name: string }>();
  return results;
}

export async function chooseArtistPick(db: D1Database, orderId: number, productId: number, note: string) {
  const res = await db.prepare(`
    UPDATE artist_pick_orders AS a SET product_id = ?, artist_note = ?, chosen_at = CURRENT_TIMESTAMP
    WHERE a.order_id = ? AND a.revealed_at IS NULL
      AND EXISTS (SELECT 1 FROM orders o WHERE o.id = a.order_id AND o.status IN ('pending', 'processing')
        AND (a.product_id = ? OR EXISTS (
          SELECT 1 FROM artist_pick_inventory i WHERE i.menu_id = a.menu_id AND i.product_id = ?
            AND i.stock_qty > 0 AND NOT EXISTS (
              SELECT 1 FROM order_items oi JOIN orders other ON other.id = oi.order_id
              WHERE other.customer_id = o.customer_id AND other.id <> o.id AND oi.product_id = i.product_id
                AND other.status NOT IN ('cancelled', 'refunded')
            )
        ))) RETURNING order_id`).bind(productId, note, orderId, productId, productId).first();
  return Boolean(res);
}

export async function revealArtistPick(db: D1Database, orderId: number, customerId: number) {
  const res = await db.prepare(`
    UPDATE artist_pick_orders SET revealed_at = COALESCE(revealed_at, CURRENT_TIMESTAMP)
    WHERE order_id = ? AND chosen_at IS NOT NULL AND EXISTS (
      SELECT 1 FROM orders WHERE id = ? AND customer_id = ? AND status = 'delivered'
    )`).bind(orderId, orderId, customerId).run();
  return res.meta.changes === 1;
}

interface ShelfOrder {
  menu_id: number;
  title: string;
  slug: string;
  order_id: number;
  product_id: number | null;
  artist_note: string | null;
  product_name: string | null;
  image: string | null;
  can_reveal: number;
}

export async function customerCollectionOrders(db: D1Database, customerId: number) {
  // The concrete product id stays private until the customer explicitly opens the digital reveal.
  const { results } = await db.prepare(`
    SELECT c.menu_id, m.title, m.slug, o.id AS order_id,
      CASE WHEN a.order_id IS NULL OR a.revealed_at IS NOT NULL THEN oi.product_id END AS product_id,
      CASE WHEN a.revealed_at IS NOT NULL THEN a.artist_note END AS artist_note,
      CASE WHEN a.order_id IS NULL OR a.revealed_at IS NOT NULL THEN p.name END AS product_name,
      CASE WHEN a.order_id IS NULL OR a.revealed_at IS NOT NULL THEN json_extract(p.images, '$[0]') END AS image,
      a.order_id IS NOT NULL AND a.revealed_at IS NULL AND a.chosen_at IS NOT NULL
        AND o.status = 'delivered' AS can_reveal
    FROM orders o JOIN order_items oi ON oi.order_id = o.id JOIN products p ON p.id = oi.product_id
    LEFT JOIN artist_pick_orders a ON a.order_id = o.id
    JOIN artist_pick_members member ON member.product_id = oi.product_id
      AND (a.order_id IS NULL OR member.menu_id = a.menu_id)
    JOIN artist_pick_collections c ON c.menu_id = member.menu_id JOIN menus m ON m.id = c.menu_id
    WHERE o.customer_id = ? AND o.status NOT IN (${NOT_PAID_SQL_LIST})
    ORDER BY o.id`).bind(customerId).all<ShelfOrder>();
  return results;
}

export const artistPickLabel = (title: string) => `Artist’s Pick · ${title}`;

export async function canReserveArtistPick(db: D1Database, menuId: number, customerId?: number) {
  const row = await db.prepare(`SELECT 1 AS available FROM artist_pick_inventory i
    WHERE i.menu_id = ? AND i.stock_qty > 0 ${customerId ? `AND ${UNOWNED}` : ''}
    LIMIT 1`).bind(menuId, ...(customerId ? [customerId, 0] : [])).first();
  return Boolean(row);
}

export async function collectionDraftPieces(db: D1Database, menuId: number) {
  const { results } = await db.prepare(`
    SELECT p.id, p.name, member.product_id IS NOT NULL AS included, EXISTS (
      SELECT 1 FROM artist_pick_orders a JOIN orders o ON o.id = a.order_id
      WHERE a.menu_id = member.menu_id AND a.product_id = p.id AND o.status NOT IN ('cancelled', 'refunded')
    ) AS locked
    FROM products p LEFT JOIN artist_pick_members member ON member.product_id = p.id AND member.menu_id = ?
    WHERE member.product_id IS NOT NULL OR (
      p.menu_id = ? AND p.visible = 1 AND p.archived_at IS NULL AND p.private_token IS NULL
      AND p.stock_kind IN ('in-stock', 'limited')
      AND json_array_length(p.finishes) = 0 AND json_array_length(p.size_options) = 0
      AND NOT COALESCE(json_extract(p.personalization, '$.required'), 0)
    )
    ORDER BY p.position, p.id`).bind(menuId, menuId).all<{ id: number; name: string; included: number; locked: number }>();
  return results;
}
