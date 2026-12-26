// The Guest Book: reviews and testimonials from buyers of delivered orders (migration 0048).
//
// Rules this code keeps (FTC rule on consumer reviews and testimonials, 16 CFR 465):
// - Only buyers of a delivered order can review it, once, through its private link or signed in.
// - Entries are published at once. Hiding removes the words (for breaking the content rules), never
//   the stars: every rating counts in the averages, so low ratings are not suppressed.
// - Only entries whose buyer ticked "You may quote me" are featured as testimonials.
// - Sales counts are real: paid orders that were not cancelled or refunded.

import { photosForEntries, reviewPhotoUrl, type EntryPhoto } from './review-photos';

export const REVIEW_WINDOW_DAYS = 90;
/** Reasons the maker may hide an entry's words; matches the review rules in /terms. */
export const HIDE_REASONS = [
  'Abusive, hateful or harassing',
  'Personal information about someone',
  'Not about this shop or order (spam)',
  'Unlawful or defamatory',
] as const;

type Row = Record<string, unknown>;

/** "Avery Rose Smith" -> "Avery S."; one word stays as is. Never the full surname. */
export function displayNameFor(fullName: string | null | undefined): string {
  const parts = (fullName ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'A verified buyer';
  const first = parts[0].slice(0, 30);
  if (parts.length === 1) return first;
  const initial = parts[parts.length - 1][0]?.toUpperCase();
  return initial ? `${first} ${initial}.` : first;
}

export function newReviewToken(): string {
  const b = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const sqlTime = (s: string) => Date.parse(s.includes('T') ? s : `${s.replace(' ', 'T')}Z`);

/** The order's private review token, created on first use. */
export async function ensureReviewToken(db: D1Database, orderId: number): Promise<string> {
  const row = await db.prepare('SELECT review_token FROM orders WHERE id = ?').bind(orderId).first<{ review_token: string | null }>();
  if (row?.review_token) return row.review_token;
  const token = newReviewToken();
  await db.prepare('UPDATE orders SET review_token = ? WHERE id = ? AND review_token IS NULL').bind(token, orderId).run();
  const again = await db.prepare('SELECT review_token FROM orders WHERE id = ?').bind(orderId).first<{ review_token: string }>();
  return again!.review_token;
}

export interface ReviewItem {
  productId: number;
  name: string;
  image: string | null;
}

export interface EntryInput {
  rating: number;
  comment: string;
  quoteOk: boolean;
  pieces: { productId: number; rating: number; comment: string }[];
}

export interface ReviewContext {
  orderId: number;
  displayName: string;
  items: ReviewItem[];
  /** Why the form is closed, or null when it's open. */
  closed: null | 'not-delivered' | 'too-late';
  existing: (EntryInput & { id: number; hidden: boolean; makerReply: string | null }) | null;
}

function reviewWindowOpen(deliveredAt: string | null, now: number): boolean {
  if (!deliveredAt) return false;
  return now - sqlTime(deliveredAt) <= REVIEW_WINDOW_DAYS * 86_400_000;
}

async function contextForOrder(db: D1Database, order: Row, now: number): Promise<ReviewContext> {
  const orderId = order.id as number;
  const pick = typeof order.artist_pick_extra_cents === 'number' ? await db
    .prepare('SELECT revealed_at FROM artist_pick_orders WHERE order_id = ?').bind(orderId).first<{ revealed_at: string | null }>() : null;
  const { results: items } = pick && !pick.revealed_at ? { results: [] as Row[] } : await db
    .prepare(
      `SELECT DISTINCT p.id AS product_id, p.name, p.images FROM order_items oi JOIN products p ON p.id = oi.product_id
        WHERE oi.order_id = ? ORDER BY oi.id`
    )
    .bind(orderId)
    .all<Row>();
  const entry = await db.prepare('SELECT * FROM guest_book WHERE order_id = ?').bind(orderId).first<Row>();
  let existing: ReviewContext['existing'] = null;
  if (entry) {
    const { results: pr } = await db.prepare('SELECT product_id, rating, comment FROM piece_ratings WHERE entry_id = ?').bind(entry.id).all<Row>();
    existing = {
      id: entry.id as number,
      rating: entry.rating as number,
      comment: entry.comment as string,
      quoteOk: Boolean(entry.quote_ok),
      hidden: Boolean(entry.hidden),
      makerReply: (entry.maker_reply as string | null) ?? null,
      pieces: pr.map((r) => ({ productId: r.product_id as number, rating: r.rating as number, comment: r.comment as string })),
    };
  }
  const delivered = order.status === 'delivered';
  return {
    orderId,
    displayName: displayNameFor(order.customer_name as string | null),
    items: items.map((r) => {
      let image: string | null = null;
      try {
        image = (JSON.parse((r.images as string) ?? '[]') as string[])[0] ?? null;
      } catch {
        image = null;
      }
      return { productId: r.product_id as number, name: r.name as string, image };
    }),
    closed: !delivered ? 'not-delivered' : reviewWindowOpen(order.delivered_at as string | null, now) ? null : 'too-late',
    existing,
  };
}

const ORDER_COLS = `o.*, c.name AS customer_name`;

/** The review form behind a private link; null for an unknown token. */
export async function getReviewContext(db: D1Database, token: string, now = Date.now()): Promise<ReviewContext | null> {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return null;
  const order = await db
    .prepare(`SELECT ${ORDER_COLS} FROM orders o LEFT JOIN customers c ON c.id = o.customer_id WHERE o.review_token = ?`)
    .bind(token)
    .first<Row>();
  return order ? contextForOrder(db, order, now) : null;
}

/** Signed-in buyer: their most recent delivered order (still in the window) that has this piece. */
export async function reviewableOrderFor(db: D1Database, customerId: number, productId: number, now = Date.now()): Promise<number | null> {
  const { results } = await db
    .prepare(
      `SELECT o.id, o.delivered_at FROM orders o JOIN order_items oi ON oi.order_id = o.id
        WHERE o.customer_id = ? AND oi.product_id = ? AND o.status = 'delivered'
          AND NOT EXISTS (SELECT 1 FROM artist_pick_orders a WHERE a.order_id = o.id AND a.revealed_at IS NULL)
        ORDER BY o.delivered_at DESC LIMIT 5`
    )
    .bind(customerId, productId)
    .all<Row>();
  const hit = results.find((r) => reviewWindowOpen(r.delivered_at as string | null, now));
  return hit ? (hit.id as number) : null;
}

/** Create or update the order's entry. Pieces not in the order are ignored. Returns the entry id. */
export async function saveEntry(db: D1Database, ctx: ReviewContext, input: EntryInput): Promise<{ id: number; created: boolean }> {
  const inOrder = new Set(ctx.items.map((i) => i.productId));
  const pieces = input.pieces.filter((p) => inOrder.has(p.productId));
  const customer = await db.prepare('SELECT customer_id FROM orders WHERE id = ?').bind(ctx.orderId).first<{ customer_id: number | null }>();
  let id: number;
  let created = false;
  if (ctx.existing) {
    id = ctx.existing.id;
    await db
      .prepare('UPDATE guest_book SET rating = ?, comment = ?, quote_ok = ?, display_name = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
      .bind(input.rating, input.comment, input.quoteOk ? 1 : 0, ctx.displayName, id)
      .run();
  } else {
    const row = await db
      .prepare(
        `INSERT INTO guest_book (order_id, customer_id, rating, comment, display_name, quote_ok) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(order_id) DO UPDATE SET rating = excluded.rating, comment = excluded.comment, quote_ok = excluded.quote_ok,
           updated_at = CURRENT_TIMESTAMP
         RETURNING id`
      )
      .bind(ctx.orderId, customer?.customer_id ?? null, input.rating, input.comment, ctx.displayName, input.quoteOk ? 1 : 0)
      .first<{ id: number }>();
    id = row!.id;
    created = true;
  }
  await db.batch([
    db.prepare('DELETE FROM piece_ratings WHERE entry_id = ?').bind(id),
    ...pieces.map((p) =>
      db.prepare('INSERT INTO piece_ratings (entry_id, product_id, rating, comment) VALUES (?, ?, ?, ?)').bind(id, p.productId, p.rating, p.comment)
    ),
  ]);
  return { id, created };
}

// ── What the shop shows ────────────────────────────────────────────────────────

export interface Rating {
  average: number;
  count: number;
}

/** Star averages for pieces (every rating counts, hidden or not). */
export async function pieceRatings(db: D1Database, productIds: number[]): Promise<Map<number, Rating>> {
  const ids = [...new Set(productIds)].filter((n) => Number.isInteger(n));
  if (!ids.length) return new Map();
  const { results } = await db
    .prepare(`SELECT product_id, AVG(rating) AS avg, COUNT(*) AS n FROM piece_ratings WHERE product_id IN (${ids.map(() => '?').join(',')}) GROUP BY product_id`)
    .bind(...ids)
    .all<Row>();
  return new Map(results.map((r) => [r.product_id as number, { average: Number(r.avg), count: Number(r.n) }]));
}

export async function shopRating(db: D1Database): Promise<Rating> {
  const r = await db.prepare('SELECT AVG(rating) AS avg, COUNT(*) AS n FROM guest_book').first<Row>().catch(() => null);
  return { average: Number(r?.avg ?? 0), count: Number(r?.n ?? 0) };
}

export interface PublicReview {
  id: number;
  name: string;
  rating: number;
  comment: string;
  date: string;
  hiddenReason: string | null;
  makerReply: string | null;
  /** The buyer's photo of this piece, once the shop approved it, and never on a hidden review (lib/review-photos.ts). */
  photo: string | null;
}

/** A piece's reviews, newest first. Hidden entries keep their stars but lose their words and name. */
export async function pieceReviews(db: D1Database, productId: number, limit = 20): Promise<PublicReview[]> {
  const { results } = await db
    .prepare(
      `SELECT g.id, g.display_name, g.hidden, g.hidden_reason, g.maker_reply, g.created_at, pr.rating, pr.comment, rp.id AS photo_id
         FROM piece_ratings pr JOIN guest_book g ON g.id = pr.entry_id
         LEFT JOIN review_photos rp ON rp.entry_id = pr.entry_id AND rp.product_id = pr.product_id AND rp.status = 'approved'
        WHERE pr.product_id = ? ORDER BY g.created_at DESC, g.id DESC LIMIT ?`
    )
    .bind(productId, limit)
    .all<Row>();
  return results.map((r) => ({
    id: r.id as number,
    name: r.hidden ? 'A verified buyer' : (r.display_name as string),
    rating: r.rating as number,
    comment: r.hidden ? '' : (r.comment as string),
    date: (r.created_at as string) ?? '',
    hiddenReason: r.hidden ? ((r.hidden_reason as string | null) ?? 'Removed for breaking the review rules') : null,
    makerReply: (r.maker_reply as string | null) ?? null,
    photo: !r.hidden && r.photo_id != null ? reviewPhotoUrl(r.photo_id as number) : null,
  }));
}

/** Featured testimonials: quotable, not hidden, with words, 4 or 5 stars, newest first. */
export async function testimonials(db: D1Database, limit = 3): Promise<PublicReview[]> {
  const { results } = await db
    .prepare(
      `SELECT id, display_name, rating, comment, created_at, maker_reply FROM guest_book
        WHERE quote_ok = 1 AND hidden = 0 AND rating >= 4 AND length(trim(comment)) > 0
        ORDER BY created_at DESC, id DESC LIMIT ?`
    )
    .bind(limit)
    .all<Row>()
    .catch(() => ({ results: [] as Row[] }));
  return results.map((r) => ({
    id: r.id as number,
    name: r.display_name as string,
    rating: r.rating as number,
    comment: r.comment as string,
    date: (r.created_at as string) ?? '',
    hiddenReason: null,
    makerReply: (r.maker_reply as string | null) ?? null,
    photo: null,
  }));
}

export const SOLD_STATUSES = `('pending', 'processing', 'ready_for_pickup', 'shipped', 'out_for_delivery', 'delivered')`;

export async function salesCountMin(db: D1Database): Promise<number> {
  const r = await db.prepare('SELECT sales_count_min FROM shop_settings WHERE id = 1').first<{ sales_count_min: number }>().catch(() => null);
  return Number(r?.sales_count_min ?? 10);
}

/** Units sold per piece (paid, not cancelled or refunded). */
export async function piecesSold(db: D1Database, productIds: number[]): Promise<Map<number, number>> {
  const ids = [...new Set(productIds)].filter((n) => Number.isInteger(n));
  if (!ids.length) return new Map();
  const { results } = await db
    .prepare(
      `SELECT oi.product_id, SUM(oi.quantity) AS n FROM order_items oi JOIN orders o ON o.id = oi.order_id
        WHERE o.status IN ${SOLD_STATUSES} AND oi.product_id IN (${ids.map(() => '?').join(',')}) GROUP BY oi.product_id`
    )
    .bind(...ids)
    .all<Row>();
  return new Map(results.map((r) => [r.product_id as number, Number(r.n)]));
}

/** Paid orders that were not cancelled or refunded. */
export async function ordersCount(db: D1Database): Promise<number> {
  const r = await db.prepare(`SELECT COUNT(*) AS n FROM orders WHERE status IN ${SOLD_STATUSES}`).first<{ n: number }>().catch(() => null);
  return Number(r?.n ?? 0);
}

// ── Admin ──────────────────────────────────────────────────────────────────────

export interface AdminEntry {
  id: number;
  orderId: number;
  name: string;
  rating: number;
  comment: string;
  quoteOk: boolean;
  hidden: boolean;
  hiddenReason: string | null;
  makerReply: string | null;
  createdAt: string;
  pieces: { productId: number; name: string; rating: number; comment: string; photo: EntryPhoto | null }[];
}

export async function listEntries(db: D1Database, limit = 200): Promise<AdminEntry[]> {
  const { results } = await db.prepare('SELECT * FROM guest_book ORDER BY created_at DESC, id DESC LIMIT ?').bind(limit).all<Row>();
  if (!results.length) return [];
  const ids = results.map((r) => r.id as number);
  const { results: pr } = await db
    .prepare(
      `SELECT pr.entry_id, pr.product_id, pr.rating, pr.comment, p.name FROM piece_ratings pr JOIN products p ON p.id = pr.product_id
        WHERE pr.entry_id IN (${ids.map(() => '?').join(',')})`
    )
    .bind(...ids)
    .all<Row>();
  const photos = await photosForEntries(db, ids).catch(() => new Map<number, EntryPhoto[]>());
  return results.map((r) => ({
    id: r.id as number,
    orderId: r.order_id as number,
    name: r.display_name as string,
    rating: r.rating as number,
    comment: r.comment as string,
    quoteOk: Boolean(r.quote_ok),
    hidden: Boolean(r.hidden),
    hiddenReason: (r.hidden_reason as string | null) ?? null,
    makerReply: (r.maker_reply as string | null) ?? null,
    createdAt: (r.created_at as string) ?? '',
    pieces: pr
      .filter((p) => p.entry_id === r.id)
      .map((p) => ({
        productId: p.product_id as number,
        name: p.name as string,
        rating: p.rating as number,
        comment: p.comment as string,
        photo: photos.get(r.id as number)?.find((ph) => ph.productId === p.product_id) ?? null,
      })),
  }));
}

export async function setReply(db: D1Database, id: number, reply: string): Promise<void> {
  await db
    .prepare('UPDATE guest_book SET maker_reply = ?, maker_reply_at = CASE WHEN ? IS NULL THEN NULL ELSE CURRENT_TIMESTAMP END WHERE id = ?')
    .bind(reply || null, reply || null, id)
    .run();
}

export async function setHidden(db: D1Database, id: number, hidden: boolean, reason: string | null): Promise<void> {
  await db.prepare('UPDATE guest_book SET hidden = ?, hidden_reason = ? WHERE id = ?').bind(hidden ? 1 : 0, hidden ? reason : null, id).run();
}

/** What the review form sends. Throws nothing; returns an error message instead. */
export function validateEntry(body: unknown): { ok: true; value: EntryInput } | { ok: false; error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const stars = (v: unknown) => (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 5 ? (v as number) : null);
  const rating = stars(b.rating);
  if (!rating) return { ok: false, error: 'Choose 1 to 5 stars for your overall experience.' };
  const comment = typeof b.comment === 'string' ? b.comment.trim() : '';
  if (comment.length > 1500) return { ok: false, error: 'Your comment can be at most 1,500 characters.' };
  const raw = Array.isArray(b.pieces) ? b.pieces.slice(0, 30) : [];
  const pieces: EntryInput['pieces'] = [];
  for (const p of raw) {
    const o = (p ?? {}) as Record<string, unknown>;
    const r = stars(o.rating);
    if (!Number.isInteger(o.productId) || !r) continue; // a piece left unrated is simply skipped
    const c = typeof o.comment === 'string' ? o.comment.trim() : '';
    if (c.length > 600) return { ok: false, error: 'A piece comment can be at most 600 characters.' };
    pieces.push({ productId: o.productId as number, rating: r, comment: c });
  }
  return { ok: true, value: { rating, comment, quoteOk: b.quoteOk === true, pieces } };
}
