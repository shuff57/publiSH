// Money for class bookings (lib/classes.ts): paying online when booking, and refunds.
//
// Paying: the booking is made first (pending_payment, holding its seats for HOLD_MINUTES), then a
// Stripe PaymentIntent for the price and, when the shop's Sales tax switch is on, the tax (Stripe Tax,
// at the business's own address, as a training service). It becomes "booked" once Stripe says it is
// paid: by the webhook, or when the person lands back on their booking page, whichever comes first.
//
// Refunds: the booking is cancelled first (its seats are free at once); the refund follows. If Stripe
// refuses, the booking is marked refund_failed and the owner is told by email, so no refund is ever
// silently missed.
import { cancelPaymentIntent, createPaymentIntent, createRefund, retrievePaymentIntent } from './stripe';
import { CLASS_TAX_CODE, ONLINE_CLASS_TAX_CODE, calculateTax, getTaxSettings, pickupAddressComplete, recordBookingTax, reverseBookingTax } from './tax';
import { beforeCutoff, bookingById, type BookingView } from './classes';

export interface RefundOutcome {
  /** Cents refunded now. */
  refunded: number;
  failed: boolean;
}

type PayRow = { payment_intent_id: string | null; refunded_cents: number; tax_cents: number; tax_transaction_id: string | null };

/**
 * Refunds a cancelled booking that was paid online, price and tax: in full when the owner cancelled,
 * or when the customer cancelled before the class's cut-off. Idempotent per booking.
 */
export async function cancelWithRefund(db: D1Database, b: BookingView, opts: { wasPaid?: boolean; byOwner?: boolean; now?: Date } = {}): Promise<RefundOutcome> {
  const row = await db.prepare('SELECT payment_intent_id, refunded_cents, tax_cents, tax_transaction_id FROM bookings WHERE id = ?').bind(b.id).first<PayRow>();
  // A booking that never got paid: stop its payment so a late card can't go through.
  if (row?.payment_intent_id && opts.wasPaid === false && b.pay === 'online') {
    await cancelPaymentIntent(row.payment_intent_id).catch(() => {});
    return { refunded: 0, failed: false };
  }
  const paid = opts.wasPaid ?? (b.pay === 'online' && !!row?.payment_intent_id);
  const due = b.amountCents + (row?.tax_cents ?? 0) - (row?.refunded_cents ?? 0);
  if (!paid || !row?.payment_intent_id || due <= 0) return { refunded: 0, failed: false };
  if (!opts.byOwner && !beforeCutoff(b, opts.now)) return { refunded: 0, failed: false };
  try {
    const r = await createRefund({ paymentIntentId: row.payment_intent_id, amountCents: due, idempotencyKey: `booking-cancel-${b.id}` });
    await db.prepare('UPDATE bookings SET refunded_cents = refunded_cents + ?, refund_failed = 0 WHERE id = ?').bind(r.amount, b.id).run();
    if (row.tax_transaction_id) await reverseBookingTax(row.tax_transaction_id, b.id).catch((err) => console.error('[classes] tax reversal failed', b.id, err));
    return { refunded: r.amount, failed: false };
  } catch (err) {
    console.error('[classes] refund failed', b.id, err);
    await db.prepare('UPDATE bookings SET refund_failed = 1 WHERE id = ?').bind(b.id).run();
    return { refunded: 0, failed: true };
  }
}

export type StartResult = { ok: true; clientSecret: string; taxCents: number; totalCents: number } | { ok: false; status: 409 | 503; error: string };

/**
 * Starts paying for a pending booking: works out the tax (when the shop's switch is on), opens the
 * PaymentIntent and keeps the link's token for the confirmation email. Failing, the booking is
 * cancelled so its seats come free again.
 */
export async function startBookingPayment(db: D1Database, bookingId: number, token: string): Promise<StartResult> {
  const b = await bookingById(db, bookingId);
  if (!b || b.status !== 'pending_payment') return { ok: false, status: 409, error: 'This booking is not waiting for a payment.' };
  const fail = async (error: string): Promise<StartResult> => {
    await db.prepare(`UPDATE bookings SET status = 'cancelled', cancelled_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'pending_payment'`).bind(bookingId).run();
    return { ok: false, status: 503, error };
  };
  let taxCents = 0;
  let calculationId: string | null = null;
  const tax = await getTaxSettings(db);
  if (tax.enabled) {
    if (!pickupAddressComplete(tax.pickupAddress)) return fail('Paying online is not available right now. Please try again later.');
    try {
      const online = b.dates.length > 0 && b.dates.every((d) => d.onlineUrl);
      const q = await calculateTax([{ amountCents: b.amountCents, reference: `class-${b.cls.id}`, taxCode: online ? ONLINE_CLASS_TAX_CODE : CLASS_TAX_CODE }], 0, tax.pickupAddress);
      taxCents = q.taxCents;
      calculationId = q.calculationId;
    } catch (err) {
      console.error('[classes] tax calculation failed', err);
      return fail('We could not work out the sales tax right now. Please try again in a minute.');
    }
  }
  const totalCents = b.amountCents + taxCents;
  try {
    const pi = await createPaymentIntent({
      amountCents: totalCents,
      metadata: { bookingId: String(bookingId) },
      customerEmail: b.email,
      description: `${b.cls.name}, ${b.seats} ${b.seats === 1 ? 'seat' : 'seats'}`,
    });
    await db
      .prepare('UPDATE bookings SET payment_intent_id = ?, tax_cents = ?, tax_calculation_id = ?, pending_token = ? WHERE id = ?')
      .bind(pi.id, taxCents, calculationId, token, bookingId)
      .run();
    return { ok: true, clientSecret: pi.client_secret, taxCents, totalCents };
  } catch (err) {
    console.error('[classes] payment start failed', err);
    return fail('Paying online is not available right now. Please try again in a minute.');
  }
}

/**
 * Stripe says it is paid: the booking becomes booked (once, whichever path gets here first), its tax
 * is recorded, and the confirmation goes out with the link's token, which is then forgotten.
 * Returns the booking and token when this call flipped it.
 */
export async function markBookingPaid(db: D1Database, bookingId: number): Promise<{ booking: BookingView; token: string | null } | null> {
  const flipped = await db
    .prepare(`UPDATE bookings SET status = 'booked' WHERE id = ? AND status = 'pending_payment' RETURNING pending_token, tax_calculation_id`)
    .bind(bookingId)
    .first<{ pending_token: string | null; tax_calculation_id: string | null }>();
  if (!flipped) return null;
  if (flipped.tax_calculation_id) {
    try {
      const tx = await recordBookingTax(flipped.tax_calculation_id, bookingId);
      await db.prepare('UPDATE bookings SET tax_transaction_id = ? WHERE id = ?').bind(tx, bookingId).run();
    } catch (err) {
      console.error('[classes] tax transaction failed', bookingId, err);
    }
  }
  await db.prepare('UPDATE bookings SET pending_token = NULL WHERE id = ?').bind(bookingId).run();
  const booking = await bookingById(db, bookingId);
  return booking ? { booking, token: flipped.pending_token } : null;
}

/** Back on the booking page after paying: asks Stripe directly, in case the webhook is slow. */
export async function syncBookingPayment(db: D1Database, bookingId: number): Promise<ReturnType<typeof markBookingPaid> | null> {
  const row = await db.prepare(`SELECT payment_intent_id FROM bookings WHERE id = ? AND status = 'pending_payment'`).bind(bookingId).first<{ payment_intent_id: string | null }>();
  if (!row?.payment_intent_id) return null;
  const pi = await retrievePaymentIntent(row.payment_intent_id);
  if (pi?.status !== 'succeeded' || pi.metadata?.bookingId !== String(bookingId)) return null;
  return markBookingPaid(db, bookingId);
}

/** Stripe stopped the payment (abandoned or expired): the pending booking goes, freeing its seats. */
export async function cancelPendingBooking(db: D1Database, bookingId: number): Promise<boolean> {
  const r = await db
    .prepare(`UPDATE bookings SET status = 'cancelled', cancelled_at = CURRENT_TIMESTAMP, pending_token = NULL WHERE id = ? AND status = 'pending_payment'`)
    .bind(bookingId)
    .run();
  return (r.meta?.changes ?? 0) > 0;
}

/** A refund made in Stripe (by hand, or ours): the booking records the larger cumulative amount. */
export async function recordBookingRefund(db: D1Database, paymentIntentId: string, refundedCents: number): Promise<boolean> {
  const r = await db
    .prepare('UPDATE bookings SET refunded_cents = MAX(refunded_cents, ?) WHERE payment_intent_id = ?')
    .bind(refundedCents, paymentIntentId)
    .run();
  return (r.meta?.changes ?? 0) > 0;
}
