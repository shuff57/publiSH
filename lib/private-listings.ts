// Private listings for custom prints (Admin → Custom, migration 0046). The maker quotes by email, then
// sends the customer a secret link (/p/<token>). The listing is an ordinary piece row with no menu, a
// token, a one-off stock of 1 and an optional expiry, so cart, checkout, stock and order emails need
// nothing special beyond checking the token (getPiecesForCheckout + the checkout route).
import { archivePiece, rowToPiece, savePiece } from './catalog';
import type { Piece } from './catalog-types';

export type ListingStatus = 'open' | 'paid' | 'expired';

export interface PrivateListing {
  piece: Piece;
  token: string;
  /** Admin-only: who the quote is for. */
  forNote: string;
  /** ISO date-time, or null for never. */
  expiresAt: string | null;
  status: ListingStatus;
  createdAt: string;
}

export interface ListingInput {
  name: string;
  story: string;
  price: number;
  images: string[];
  forNote: string;
  /** YYYY-MM-DD (expires at the end of that day, UTC) or null. */
  expiresOn: string | null;
}

export const DEFAULT_EXPIRY_DAYS = 30;

type Row = Record<string, unknown>;

const PIECE_COLS = `id, slug, name, menu_id, course, short, description, material, care, price, images,
  finishes, size_options, option1_name, option2_name, personalization, stock_kind, stock_qty, stock_total, lead_days, visible, position`;
const COLS = `${PIECE_COLS}, private_token, private_for, private_expires_at, created_at`;

const sqlTime = (s: string) => Date.parse(s.includes('T') ? s : `${s.replace(' ', 'T')}Z`);

export function isExpired(expiresAt: string | null, now = Date.now()): boolean {
  return expiresAt !== null && sqlTime(expiresAt) <= now;
}

function toListing(r: Row, now = Date.now()): PrivateListing {
  const piece = rowToPiece(r);
  const expiresAt = (r.private_expires_at as string | null) ?? null;
  const paid = piece.stock.kind === 'limited' && piece.stock.remaining <= 0;
  return {
    piece,
    token: r.private_token as string,
    forNote: (r.private_for as string) ?? '',
    expiresAt,
    status: paid ? 'paid' : isExpired(expiresAt, now) ? 'expired' : 'open',
    createdAt: (r.created_at as string) ?? '',
  };
}

export function newToken(): string {
  const b = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const expirySql = (on: string | null) => (on ? `${on} 23:59:59` : null);

/** Create (no id) or update a listing. A paid listing keeps its stock at 0, so it can never sell twice. */
export async function saveListing(db: D1Database, input: ListingInput, id?: number): Promise<number> {
  let remaining = 1;
  if (id) {
    const cur = await db.prepare('SELECT stock_qty FROM products WHERE id = ? AND private_token IS NOT NULL').bind(id).first<{ stock_qty: number }>();
    if (!cur) throw new Error('Not a private listing');
    remaining = Math.max(0, Math.min(1, Number(cur.stock_qty)));
  }
  const pieceId = await savePiece(
    db,
    {
      name: input.name, menuId: null, course: '', short: '', story: input.story, material: '', care: '',
      price: input.price, images: input.images, finishes: [], sizes: [], personalization: null,
      stock: { kind: 'limited', total: 1, remaining }, visible: true,
    },
    id
  );
  if (id) {
    await db.prepare('UPDATE products SET private_for = ?, private_expires_at = ? WHERE id = ?')
      .bind(input.forNote, expirySql(input.expiresOn), id).run();
  } else {
    await db.prepare('UPDATE products SET private_token = ?, private_for = ?, private_expires_at = ? WHERE id = ?')
      .bind(newToken(), input.forNote, expirySql(input.expiresOn), pieceId).run();
  }
  return pieceId;
}

export async function listListings(db: D1Database): Promise<PrivateListing[]> {
  const { results } = await db
    .prepare(`SELECT ${COLS} FROM products WHERE private_token IS NOT NULL AND archived_at IS NULL ORDER BY id DESC`)
    .all<Row>();
  return results.map((r) => toListing(r));
}

export async function getListing(db: D1Database, id: number): Promise<PrivateListing | null> {
  const r = await db.prepare(`SELECT ${COLS} FROM products WHERE id = ? AND private_token IS NOT NULL AND archived_at IS NULL`).bind(id).first<Row>();
  return r ? toListing(r) : null;
}

/** The public view behind the secret link. Archived listings are gone. */
export async function getListingByToken(db: D1Database, token: string): Promise<PrivateListing | null> {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return null;
  const r = await db.prepare(`SELECT ${COLS} FROM products WHERE private_token = ? AND archived_at IS NULL`).bind(token).first<Row>();
  return r ? toListing(r) : null;
}

export async function archiveListing(db: D1Database, id: number): Promise<void> {
  await archivePiece(db, id);
}

/** Server-side check for a cart line that claims a private listing. */
export function privateLineOk(row: { private_token?: unknown; private_expires_at?: unknown }, token: unknown, now = Date.now()): boolean {
  if (typeof row.private_token !== 'string' || !row.private_token) return false;
  if (typeof token !== 'string' || token !== row.private_token) return false;
  return !isExpired((row.private_expires_at as string | null) ?? null, now);
}
