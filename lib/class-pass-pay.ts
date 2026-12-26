// Paying for a class pass (lib/class-passes.ts): the sales tax when the shop's switch is on (a pass is prepaid classes,
// taxed as the classes would be: Stripe Tax's class code), then its own PaymentIntent (metadata classPassId). The buyer
// pays on the same page; the webhook (or the pass page on return) marks it paid.
import { createPaymentIntent, cancelPaymentIntent, retrievePaymentIntent, stripeAccount } from './stripe';
import { CLASS_TAX_CODE, calculateTax, getTaxSettings, pickupAddressComplete } from './tax';
import { site } from './site';
import { cancelPassPurchase, getPass, markPassPaid, stripeOrThrow, type PassSender, type SendOpts } from './class-passes';

export type PassPayStart = { ok: true; clientSecret: string; taxCents: number; totalCents: number } | { ok: false; status: 409 | 410 | 503; error: string };

/** Starts paying for a pass waiting for payment. Failing, the purchase is cancelled (it stops counting toward the limits). */
export async function startPassPayment(db: D1Database, passId: number): Promise<PassPayStart> {
  const p = await getPass(db, passId);
  if (!p || p.status !== 'pending_payment') return { ok: false, status: 409, error: 'This pass is not waiting for a payment.' };
  const fail = async (error: string): Promise<PassPayStart> => {
    await cancelPassPurchase(db, passId);
    return { ok: false, status: 503, error };
  };
  let taxCents = 0;
  let calculationId: string | null = null;
  const tax = await getTaxSettings(db);
  if (tax.enabled) {
    if (!pickupAddressComplete(tax.pickupAddress)) return fail('Passes can’t be bought online right now. Please try again later.');
    try {
      const q = await stripeOrThrow(calculateTax([{ amountCents: p.price_cents, reference: `class-pass-type-${p.type_id ?? 0}`, taxCode: CLASS_TAX_CODE }], 0, tax.pickupAddress));
      taxCents = q.taxCents;
      calculationId = q.calculationId;
    } catch (err) {
      console.error('[class-passes] tax calculation failed', err instanceof Error ? err.message : err);
      return fail('We could not work out the sales tax right now. Please try again in a minute.');
    }
  }
  const totalCents = p.price_cents + taxCents;
  let pi: Awaited<ReturnType<typeof createPaymentIntent>>;
  try {
    // No answer in 5 s: stopped here. A payment Stripe made anyway is never linked to the purchase, so nothing is paid on it.
    pi = await stripeOrThrow(createPaymentIntent({
      amountCents: totalCents,
      metadata: { classPassId: String(passId) },
      idempotencyKey: `pass-purchase-${passId}`,
      customerEmail: p.holder_email,
      description: `${site().name}: ${p.name}`,
    }));
  } catch (err) {
    console.error('[class-passes] payment start failed', passId, err instanceof Error ? err.message : err);
    return fail('Paying online is not available right now. Please try again in a minute.');
  }
  const saved = await db
    .prepare(
      `UPDATE class_passes SET payment_intent_id = ?, stripe_account = ?, tax_cents = ?, tax_calculation_id = ? WHERE id = ? AND status = 'pending_payment' AND payment_intent_id IS NULL`
    )
    .bind(pi.id, await stripeAccount(), taxCents, calculationId, passId)
    .run();
  // Stopped or started meanwhile (another tab): this payment can never be recorded, so it is stopped too.
  if ((saved.meta?.changes ?? 0) !== 1) {
    await cancelPaymentIntent(pi.id);
    return { ok: false, status: 410, error: 'This purchase was replaced by another one. Please start again.' };
  }
  return { ok: true, clientSecret: pi.client_secret, taxCents, totalCents };
}

/**
 * Back on the pass page after paying: asks Stripe directly, in case the webhook is slow. Marks it paid only for its own
 * payment, for its amount.
 */
export async function syncPassPayment(db: D1Database, passId: number, send: PassSender, o: SendOpts): Promise<boolean> {
  const p = await getPass(db, passId);
  if (!p || p.status !== 'pending_payment' || !p.payment_intent_id) return false;
  const pi = await retrievePaymentIntent(p.payment_intent_id).catch(() => null);
  if (pi?.status !== 'succeeded' || pi.metadata?.classPassId !== String(passId) || pi.amount !== p.price_cents + p.tax_cents) return false;
  return markPassPaid(db, passId, send, o);
}
