import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { requireAdmin } from '@/lib/auth/guards';
import { site } from '@/lib/site';
import { checkSettings, getGiftSettings, giftCardsScheduled, GIFT_CARDS_SELLABLE, saveGiftSettings, siteToday } from '@/lib/gift-cards';
import { makePromoCard } from '@/lib/gift-admin';
import { giftBase, sendGiftMail } from '@/lib/gift-card-send';

export const dynamic = 'force-dynamic';

// GET /api/admin/gift-cards: the site's gift card settings (lib/gift-cards.ts).
export async function GET() {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  return ok(await getGiftSettings(getD1()));
}

// PUT /api/admin/gift-cards  body: { enabled, amounts (cents), other: { min, max } | null, dailyCapCents }: switch gift
// cards on or off and set the amounts and the daily sales cap. Admin, from the sign-in address only (guardWrite).
export async function PUT(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const size = Number(req.headers.get('content-length') ?? NaN);
  if (!Number.isFinite(size)) return fail('Send the size of the request.', 411);
  if (size > 4096) return fail('That is too long to save.', 413);
  const json = await readJson(req);
  if (!json.ok) return json.res;
  if (site().noShop) return fail('This site doesn’t sell, so it can’t sell gift cards.', 404);
  const c = checkSettings(json.body);
  if (!c.ok) return fail(c.error);
  // Until spending them at checkout ships, no card may be sold (lib/gift-cards.ts GIFT_CARDS_SELLABLE).
  if (c.value.enabled && !GIFT_CARDS_SELLABLE) return fail('Gift cards can’t be switched on yet.', 409);
  // Selling needs the site's daily job (lib/gift-cards.ts giftCardsScheduled); LeftHandDev sets it up (docs/RUNBOOK.md).
  if (c.value.enabled && !giftCardsScheduled())
    return fail('Gift cards need this site’s daily job, which isn’t set up yet. Ask LeftHandDev to switch it on, then try again.', 409);
  await saveGiftSettings(getD1(), c.value);
  return ok(await getGiftSettings(getD1()));
}

// POST /api/admin/gift-cards  body: { cents, toName?, toEmail, expiresOn }: a promotional card, given free, emailed now
// (lib/gift-admin.ts makePromoCard). Admin, from the sign-in address only (guardWrite).
export async function POST(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  if (!GIFT_CARDS_SELLABLE || site().noShop) return fail('This site doesn’t sell, so it can’t give gift cards.', 404);
  // A promotional card's last day is kept by the daily job (it closes what's left), so promotional cards need it too.
  if (!giftCardsScheduled()) return fail('Promotional cards need this site’s daily job, which isn’t set up yet. Ask LeftHandDev to switch it on.', 409);
  const size = Number(req.headers.get('content-length') ?? NaN);
  if (!Number.isFinite(size)) return fail('Send the size of the request.', 411);
  if (size > 2048) return fail('That is too long.', 413);
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const base = giftBase();
  if (!base) return fail('Gift card emails can’t go out on this site right now (no address set). Ask us.', 503);
  const b = (json.body && typeof json.body === 'object' && !Array.isArray(json.body) ? json.body : {}) as Record<string, unknown>;
  const r = await makePromoCard(getD1(), b, sendGiftMail, base, siteToday());
  return r.ok ? ok({ message: r.message }) : fail(r.error, r.status);
}
