import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { isSameOrigin } from '@/lib/same-origin';
import { limitByIp } from '@/lib/rate-limit';
import { bodyTooBig } from '@/lib/body-size';
import { isOpenPreview } from '@/lib/preview';
import { getShopStatus } from '@/lib/go-live';
import { site } from '@/lib/site';
import { canStartShopPayment, createPaymentIntent, hasStripeKeys } from '@/lib/stripe';
import { cancelGiftPurchase, checkPurchase, getGiftSettings, giftCardsOffered, giftCardsScheduled, markGiftPurchasePaid } from '@/lib/gift-cards';
import { giftBase, sendGiftMail } from '@/lib/gift-card-send';
import { dropEarlier, giftShare, savePurchasePayment, startPurchaseSettling } from '@/lib/gift-start';
import { saleShareMonth } from '@/lib/shop-fee-return';

export const dynamic = 'force-dynamic';

const answer = (status: number, body: object) => NextResponse.json(body, { status, headers: { 'cache-control': 'private, no-store' } });
// POST /api/gift-cards/buy  body: { amountCents, buyerName, buyerEmail, delivery, recipientName?, recipientEmail?, note?,
// sendOn?, replaces? }: starts buying a gift card (lib/gift-cards.ts). A visitor form: same origin, its own IP bucket, a
// small body; the site's daily sales cap and the buyer's daily count are checked as the purchase is made.
export async function POST(req: Request) {
  const db = getD1();
  if (!(await giftCardsOffered(db)) || isOpenPreview()) return answer(404, { success: false, error: 'Not found' });
  if (!isSameOrigin(req)) return answer(403, { success: false, error: 'Forbidden' });
  const limited = await limitByIp(req, 'giftBuy');
  if (limited) return limited;
  const big = bodyTooBig(req, 4096);
  if (big) return big;
  if (!(await getShopStatus(db)).live) return answer(503, { success: false, error: 'The shop is offline right now, so gift cards are paused. Please try again later.' });
  let body: Record<string, unknown> = {};
  try {
    const raw = JSON.parse(await req.text());
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) body = raw;
  } catch {}
  const checked = checkPurchase(body, await getGiftSettings(db), { scheduled: giftCardsScheduled() });
  if (!checked.ok) return answer(400, { success: false, error: checked.error });
  if (!(await canStartShopPayment())) return answer(503, { success: false, error: 'Payments are temporarily unavailable.' });
  const replaced = await dropEarlier(db, body.replaces);
  // Purchases started from one address, a few an hour: each counts against the day's cap until it's paid or stopped. A
  // retry that replaced this page's own earlier one (a declined card, a changed form) freed its place, so it isn't counted.
  if (!replaced) {
    const starting = await limitByIp(req, 'giftStart');
    if (starting) return starting;
  }
  // Within the daily limits, clearing forms nobody finished when one is hit (lib/gift-start.ts).
  const fee = await saleShareMonth(db);
  if (fee === 'unavailable') return answer(503, { success: false, error: 'Payments are temporarily unavailable.' });
  const started = await startPurchaseSettling(db, checked.value, undefined, fee);
  if (!started) return answer(429, { success: false, error: 'Gift cards can’t be bought right now. Please try again tomorrow, or contact us.' });
  if (!hasStripeKeys()) {
    // Local development only: no Stripe, so the purchase is paid at once to try the rest of the flow.
    await markGiftPurchasePaid(db, started.id, sendGiftMail, { base: giftBase() ?? 'http://localhost:3000' });
    return answer(200, { success: true, data: { purchaseId: started.id, viewToken: started.viewToken, amountCents: checked.value.amountCents, devMode: true } });
  }
  try {
    // publiSH's share of this sale, from the month's total as the purchase was written (lib/shop-fee.ts).
    const applicationFeeCents = await giftShare(db, started.id, checked.value.amountCents, started.feePriorCents);
    const pi = await createPaymentIntent({
      amountCents: checked.value.amountCents,
      applicationFeeCents,
      metadata: { giftPurchaseId: String(started.id) },
      idempotencyKey: `gift-purchase-${started.id}-${started.viewToken.slice(0, 24)}`,
      customerEmail: checked.value.buyerEmail,
      description: `${site().name} gift card`,
    });
    // Stopped meanwhile (another page replaced it): its payment is stopped too, and no form gets it.
    if (!(await savePurchasePayment(db, started.id, pi.id, pi.publish_fee))) return answer(410, { success: false, error: 'This purchase was replaced by another one. Please start again.' });
    return answer(200, { success: true, data: { purchaseId: started.id, viewToken: started.viewToken, amountCents: checked.value.amountCents, clientSecret: pi.client_secret } });
  } catch (err) {
    console.error('[gift-cards] payment setup failed', started.id, err);
    await cancelGiftPurchase(db, started.id);
    return answer(502, { success: false, error: 'The payment could not be set up. Please try again.' });
  }
}
