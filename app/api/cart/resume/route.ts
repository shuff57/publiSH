import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { isSameOrigin } from '@/lib/same-origin';
import { limitByIp } from '@/lib/rate-limit';
import { getPiecesForCheckout } from '@/lib/catalog';
import { priceLine } from '@/lib/checkout/pricing';
import { MAX_TOKEN, readResumeToken } from '@/lib/cart-reminders';

export const dynamic = 'force-dynamic';

const answer = (status: number, body: object) => NextResponse.json(body, { status, headers: { 'cache-control': 'private, no-store' } });

// POST /api/cart/resume  body: { token }: the cart a reminder's link carries (lib/cart-reminders.ts resumeToken), as
// cart lines priced from the shop now. The token is checked (signed by this site for this, not edited, not expired);
// a piece no longer for sale, or whose options no longer exist, is left out quietly. Reading changes nothing.
export async function POST(req: Request) {
  if (!isSameOrigin(req)) return answer(403, { success: false, error: 'Forbidden' });
  const limited = await limitByIp(req, 'cartRemind');
  if (limited) return limited;
  const raw = await req.text().catch(() => '');
  if (raw.length > MAX_TOKEN + 64) return answer(413, { success: false, error: 'That link is not valid.' });
  let token: unknown;
  try {
    token = (JSON.parse(raw) as { token?: unknown })?.token;
  } catch {
    token = null;
  }
  const lines = await readResumeToken(token);
  if (!lines) return answer(404, { success: false, error: 'This link has expired or is not valid. Your cart is still on the shop: add the pieces again.' });
  const db = getD1();
  const pieces = await getPiecesForCheckout(db, lines.map((l) => l.productId));
  const items = [];
  for (const l of lines) {
    const found = pieces.get(l.productId);
    if (!found || found.privateToken || !found.onCurrentMenu) continue;
    // Sold out since: left out (checkout would refuse it anyway).
    const s = found.piece.stock;
    if ((s.kind === 'limited' && s.remaining < 1) || (s.kind === 'in-stock' && s.qty < 1)) continue;
    const priced = priceLine(found.piece, { finish: l.finish ?? '', size: l.size ?? '', text: '' });
    if (!priced.ok) continue;
    items.push({
      productId: found.piece.id,
      slug: found.piece.slug,
      name: found.piece.name,
      image: found.piece.images[0] ?? null,
      price: priced.unitPrice,
      qty: l.qty,
      variant: [l.finish ?? '', l.size ?? '', ''].join('|'),
      optionsLabel: priced.label,
      choice: { finish: l.finish, size: l.size },
    });
  }
  return answer(200, { success: true, data: { items, left: lines.length - items.length } });
}
