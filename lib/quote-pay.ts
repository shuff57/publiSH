// Paying a quote on the site (lib/quotes.ts): the order and its PaymentIntent, made on the server for exactly the quote's
// amount plus the sales tax worked out here (when the site's switch is on), never a figure from the browser.
// - Pressing Pay again on the same page (same address) reuses its order and payment while they are still waiting, after
//   checking the quote is still open: so an expired or cancelled quote's page can't confirm an old payment.
// - Otherwise one request at a time per quote (a short claim on the quote row; a unique index backs it) stops the earlier
//   payment and makes a new one. An earlier payment is cancelled only where Stripe confirms it (lib/quote-stop.ts): one
//   that went through or is going through answers 409, so one quote is never charged twice through here.
// - The PaymentIntent carries no name, email or description of the work: its client secret goes to whoever holds the link.
import { getD1 } from '@/lib/db';
import { bufferToHex, constantTimeEqual } from '@/lib/auth/hex';
import { upsertCustomerByEmail } from '@/lib/customers';
import { cancelPaymentIntent, createOrderPaymentIntent, hasStripeKeys, retrievePaymentIntent, stripeAccount, type ShippingDetails } from '@/lib/stripe';
import { calculateTax, getTaxSettings, pickupAddressComplete } from '@/lib/tax';
import { site } from '@/lib/site';
import { getQuote, quoteState, type Quote } from '@/lib/quotes';
import { PICKUP_ADDRESS } from '@/lib/order-labels';
import { stopQuotePayments } from '@/lib/quote-stop';
import { toSql } from '@/lib/zoned-time';

export type PayResult =
  | { ok: true; orderId: number; viewToken: string; amountCents: number; clientSecret?: string; devMode?: boolean }
  | { ok: false; status: 400 | 404 | 409 | 410 | 500 | 502 | 503; error: string };

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** The shipping address the pay form sent (US only, as at checkout), or an error line. */
function readShipping(raw: unknown): ShippingDetails | string {
  const b = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const a = (b.address && typeof b.address === 'object' ? b.address : {}) as Record<string, unknown>;
  const s: ShippingDetails = {
    name: str(b.name, 120),
    phone: str(b.phone, 40) || null,
    address: { line1: str(a.line1, 200), line2: str(a.line2, 200) || null, city: str(a.city, 100), state: str(a.state, 50), postal_code: str(a.postal_code, 20), country: str(a.country, 2).toUpperCase() },
  };
  if (!s.name || !s.address.line1 || !s.address.city || !s.address.state || !s.address.postal_code) return 'Add a complete shipping address.';
  if (s.address.country !== 'US') return 'We ship within the US only for now.';
  return s;
}

/** How long one pay request holds its quote while it makes the order and payment. */
export const PAY_CLAIM_SECONDS = 60;
// Pickup orders store PICKUP_ADDRESS, never the person's name: the order page shows it to whoever holds its link.
export { PICKUP_ADDRESS };
/** PaymentIntent states still waiting for the buyer: only these are reused. */
const WAITING = ['requires_payment_method', 'requires_confirmation', 'requires_action'];

/** The same page pressing Pay again (same address, same total): its order and payment, if both are still waiting. */
async function reusePending(db: D1Database, q: Quote, reuse: unknown, addressText: string, totalCents: number): Promise<PayResult | null> {
  const r = (reuse && typeof reuse === 'object' ? reuse : {}) as { orderId?: unknown; viewToken?: unknown };
  if (!Number.isInteger(r.orderId) || typeof r.viewToken !== 'string') return null;
  const o = await db
    .prepare(`SELECT id, view_token, stripe_payment_intent_id AS pi, shipping_address, total_amount FROM orders WHERE id = ? AND quote_id = ? AND status = 'pending_payment'`)
    .bind(r.orderId, q.id)
    .first<{ id: number; view_token: string | null; pi: string | null; shipping_address: string | null; total_amount: number }>();
  if (!o?.view_token || !constantTimeEqual(o.view_token, r.viewToken)) return null;
  if (o.shipping_address !== addressText || Math.round(o.total_amount * 100) !== totalCents) return null;
  if (!hasStripeKeys()) return { ok: true, orderId: o.id, viewToken: o.view_token, amountCents: totalCents, devMode: true };
  if (!o.pi) return null;
  const pi = await retrievePaymentIntent(o.pi).catch(() => null);
  if (!pi || !WAITING.includes(pi.status) || pi.metadata?.orderId !== String(o.id) || pi.amount !== totalCents) return null;
  return { ok: true, orderId: o.id, viewToken: o.view_token, amountCents: totalCents, clientSecret: pi.client_secret };
}

export async function payQuote(quoteId: number, body: { shipping?: unknown; reuse?: unknown }, now = new Date()): Promise<PayResult> {
  const db = getD1();
  const q = await getQuote(db, quoteId);
  if (!q) return { ok: false, status: 404, error: 'This quote doesn’t exist.' };
  const state = quoteState(q, now);
  if (state !== 'open') {
    // Expired or cancelled: make sure nothing started earlier can still be paid.
    if (state !== 'paid') await stopQuotePayments(db, q.id);
    return { ok: false, status: 410, error: state === 'paid' ? 'This quote is already paid. Thank you!' : state === 'expired' ? 'This quote has expired. Ask for a new one.' : 'This quote was withdrawn.' };
  }
  if (!hasStripeKeys() && process.env.NODE_ENV === 'production') return { ok: false, status: 503, error: 'Payments are temporarily unavailable.' };

  let shipping: ShippingDetails | null = null;
  if (q.fulfillment === 'ship') {
    const s = readShipping(body.shipping);
    if (typeof s === 'string') return { ok: false, status: 400, error: s };
    shipping = s;
  }
  // Sales tax, worked out here (Stripe Tax), only while the site's switch is on: at the shipping address, or for pickup the
  // business's own.
  let taxCents = 0;
  let taxCalculationId: string | null = null;
  const tax = await getTaxSettings(db);
  if (tax.enabled) {
    const address = shipping ? { ...shipping.address, line2: shipping.address.line2 ?? null } : pickupAddressComplete(tax.pickupAddress) ? tax.pickupAddress : null;
    if (!address) return { ok: false, status: 503, error: 'This quote can’t be paid online right now. Please reply to the email.' };
    try {
      const t = await calculateTax([{ amountCents: q.amountCents, reference: `quote-${q.id}` }], 0, address);
      taxCents = t.taxCents;
      taxCalculationId = t.calculationId;
    } catch (err) {
      console.error('[quotes] tax calculation failed', err instanceof Error ? err.message : err);
      return { ok: false, status: 503, error: 'We could not work out the sales tax right now. Please try again in a minute.' };
    }
  }
  const totalCents = q.amountCents + taxCents;
  const addressText = shipping
    ? [shipping.name, shipping.address.line1, shipping.address.line2, `${shipping.address.city}, ${shipping.address.state} ${shipping.address.postal_code}`].filter(Boolean).join('\n')
    : PICKUP_ADDRESS;

  const reused = await reusePending(db, q, body.reuse, addressText, totalCents);
  if (reused) return reused;

  // One request at a time for this quote, from here until its payment is made.
  const until = toSql(new Date(now.getTime() + PAY_CLAIM_SECONDS * 1000));
  const claim = await db
    .prepare(`UPDATE quotes SET paying_until = ? WHERE id = ? AND status = 'open' AND (paying_until IS NULL OR paying_until < ?)`)
    .bind(until, q.id, toSql(now))
    .run();
  if ((claim.meta?.changes ?? 0) !== 1) return { ok: false, status: 409, error: 'A payment for this quote is starting on another page. Try again in a minute.' };
  const cancelOrder = (id: number) => db.prepare(`UPDATE orders SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending_payment'`).bind(id).run();
  try {
    // A second press elsewhere replaces the waiting order, but only once Stripe confirms its payment is stopped.
    const stopped = await stopQuotePayments(db, q.id);
    if (stopped === 'paying') return { ok: false, status: 409, error: 'A payment for this quote is already going through. Refresh this page in a minute.' };
    if (stopped === 'unknown') return { ok: false, status: 503, error: 'We couldn’t check the earlier payment just now. Please try again in a minute.' };
    const customer = await upsertCustomerByEmail(db, { name: q.name || shipping?.name || 'Customer', email: q.email, address: shipping ? addressText : null });
    if (!customer) return { ok: false, status: 500, error: 'Could not start the payment. Please try again.' };
    const viewToken = bufferToHex(crypto.getRandomValues(new Uint8Array(32)));
    const order = await db
      .prepare(
        `INSERT INTO orders (customer_id, status, shipping_address, total_amount, notes, view_token, fulfillment, shipping_amount, tax_amount, tax_calculation_id, discount_amount, quote_id)
         VALUES (?, 'pending_payment', ?, ?, NULL, ?, ?, 0, ?, ?, 0, ?) RETURNING id`
      )
      .bind(customer.id, addressText, totalCents / 100, viewToken, q.fulfillment, taxCents / 100, taxCalculationId, q.id)
      .first<{ id: number }>()
      // The unique index: another order for this quote is already waiting.
      .catch(() => null);
    if (!order) return { ok: false, status: 409, error: 'A payment for this quote is starting on another page. Try again in a minute.' };
    if (!hasStripeKeys()) return { ok: true, orderId: order.id, viewToken, amountCents: totalCents, devMode: true };
    let intent: Awaited<ReturnType<typeof createOrderPaymentIntent>>;
    try {
      intent = await createOrderPaymentIntent({
        amountCents: totalCents,
        orderId: order.id,
        quote: true,
        customerId: customer.id,
        description: `${site().name} quote #${q.id}`.slice(0, 200),
        idempotencyKey: `quote-${q.id}-order-${order.id}-${viewToken.slice(0, 24)}`,
        shipping: null,
      });
    } catch (err) {
      console.error('[quotes] payment setup failed', order.id, err);
      await cancelOrder(order.id);
      return { ok: false, status: 502, error: 'The payment could not be set up. Please try again.' };
    }
    const saved = await db
      .prepare(`UPDATE orders SET stripe_payment_intent_id = ?, stripe_account = ? WHERE id = ? AND status = 'pending_payment' AND stripe_payment_intent_id IS NULL`)
      .bind(intent.id, await stripeAccount(), order.id)
      .run();
    // Cancelled (or its order stopped) while this was being made: the new payment never leaves the server. Both are read
    // again after the save, so a stop that read this order before the save can't have cancelled it unseen.
    const after = await getQuote(db, q.id);
    const mine = await db.prepare(`SELECT status, stripe_payment_intent_id AS pi FROM orders WHERE id = ?`).bind(order.id).first<{ status: string; pi: string | null }>();
    if ((saved.meta?.changes ?? 0) !== 1 || mine?.status !== 'pending_payment' || mine.pi !== intent.id || !after || quoteState(after, new Date()) !== 'open') {
      await cancelPaymentIntent(intent.id).catch(() => false);
      await cancelOrder(order.id);
      return { ok: false, status: 410, error: 'This quote was withdrawn.' };
    }
    return { ok: true, orderId: order.id, viewToken, amountCents: totalCents, clientSecret: intent.client_secret ?? undefined };
  } finally {
    await db.prepare(`UPDATE quotes SET paying_until = NULL WHERE id = ? AND paying_until = ?`).bind(q.id, until).run().catch(() => {});
  }
}
