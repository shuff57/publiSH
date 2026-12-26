import { readDollars } from './owner-input';

export interface ShopListing {
  shop_slug: string;
  id: string;
  name: string;
  description: string;
  price_cents: number;
  sample_photo: string;
  active: number;
}

export interface ShopPhoto {
  id: string;
  listing_id: string;
  alt: string;
}

type CatalogListing = ShopListing & { shop_name: string; photo_id: string | null; photo_alt: string | null };

export const MARKET_SHOP_PHOTO_LIMIT = 4;
const LISTING_LIMIT = 50;

export async function browseShopListings(db: D1Database, search: string) {
  const filter = search.replace(/[\\%_]/g, '\\$&');
  return (await db.prepare(
    `SELECT l.*, s.name AS shop_name, p.id AS photo_id, p.alt AS photo_alt
     FROM market_shop_listings l JOIN market_shops s ON s.slug = l.shop_slug
     LEFT JOIN market_shop_photos p ON p.id = (
       SELECT id FROM market_shop_photos WHERE shop_slug = l.shop_slug AND listing_id = l.id ORDER BY added_at, rowid LIMIT 1
     )
     WHERE s.published = 1 AND l.active = 1
       AND (l.name || ' ' || l.description || ' ' || s.name) LIKE ? ESCAPE '\\'
     ORDER BY l.created_at DESC, l.shop_slug, l.id LIMIT 60`
  ).bind('%' + filter + '%').all<CatalogListing>()).results;
}

export async function shopListings(db: D1Database, slug: string, activeOnly: boolean) {
  const result = await db.prepare(
    'SELECT * FROM market_shop_listings WHERE shop_slug = ? AND (active = 1 OR ? = 0) ORDER BY id != \'first\', created_at DESC, id'
  ).bind(slug, Number(activeOnly)).all<ShopListing>();
  return result.results;
}

export const ownedShopListing = (db: D1Database, email: string, id: string) => db.prepare(
  'SELECT l.* FROM market_shop_listings l JOIN market_shops s ON s.slug = l.shop_slug WHERE s.email = ? AND l.id = ?'
).bind(email, id).first<ShopListing>();

export const publicShopListing = (db: D1Database, slug: string, id: string) => db.prepare(
  'SELECT l.* FROM market_shop_listings l JOIN market_shops s ON s.slug = l.shop_slug WHERE s.published = 1 AND l.active = 1 AND l.shop_slug = ? AND l.id = ?'
).bind(slug, id).first<ShopListing>();

export async function saveShopListing(db: D1Database, email: string, id: string, form: FormData) {
  const name = String(form.get('name') ?? '').trim();
  const description = String(form.get('description') ?? '').trim();
  const price = readDollars(String(form.get('price') ?? ''));
  if (!name || name.length > 100 || !description || description.length > 800 || price === null || price < 50) return null;
  const active = form.get('action') === 'publish' ? 1 : 0;
  if (id) {
    return db.prepare(
      `UPDATE market_shop_listings SET name = ?, description = ?, price_cents = ?, active = ?
       WHERE id = ? AND shop_slug = (SELECT slug FROM market_shops WHERE email = ?) RETURNING id`
    ).bind(name, description, price, active, id, email).first<{ id: string }>();
  }
  return db.prepare(
    `INSERT INTO market_shop_listings (shop_slug, id, name, description, price_cents, active)
     SELECT s.slug, ?, ?, ?, ?, ? FROM market_shops s WHERE s.email = ?
       AND (SELECT COUNT(*) FROM market_shop_listings WHERE shop_slug = s.slug) < ?
     RETURNING id`
  ).bind(crypto.randomUUID(), name, description, price, active, email, LISTING_LIMIT).first<{ id: string }>();
}

export async function shopPhotos(db: D1Database, slug: string, id?: string) {
  const query = 'SELECT id, listing_id, alt FROM market_shop_photos WHERE shop_slug = ?';
  const order = ' ORDER BY added_at, rowid';
  const statement = id ? db.prepare(query + ' AND listing_id = ?' + order).bind(slug, id) : db.prepare(query + order).bind(slug);
  return (await statement.all<ShopPhoto>()).results;
}

export const addShopPhoto = (db: D1Database, email: string, listing: ShopListing, id: string, key: string, alt: string) =>
  db.prepare(
    `INSERT INTO market_shop_photos (id, shop_slug, listing_id, object_key, alt)
     SELECT ?, l.shop_slug, l.id, ?, ? FROM market_shop_listings l JOIN market_shops s ON s.slug = l.shop_slug
     WHERE l.shop_slug = ? AND l.id = ? AND s.email = ?
       AND (SELECT COUNT(*) FROM market_shop_photos WHERE shop_slug = l.shop_slug AND listing_id = l.id) < ?
     RETURNING id`
  ).bind(id, key, alt, listing.shop_slug, listing.id, email, MARKET_SHOP_PHOTO_LIMIT).first<{ id: string }>();

export const removeShopPhoto = (db: D1Database, email: string, listing: string, id: string) => db.prepare(
  `DELETE FROM market_shop_photos WHERE id = ? AND listing_id = ?
   AND shop_slug = (SELECT slug FROM market_shops WHERE email = ?) RETURNING object_key`
).bind(id, listing, email).first<{ object_key: string }>();

export const readShopPhoto = (db: D1Database, id: string, email: string | null) => db.prepare(
  `SELECT p.object_key
   FROM market_shop_photos p JOIN market_shops s ON s.slug = p.shop_slug
   JOIN market_shop_listings l ON l.shop_slug = p.shop_slug AND l.id = p.listing_id
   WHERE p.id = ? AND ((s.published = 1 AND l.active = 1) OR s.email = ?)`
).bind(id, email).first<{ object_key: string }>();
