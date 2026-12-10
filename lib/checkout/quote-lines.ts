// The cart lines of a checkout preview (sales tax, discount code), priced from the database. The
// checkout itself (app/api/checkout/session) prices again when the order is made.
import { getPiecesForCheckout } from '@/lib/catalog';
import { privateLineOk } from '@/lib/private-listings';
import { priceLine, toCents } from './pricing';

export interface QuoteItem {
  productId: number;
  qty: number;
  finish?: string;
  size?: string;
  text?: string;
  token?: string;
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export async function quoteLines(
  db: D1Database,
  raw: unknown
): Promise<{ ok: true; lines: { amountCents: number; reference: string }[] } | { ok: false; error: string; status: number }> {
  const items = (Array.isArray(raw) ? raw.slice(0, 30) : []) as QuoteItem[];
  if (!items.length) return { ok: false, error: 'Your cart is empty.', status: 400 };
  const pieces = await getPiecesForCheckout(db, items.map((l) => Number(l?.productId)));
  const lines: { amountCents: number; reference: string }[] = [];
  for (const l of items) {
    const found = pieces.get(Number(l?.productId));
    const qty = Number(l?.qty);
    if (!found || !Number.isInteger(qty) || qty < 1 || qty > 99) return { ok: false, error: 'A piece in your cart is no longer available.', status: 410 };
    const ok = found.privateToken
      ? privateLineOk({ private_token: found.privateToken, private_expires_at: found.privateExpiresAt }, l.token)
      : found.onCurrentMenu;
    if (!ok) return { ok: false, error: 'A piece in your cart is no longer available.', status: 410 };
    const priced = priceLine(found.piece, { finish: str(l.finish, 60), size: str(l.size, 60), text: str(l.text, 300) });
    if (!priced.ok) return { ok: false, error: priced.error, status: 400 };
    lines.push({ amountCents: toCents(priced.unitPrice) * qty, reference: `piece-${found.piece.id}` });
  }
  return { ok: true, lines };
}
