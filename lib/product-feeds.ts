// Product feeds (decided 2026-12-12, social tools item 2): one address per network that a shop's owner pastes once into
// Google Merchant Center (free listings), a Pinterest catalog or a Meta catalog (Facebook and Instagram). Each network
// fetches it on its own schedule, so the feed is always the shop's own product list as it is now.
//
// The feed is public, so it holds nothing a visitor can't already see on the product page, and only what a buyer can
// really order there (what checkout accepts, app/api/checkout/session):
//   - a shown, unarchived piece on the CURRENT menu (a past menu's piece has a page but can't be bought),
//   - never a private listing (/p/<token>) or a piece on a draft menu,
//   - with a photo the networks can fetch, and a price above 0.
// Each piece gives its name, words, price (the one the page gives search engines), in or out of stock, photos, link, the shop's name and "new". Never
// a quantity, a stock count, a cost or anything from admin.
//
// Empty (a valid feed with no items) unless the shop takes real orders: production, not a preview, and live by the
// Go Live switch. An empty feed takes the products off the network; a failing one would leave them up for weeks.
import { isOpenPreview } from './preview';
import { rowToPiece } from './catalog';
import type { Piece } from './catalog-types';
import { piecePath } from './storefront';

export type FeedNetwork = 'google' | 'pinterest' | 'meta';

export const FEED_NETWORKS: { key: FeedNetwork; label: string; where: string }[] = [
  {
    key: 'google',
    label: 'Google (free listings in Search and Shopping)',
    where: 'In Google Merchant Center: Products → Add products → Add from a file → Add a link to a file. Paste this, and choose a daily fetch.',
  },
  {
    key: 'pinterest',
    label: 'Pinterest catalog',
    where: 'In Pinterest Business: Ads → Catalogs → Create data source → Add data source URL. Paste this, with US dollars as the currency.',
  },
  {
    key: 'meta',
    label: 'Facebook and Instagram (Meta catalog)',
    where: 'In Meta Commerce Manager: your catalog → Data sources → Add items → Data feed → Use a URL. Paste this, and choose a daily schedule.',
  },
];

/** The feed's address on the site, e.g. /feeds/google.xml. */
export const feedPath = (n: FeedNetwork) => `/feeds/${n}.xml`;

/** The network for a file name under /feeds/, or null. */
export function feedNetwork(file: string): FeedNetwork | null {
  const m = /^(google|pinterest|meta)\.xml$/.exec(file);
  return m ? (m[1] as FeedNetwork) : null;
}

// The tightest of the three networks' limits (Google: title 150, description 5000, brand 70; ten more photos).
const TITLE_MAX = 150;
const DESCRIPTION_MAX = 5000;
const BRAND_MAX = 70;
const MORE_PHOTOS = 10;
/** The most pieces one feed lists (far more than a handmade shop has; it bounds each fetch). */
export const FEED_MAX_ITEMS = 5000;
/** The address checks in lib/sitemap.ts: a piece's slug as it is linked from the sitemap. */
const SLUG = /^[a-z0-9][a-z0-9-]*$/;

/**
 * Whether the shop takes real orders now, so its products may go out to the networks. The Go Live switch is read here
 * itself (lib/go-live.ts getShopStatus counts a failed read as live, so a hiccup never closes a shop): no settings row,
 * or live not 1, is closed; a failed read THROWS, so the route answers 503 and the networks keep what they had. An empty
 * feed would take every product off until their next fetch.
 */
export async function feedsOpen(db: D1Database, env: Record<string, string | undefined> = process.env as Record<string, string | undefined>): Promise<boolean> {
  if (env.SHOP_ENV !== 'production' || isOpenPreview(env)) return false;
  const row = await db.prepare('SELECT live FROM shop_settings WHERE id = 1').first<{ live: number | null }>();
  return Number(row?.live) === 1;
}

/** Pieces a buyer can order from the product page now (see the top of this file), in menu order. Photos are checked later. */
export async function feedPieces(db: D1Database): Promise<Piece[]> {
  const { results } = await db
    .prepare(
      `SELECT p.id, p.slug, p.name, p.menu_id, p.course, p.short, p.description, p.material, p.care, p.price, p.images,
              p.finishes, p.size_options, p.option1_name, p.option2_name, p.personalization, p.stock_kind, p.stock_qty,
              p.stock_total, p.lead_days, p.visible, p.position
       FROM products p JOIN menus m ON m.id = p.menu_id
       WHERE m.status = 'current' AND p.visible = 1 AND p.archived_at IS NULL AND p.private_token IS NULL
       ORDER BY p.position, p.id LIMIT ${FEED_MAX_ITEMS}`
    )
    .all<Record<string, unknown>>();
  return (results ?? []).map(rowToPiece).filter((p) => SLUG.test(p.slug));
}

/**
 * The feed's price: the piece's own price, the one the product page gives search engines (productJsonLd in
 * app/piece/[slug]/page.tsx), which Merchant Center checks the feed against. A choice that costs more is added in the cart.
 */
export function feedPrice(p: Piece): number {
  return p.price;
}

/** Sold out the way checkout counts it: a limited run or a ready stock with none left. Made to order never is. */
export function inStock(p: Piece): boolean {
  if (p.stock.kind === 'limited') return p.stock.remaining > 0;
  if (p.stock.kind === 'in-stock') return p.stock.qty > 0;
  return true;
}

/**
 * Photo addresses a network can fetch: the site's own uploads (made 1200 wide, lib/image-widths.ts) and https photos,
 * never a drawing (SVG, which none of them take) or anything else.
 */
export function feedPhotos(images: string[], origin: string): string[] {
  const out: string[] = [];
  for (const src of images) {
    const url = typeof src === 'string' ? photoUrl(src, origin) : null;
    if (url) out.push(url);
    if (out.length > MORE_PHOTOS) break;
  }
  return out;
}

/** A web host's name: letters, digits, dots and dashes, ending in a word of letters. */
const HOST = /^[a-z0-9.-]+\.[a-z]{2,63}$/;
/** What a built address may hold: printable ASCII only (a control character or a space would break the feed). */
const PRINTABLE = /^[\x21-\x7E]+$/;
const UPLOADS = '/api/images/products/';

/**
 * One photo's address, built by the URL parser (which encodes anything odd) and checked after: the site's own upload at
 * 1200 wide, or an https photo on a web host; never a drawing, and never anything with a character a feed can't hold.
 */
function photoUrl(src: string, origin: string): string | null {
  let u: URL;
  try {
    u = src.startsWith('/') ? new URL(src, origin) : new URL(src);
  } catch {
    return null;
  }
  if (src.startsWith('/')) {
    // Checked on the parsed path (the parser turns %2e%2e into a step up), and never with '..' at all: the image route
    // refuses those keys, so the network would only find a 404.
    if (u.origin !== origin || !u.pathname.startsWith(UPLOADS) || src.includes('..')) return null;
    u.searchParams.set('w', '1200');
  } else if (u.protocol !== 'https:' || u.username || u.password || u.port || !HOST.test(u.hostname)) {
    return null;
  }
  if (/\.svg$/i.test(u.pathname)) return null;
  // A backstop: the parser already encodes control characters and spaces, so this should never refuse anything.
  return PRINTABLE.test(u.href) ? u.href : null;
}

/** Plain text for XML 1.0: no control characters (one would fail the whole feed), no lone surrogates, spaces tidied. */
export function plainText(s: string, max: number): string {
  const clean = s
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uFFFE\uFFFF]/g, '')
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
    .replace(/[ \t]+/g, ' ')
    .trim();
  if (clean.length <= max) return clean;
  // Never cut a pair of surrogates in half.
  const cut = clean.slice(0, max - 1);
  return `${/[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut}…`;
}

export const xmlEscape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

const tag = (name: string, value: string) => `      <g:${name}>${xmlEscape(value)}</g:${name}>`;

/** Whether a piece from feedPieces goes in: a photo a network can fetch, a name, and a price above 0. */
export function feedable(p: Piece, origin: string): boolean {
  const price = feedPrice(p);
  return feedPhotos(p.images, origin).length > 0 && price > 0 && Number.isFinite(price) && plainText(p.name, TITLE_MAX) !== '';
}

/** One feed, RSS 2.0 with Google's product fields (all three networks read this shape). */
export function feedXml(n: FeedNetwork, o: { pieces: Piece[]; origin: string; shopName: string; storefront?: 'drop' }): string {
  const brand = plainText(o.shopName, BRAND_MAX);
  const items: string[] = [];
  for (const p of o.pieces) {
    if (!feedable(p, o.origin)) continue;
    const photos = feedPhotos(p.images, o.origin);
    const price = feedPrice(p);
    const title = plainText(p.name, TITLE_MAX);
    const available = inStock(p);
    const lines = [
      tag('id', `piece-${p.id}`),
      tag('title', title),
      tag('description', plainText(p.story || p.short || p.name, DESCRIPTION_MAX) || title),
      tag('link', `${o.origin}${piecePath(o, p.slug)}`),
      tag('image_link', photos[0]),
      ...photos.slice(1).map((u) => tag('additional_image_link', u)),
      // Google spells these with an underscore; Pinterest and Meta with a space.
      tag('availability', n === 'google' ? (available ? 'in_stock' : 'out_of_stock') : available ? 'in stock' : 'out of stock'),
      tag('price', `${price.toFixed(2)} USD`),
      ...(brand ? [tag('brand', brand)] : []),
      tag('condition', 'new'),
      // Handmade pieces have no barcode or maker's part number; Google asks to be told so.
      ...(n === 'google' ? [tag('identifier_exists', 'no')] : []),
    ];
    items.push(`    <item>\n${lines.join('\n')}\n    </item>`);
  }
  const name = xmlEscape(plainText(o.shopName, 200));
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">
  <channel>
    <title>${name}</title>
    <link>${xmlEscape(o.origin)}</link>
    <description>Products from ${name}</description>
${items.join('\n')}${items.length ? '\n' : ''}  </channel>
</rss>
`;
}
