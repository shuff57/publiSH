import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { isSameOrigin } from '@/lib/same-origin';
import { tooManyRequests } from '@/lib/rate-limit';
import { bodyTooBig } from '@/lib/body-size';
import { sellsOrSold, site } from '@/lib/site';
import { GIFT_CARDS_SELLABLE } from '@/lib/gift-cards';
import { checkGiftCode } from '@/lib/gift-code-check';
import { isExpired } from '@/lib/gift-redeem';
import { promoFront } from '@/lib/email/templates/gift-card';

export const dynamic = 'force-dynamic';

const answer = (status: number, body: object) => NextResponse.json(body, { status, headers: { 'cache-control': 'private, no-store' } });

// POST /api/gift-cards/balance  body: { code }: a gift card's balance, and nothing else (no name, email or history).
// Guessing is slowed per address and for the whole site; only misses count (lib/gift-code-check.ts).
export async function POST(req: Request) {
  if (!GIFT_CARDS_SELLABLE || !sellsOrSold() || site().showcase) return answer(404, { success: false, error: 'Not found' });
  if (!isSameOrigin(req)) return answer(403, { success: false, error: 'Forbidden' });
  const big = bodyTooBig(req, 512);
  if (big) return big;
  let code: unknown = null;
  try {
    code = (JSON.parse(await req.text()) as { code?: unknown })?.code;
  } catch {}
  const r = await checkGiftCode(getD1(), req, code);
  if (!r.ok) return r.status === 429 ? tooManyRequests(r.retryAfterSec ?? 60) : answer(404, { success: false, error: r.error });
  return answer(200, { success: true, data: { balanceCents: isExpired(r.card) ? 0 : r.card.balanceCents, ...(r.card.expiresAt ? { expiresAt: r.card.expiresAt, expired: isExpired(r.card), front: promoFront(r.card.expiresAt) } : {}) } });
}
