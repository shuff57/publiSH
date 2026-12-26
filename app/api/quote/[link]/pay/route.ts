import { NextResponse } from 'next/server';
import { isSameOrigin, isSessionOrigin } from '@/lib/same-origin';
import { auth } from '@/lib/auth/config';
import { getD1 } from '@/lib/db';
import { getShopStatus } from '@/lib/go-live';
import { site } from '@/lib/site';
import { limitByIp } from '@/lib/rate-limit';
import { bodyTooBig } from '@/lib/body-size';
import { readQuoteLink } from '@/lib/quotes';
import { payQuote } from '@/lib/quote-pay';

export const dynamic = 'force-dynamic';

const answer = (status: number, body: object) => NextResponse.json(body, { status, headers: { 'cache-control': 'private, no-store' } });

// POST /api/quote/<link>/pay  body: { shipping?, reuse? }: starts paying a quote (lib/quote-pay.ts): the order and its
// payment for exactly the quote's amount plus sales tax, or (reuse: this page's last { orderId, viewToken }) the same ones
// again while they are still waiting and the quote is still open. A visitor form: same origin, its own IP bucket, a small body.
export async function POST(req: Request, { params }: { params: Promise<{ link: string }> }) {
  if (!isSameOrigin(req)) return answer(403, { success: false, error: 'Forbidden' });
  const limited = await limitByIp(req, 'quotePay');
  if (limited) return limited;
  const big = bodyTooBig(req, 4096);
  if (big) return big;
  const id = await readQuoteLink((await params).link);
  if (!id || site().noShop) return answer(404, { success: false, error: 'This link is not valid.' });
  // Like checkout: while the shop is offline (before Go Live, or switched off) only an admin can pay, to try it.
  if (!(await getShopStatus(getD1())).live) {
    const session = isSessionOrigin(req) ? await auth() : null;
    if (session?.user?.role !== 'admin') return answer(503, { success: false, error: 'The shop is offline right now, so payments are paused. Please try again later.' });
  }
  let body: { shipping?: unknown; reuse?: unknown } = {};
  try {
    const raw = JSON.parse(await req.text());
    if (raw && typeof raw === 'object') body = raw as { shipping?: unknown; reuse?: unknown };
  } catch {
    body = {};
  }
  const r = await payQuote(id, body);
  if (!r.ok) return answer(r.status, { success: false, error: r.error });
  const { ok: _ok, ...data } = r;
  void _ok;
  return answer(200, { success: true, data });
}
