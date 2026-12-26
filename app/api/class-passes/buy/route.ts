import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { isSameOrigin } from '@/lib/same-origin';
import { checkRateLimit, clientIp, isRateLimited, limitByIp, tooManyRequests } from '@/lib/rate-limit';
import { bodyTooBig } from '@/lib/body-size';
import { isOpenPreview } from '@/lib/preview';
import { getShopStatus } from '@/lib/go-live';
import { cancelPaymentIntent, hasStripeKeys, lookupPaymentIntent, missingMeansGone, stripeAccount } from '@/lib/stripe';
import { mailboxKey } from '@/lib/norm-email';
import { cancelPassPurchase, checkPurchase, markPassPaid, passForView, passViewToken, passesOffered, settleUnpaidPasses, startPurchase } from '@/lib/class-passes';
import { startPassPayment } from '@/lib/class-pass-pay';
import { passBase, sendPassMail } from '@/lib/class-pass-send';

/** An unpaid purchase this old may be settled with Stripe when a daily limit is hit (its buyer has had time to pay). */
const UNFINISHED_MINUTES = 15;
/** When a limit is hit, at most this many unpaid purchases are asked about at Stripe: this buyer's, then the site's. */
const SETTLE_MINE = 2;
const SETTLE_SITE = 3;
const WAITING = ['requires_payment_method', 'requires_confirmation', 'requires_action'];

export const dynamic = 'force-dynamic';

const answer = (status: number, body: object) => NextResponse.json(body, { status, headers: { 'cache-control': 'private, no-store' } });

/**
 * This page's earlier purchase, replaced by a new one: stopped, but only where Stripe confirms nothing was paid. Returns
 * whether it was stopped (then the new one takes its place, and doesn't count as another start).
 */
async function dropEarlier(db: D1Database, token: unknown): Promise<boolean> {
  const p = await passForView(db, token);
  if (!p || p.status !== 'pending_payment') return false;
  if (p.payment_intent_id) {
    const pi = await lookupPaymentIntent(p.payment_intent_id);
    // Stripe not knowing it means it's gone only under the account and mode it was made in.
    if (pi === 'missing') {
      if (!(await missingMeansGone(p.stripe_account, () => stripeAccount()))) return false;
    } else if (!pi || !(pi.status === 'canceled' || (WAITING.includes(pi.status) && (await cancelPaymentIntent(p.payment_intent_id))))) return false;
  }
  return cancelPassPurchase(db, p.id);
}

// POST /api/class-passes/buy  body: { typeId, holderName, holderEmail, replaces? }: starts buying a class pass
// (lib/class-passes.ts) and its payment (lib/class-pass-pay.ts). A visitor form: same origin, its own IP bucket, a small
// body; the site's daily sales cap and the buyer's daily count are checked as the purchase is made. `replaces`: the view
// token of this page's earlier purchase, stopped if nothing was paid on it. Answers the view token (the page after paying),
// never the holder's link.
export async function POST(req: Request) {
  const db = getD1();
  if (!(await passesOffered(db)) || isOpenPreview()) return answer(404, { success: false, error: 'Not found' });
  if (!isSameOrigin(req)) return answer(403, { success: false, error: 'Forbidden' });
  const limited = await limitByIp(req, 'passBuy');
  if (limited) return limited;
  const big = bodyTooBig(req, 4096);
  if (big) return big;
  if (!(await getShopStatus(db)).live) return answer(503, { success: false, error: 'Passes can be bought once the site is live.' });
  let body: Record<string, unknown> = {};
  try {
    const raw = JSON.parse(await req.text());
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) body = raw;
  } catch {}
  const checked = checkPurchase(body);
  if (!checked.ok) return answer(400, { success: false, error: checked.error });
  // A purchase started counts toward the site's daily cap until it is paid or settled: few per address. Only one that
  // really starts (its payment set up) counts, and not one that replaces this page's earlier purchase.
  const ip = clientIp(req);
  if (ip) {
    const held = await isRateLimited(db, 'passStart', ip);
    if (!held.allowed) return tooManyRequests(held.retryAfterSec);
  }
  if (!hasStripeKeys() && process.env.NODE_ENV === 'production') return answer(503, { success: false, error: 'Payments are temporarily unavailable.' });
  const base = passBase();
  // The pass page's link needs AUTH_SECRET, and the email needs the site's address: without them nothing is sold.
  if (!base || !(await passViewToken(1))) return answer(503, { success: false, error: 'Passes can’t be bought right now. Please try again later.' });
  const replaced = await dropEarlier(db, body.replaces);
  const counted = async () => {
    if (ip && !replaced) await checkRateLimit(db, 'passStart', ip);
  };
  let started = await startPurchase(db, checked.value);
  if (started === 'limit') {
    // A limit was hit. Unpaid forms count while they can be paid, so a few nobody finished (older than 15 minutes, still
    // counting) are settled with Stripe first, this buyer's and then the site's least recently asked about, and the
    // purchase is tried once more. A small budget: an unanswerable row can't hold up a request, and the next one moves on.
    const now = Date.now();
    const o = {
      base,
      lookup: (pi: string) => lookupPaymentIntent(pi),
      cancel: (pi: string) => cancelPaymentIntent(pi),
      account: () => stripeAccount(),
      before: new Date(now - UNFINISHED_MINUTES * 60_000),
      since: new Date(now - 24 * 3_600_000),
    };
    await settleUnpaidPasses(db, sendPassMail, { ...o, limit: SETTLE_MINE, mailbox: mailboxKey(checked.value.holderEmail) });
    await settleUnpaidPasses(db, sendPassMail, { ...o, limit: SETTLE_SITE });
    started = await startPurchase(db, checked.value);
  }
  if (started === 'gone') return answer(409, { success: false, error: 'That pass isn’t on sale any more. Please refresh the page.' });
  if (started === 'limit') return answer(429, { success: false, error: 'Passes can’t be bought right now. Please try again tomorrow, or contact us.' });
  const viewToken = (await passViewToken(started.id))!;
  if (!hasStripeKeys()) {
    // Local development only: no Stripe, so the purchase is paid at once to try the rest of the flow.
    await markPassPaid(db, started.id, sendPassMail, { base });
    await counted();
    return answer(200, { success: true, data: { viewToken, devMode: true } });
  }
  // A start that fails here cancels itself (startPassPayment), so it holds nothing and isn't counted.
  const pay = await startPassPayment(db, started.id);
  if (!pay.ok) return answer(pay.status, { success: false, error: pay.error });
  await counted();
  return answer(200, { success: true, data: { viewToken, clientSecret: pay.clientSecret, taxCents: pay.taxCents, totalCents: pay.totalCents } });
}
