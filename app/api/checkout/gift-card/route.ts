import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { isSameOrigin } from '@/lib/same-origin';
import { tooManyRequests } from '@/lib/rate-limit';
import { bodyTooBig } from '@/lib/body-size';
import { giftCardsUsable, isExpired } from '@/lib/gift-redeem';
import { checkGiftCode } from '@/lib/gift-code-check';

export const dynamic = 'force-dynamic';

const answer = (status: number, body: object) => NextResponse.json(body, { status, headers: { 'cache-control': 'private, no-store' } });

// POST /api/checkout/gift-card  body: { code }: checkout's gift card field. Answers the card's last 4 characters and its
// balance, so the page can show what it pays; checkout checks it again (and holds the amount) on Pay.
export async function POST(req: Request) {
  if (!isSameOrigin(req)) return answer(403, { success: false, error: 'Forbidden' });
  const big = bodyTooBig(req, 512);
  if (big) return big;
  // 404 wherever checkout hides the field (lib/gift-redeem.ts giftCardsUsable).
  if (!(await giftCardsUsable(getD1()))) return answer(404, { success: false, error: 'Not found' });
  let code: unknown = null;
  try {
    code = (JSON.parse(await req.text()) as { code?: unknown })?.code;
  } catch {}
  const r = await checkGiftCode(getD1(), req, code);
  if (!r.ok) return r.status === 429 ? tooManyRequests(r.retryAfterSec ?? 60) : answer(404, { success: false, error: r.error });
  if (isExpired(r.card)) return answer(422, { success: false, error: `This promotional gift card expired on ${r.card.expiresAt}.` });
  if (r.card.spendableCents <= 0)
    return answer(422, { success: false, error: r.card.balanceCents > 0 ? 'This gift card can be used an hour after it was bought. Please try again soon.' : 'This gift card has nothing left on it.' });
  return answer(200, { success: true, data: { last4: r.card.last4, balanceCents: r.card.spendableCents } });
}
