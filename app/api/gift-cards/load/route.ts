import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { isSameOrigin } from '@/lib/same-origin';
import { limitByIp, tooManyRequests } from '@/lib/rate-limit';
import { bodyTooBig } from '@/lib/body-size';
import { isOpenPreview } from '@/lib/preview';
import { getShopStatus } from '@/lib/go-live';
import { site } from '@/lib/site';
import { canStartShopPayment, createPaymentIntent, hasStripeKeys } from '@/lib/stripe';
import { cancelGiftPurchase, checkPurchase, getGiftSettings, giftCardsOffered, markGiftPurchasePaid } from '@/lib/gift-cards';
import { dropEarlier, giftShare, savePurchasePayment, startPurchaseSettling } from '@/lib/gift-start';
import { saleShareMonth } from '@/lib/shop-fee-return';
import { checkGiftCode } from '@/lib/gift-code-check';
import { giftBase, sendGiftMail } from '@/lib/gift-card-send';

export const dynamic = 'force-dynamic';

const answer = (status: number, body: object) => NextResponse.json(body, { status, headers: { 'cache-control': 'private, no-store' } });

// POST /api/gift-cards/load  body: { code, amountCents, buyerName, buyerEmail }: adds money to a gift card someone holds
// (owner, 2026-12-12: the same amounts as buying, the same daily limits). Only a bought card can be topped up, never a
// promotional one. Paid like buying (its own PaymentIntent, giftPurchaseId); the load lands when it's paid.
export async function POST(req: Request) {
  const db = getD1();
  if (!(await giftCardsOffered(db)) || isOpenPreview()) return answer(404, { success: false, error: 'Not found' });
  if (!isSameOrigin(req)) return answer(403, { success: false, error: 'Forbidden' });
  const limited = await limitByIp(req, 'giftBuy');
  if (limited) return limited;
  const big = bodyTooBig(req, 2048);
  if (big) return big;
  if (!(await getShopStatus(db)).live) return answer(503, { success: false, error: 'The shop is offline right now, so gift cards are paused. Please try again later.' });
  let body: Record<string, unknown> = {};
  try {
    const raw = JSON.parse(await req.text());
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) body = raw;
  } catch {}
  // The amount and the buyer, by the same rules as buying (it goes to the buyer: a receipt, no card).
  const checked = checkPurchase({ ...body, delivery: 'self' }, await getGiftSettings(db), { scheduled: false });
  if (!checked.ok) return answer(400, { success: false, error: checked.error });
  const found = await checkGiftCode(db, req, body.code);
  if (!found.ok) return found.status === 429 ? tooManyRequests(found.retryAfterSec ?? 60) : answer(404, { success: false, error: found.error });
  if (found.card.kind !== 'purchased') return answer(409, { success: false, error: 'A promotional gift card can’t be topped up.' });
  if (!(await canStartShopPayment())) return answer(503, { success: false, error: 'Payments are temporarily unavailable.' });
  // This page's earlier top-up, if it sent one (a retry): stopped first, so it doesn't count against the limits.
  const replaced = await dropEarlier(db, body.replaces);
  // Top-ups started from one address, a few an hour (shared with buying): each counts against the day's cap until paid.
  // A retry that replaced this page's own earlier top-up freed its place, so it isn't counted.
  if (!replaced) {
    const starting = await limitByIp(req, 'giftStart');
    if (starting) return starting;
  }
  // Within the daily limits, clearing forms nobody finished when one is hit (lib/gift-start.ts).
  const fee = await saleShareMonth(db);
  if (fee === 'unavailable') return answer(503, { success: false, error: 'Payments are temporarily unavailable.' });
  const started = await startPurchaseSettling(db, checked.value, { cardId: found.card.id }, fee);
  if (!started) return answer(429, { success: false, error: 'Gift cards can’t be topped up right now. Please try again tomorrow, or contact us.' });
  if (!hasStripeKeys()) {
    // Local development only: no Stripe, so the top-up is paid at once to try the rest of the flow.
    await markGiftPurchasePaid(db, started.id, sendGiftMail, { base: giftBase() ?? 'http://localhost:3000' });
    return answer(200, { success: true, data: { purchaseId: started.id, viewToken: started.viewToken, amountCents: checked.value.amountCents, last4: found.card.last4, devMode: true } });
  }
  try {
    // publiSH's share of this sale, from the month's total as the purchase was written (lib/shop-fee.ts).
    const applicationFeeCents = await giftShare(db, started.id, checked.value.amountCents, started.feePriorCents);
    const pi = await createPaymentIntent({
      amountCents: checked.value.amountCents,
      applicationFeeCents,
      metadata: { giftPurchaseId: String(started.id) },
      idempotencyKey: `gift-load-${started.id}-${started.viewToken.slice(0, 24)}`,
      customerEmail: checked.value.buyerEmail,
      description: `${site().name} gift card top-up`,
    });
    // With the Stripe account it was made in; stopped meanwhile, its payment is stopped too and no form gets it.
    if (!(await savePurchasePayment(db, started.id, pi.id, pi.publish_fee))) return answer(410, { success: false, error: 'This top-up was stopped. Please start again.' });
    return answer(200, { success: true, data: { purchaseId: started.id, viewToken: started.viewToken, amountCents: checked.value.amountCents, last4: found.card.last4, clientSecret: pi.client_secret } });
  } catch (err) {
    console.error('[gift-cards] top-up payment setup failed', started.id, err);
    await cancelGiftPurchase(db, started.id);
    return answer(502, { success: false, error: 'The payment could not be set up. Please try again.' });
  }
}
