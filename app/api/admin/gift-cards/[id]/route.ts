import { getD1 } from '@/lib/db';
import { fail, guardWrite, idParam, ok, readJson } from '@/lib/admin-api';
import { site } from '@/lib/site';
import { GIFT_CARDS_SELLABLE } from '@/lib/gift-cards';
import { adjustCard, cashOut, closeCard, refundUnspent, releaseCardHolds, replaceCard, sendCardNow, unfreezeCard } from '@/lib/gift-admin';
import { giftBase, sendGiftMail } from '@/lib/gift-card-send';
import { requestStripe } from '@/lib/gift-code-check';
import { auth } from '@/lib/auth/config';

export const dynamic = 'force-dynamic';

// POST /api/admin/gift-cards/<id>  body: { action: 'send' | 'replace' | 'cashout' | 'adjust' | 'close' | 'refund' |
// 'release' | 'unfreeze', ... }: what the client does with one gift card (lib/gift-admin.ts). Admin, from the sign-in address only
// (guardWrite). Each move records the admin's address (moves.actor).
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  if (!GIFT_CARDS_SELLABLE || site().noShop) return fail('No such gift card.', 404);
  const size = Number(req.headers.get('content-length') ?? NaN);
  if (!Number.isFinite(size)) return fail('Send the size of the request.', 411);
  if (size > 2048) return fail('That is too long.', 413);
  const id = await idParam(params);
  if (!id) return fail('No such gift card.', 404);
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const b = (json.body && typeof json.body === 'object' && !Array.isArray(json.body) ? json.body : {}) as Record<string, unknown>;
  const db = getD1();
  const base = giftBase();
  const actor = ((await auth())?.user?.email ?? '').slice(0, 254) || 'admin';
  let r;
  switch (b.action) {
    case 'send':
    case 'replace':
      if (!base) return fail('Gift card emails can’t go out on this site right now (no address set). Ask us.', 503);
      r = b.action === 'send' ? await sendCardNow(db, id, sendGiftMail, base) : await replaceCard(db, id, { toName: b.toName, toEmail: b.toEmail }, sendGiftMail, base, actor);
      break;
    case 'cashout':
      r = await cashOut(db, id, actor);
      break;
    case 'adjust':
      r = await adjustCard(db, id, { cents: b.cents, reason: b.reason }, actor);
      break;
    case 'close':
      r = await closeCard(db, id, actor);
      break;
    case 'refund':
      r = await refundUnspent(db, id, actor);
      break;
    case 'unfreeze':
      r = await unfreezeCard(db, id, actor);
      break;
    case 'release':
      r = await releaseCardHolds(db, id, requestStripe, actor);
      break;
    default:
      return fail('Unknown action.');
  }
  return r.ok ? ok({ message: r.message }) : fail(r.error, r.status);
}
