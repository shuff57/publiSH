import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { isSameOrigin } from '@/lib/same-origin';
import { limitByIp } from '@/lib/rate-limit';
import { isOpenPreview } from '@/lib/preview';
import { getShopStatus } from '@/lib/go-live';
import { site } from '@/lib/site';
import { bodyTooBig } from '@/lib/body-size';
import { cartTickHeld, clearCartTick, isHandle, saveCartTick, type TickSaved } from '@/lib/cart-reminders';

export const dynamic = 'force-dynamic';

/** A tick is an address and up to 30 short cart lines. */
const MAX_BODY = 8 * 1024;
const answer = (data: TickSaved) => NextResponse.json({ success: true, data }, { headers: { 'cache-control': 'no-store' } });

/** The checks every tick passes before anything is read: same origin, a live site, limits. A response when refused. */
async function gate(req: Request, bucket: 'cartRemind' | 'cartRemindClear'): Promise<{ db: D1Database; body: Record<string, unknown> } | Response> {
  if (!isSameOrigin(req)) return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
  const limited = await limitByIp(req, bucket);
  if (limited) return limited;
  const big = bodyTooBig(req, MAX_BODY);
  if (big) return big;
  let body: unknown;
  try {
    body = JSON.parse(await req.text());
  } catch {
    body = null;
  }
  return { db: getD1(), body: body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {} };
}

// POST /api/checkout/remind  body: { handle?, email, items }: the checkout's "Email me a reminder if I don't finish" box,
// ticked (lib/cart-reminders.ts saveCartTick). Kept from the tick: the address and the cart's pieces and options, never
// personalised wording or a private listing. Answers 200 whatever happened, so it tells nobody anything about an
// address; `handle` (when something was kept) lets this browser update or untick it, and `stale` says the handle's
// reminder is gone (nothing new is made from it). Body { handle, check: true }: is that reminder still saved?
export async function POST(req: Request) {
  const g = await gate(req, 'cartRemind');
  if (g instanceof Response) return g;
  if (g.body.check === true) {
    const held = await cartTickHeld(g.db, g.body.handle).catch(() => null);
    if (held === null) return NextResponse.json({ success: false, error: 'Try again' }, { status: 503 });
    return answer(held ? { handle: g.body.handle as string } : { handle: null, stale: true });
  }
  // Nothing is kept on a preview, a trial, publiSH's own site or a shop that is offline.
  if (isOpenPreview() || site().showcase || !(await getShopStatus(g.db)).live) return answer({ handle: null });
  // Only a POST without a handle can make a row: those have a smaller bucket, so one address can't fill a site's hour.
  if (!isHandle(g.body.handle)) {
    const limited = await limitByIp(req, 'cartRemindNew');
    if (limited) return limited;
  }
  const saved = await saveCartTick(g.db, { handle: g.body.handle, email: g.body.email, items: g.body.items }).catch((): TickSaved => ({ handle: null }));
  return answer(saved);
}

// DELETE /api/checkout/remind  body: { handle }: the box unticked; what was kept goes. Its own bucket, so typing never
// leaves an untick refused; a failure answers 500, so the box shows ticked again instead of pretending it went.
export async function DELETE(req: Request) {
  const g = await gate(req, 'cartRemindClear');
  if (g instanceof Response) return g;
  try {
    await clearCartTick(g.db, g.body.handle);
  } catch {
    return NextResponse.json({ success: false, error: 'Try again' }, { status: 500, headers: { 'cache-control': 'no-store' } });
  }
  return answer({ handle: null });
}
