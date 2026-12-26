interface ShopThread {
  id: string;
  shop_slug: string;
  listing_id: string;
  shop_name: string;
  listing_name: string;
  seller: number;
  updated_at: number;
}

interface ShopMessage {
  id: number;
  from_seller: number;
  body: string;
  sent_at: number;
}

const threadQuery = `SELECT t.id, t.shop_slug, t.listing_id, s.name AS shop_name, l.name AS listing_name,
  (s.email = ?) AS seller, t.updated_at
  FROM market_shop_threads t JOIN market_shops s ON s.slug = t.shop_slug
  JOIN market_shop_listings l ON l.shop_slug = t.shop_slug AND l.id = t.listing_id
  WHERE (s.email = ? OR t.buyer_email = ?)`;

export async function shopThreads(db: D1Database, email: string) {
  return (await db.prepare(threadQuery + ' ORDER BY t.updated_at DESC, t.id LIMIT 60')
    .bind(email, email, email).all<ShopThread>()).results;
}

export const shopThread = (db: D1Database, email: string, id: string) => db.prepare(threadQuery + ' AND t.id = ?')
  .bind(email, email, email, id).first<ShopThread>();

export async function shopMessages(db: D1Database, email: string, id: string) {
  const { results } = await db.prepare(
    `SELECT m.id, m.from_seller, m.body, m.sent_at FROM market_shop_messages m
     JOIN market_shop_threads t ON t.id = m.thread_id JOIN market_shops s ON s.slug = t.shop_slug
     WHERE t.id = ? AND (s.email = ? OR t.buyer_email = ?) ORDER BY m.id DESC LIMIT 100`
  ).bind(id, email, email).all<ShopMessage>();
  return results.reverse();
}

export const existingShopThread = (db: D1Database, email: string, slug: string, item: string) => db.prepare(
  'SELECT id FROM market_shop_threads WHERE buyer_email = ? AND shop_slug = ? AND listing_id = ?'
).bind(email, slug, item).first<{ id: string }>();

export async function startShopThread(db: D1Database, email: string, shop: string, listing: string, body: string) {
  const [upsert, message] = await db.batch<{ id: string }>([
    db.prepare(
      `INSERT INTO market_shop_threads (id, shop_slug, listing_id, buyer_email)
       SELECT ?, s.slug, l.id, ? FROM market_shops s JOIN market_shop_listings l ON l.shop_slug = s.slug
       WHERE s.slug = ? AND l.id = ? AND s.published = 1 AND l.active = 1 AND s.email <> ?
       ON CONFLICT (shop_slug, listing_id, buyer_email) DO UPDATE SET updated_at = unixepoch()
       RETURNING id`
    ).bind(crypto.randomUUID(), email, shop, listing, email),
    db.prepare(
      `INSERT INTO market_shop_messages (thread_id, from_seller, body)
       SELECT t.id, 0, ? FROM market_shop_threads t JOIN market_shops s ON s.slug = t.shop_slug
       JOIN market_shop_listings l ON l.shop_slug = t.shop_slug AND l.id = t.listing_id
       WHERE t.buyer_email = ? AND t.shop_slug = ? AND t.listing_id = ? AND s.published = 1 AND l.active = 1
       RETURNING thread_id AS id`
    ).bind(body, email, shop, listing),
  ]);
  return message.results[0]?.id ?? upsert.results[0]?.id ?? null;
}

export async function replyToShopThread(db: D1Database, email: string, id: string, body: string) {
  const [message] = await db.batch<{ id: string }>([
    db.prepare(
      `INSERT INTO market_shop_messages (thread_id, from_seller, body)
       SELECT t.id, (s.email = ?), ? FROM market_shop_threads t JOIN market_shops s ON s.slug = t.shop_slug
       WHERE t.id = ? AND (s.email = ? OR t.buyer_email = ?) RETURNING thread_id AS id`
    ).bind(email, body, id, email, email),
    db.prepare(
      `UPDATE market_shop_threads SET updated_at = unixepoch() WHERE id = ?
       AND (buyer_email = ? OR shop_slug = (SELECT slug FROM market_shops WHERE email = ?))`
    ).bind(id, email, email),
  ]);
  return message.results[0]?.id ?? null;
}
