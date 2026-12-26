import { getD1 } from './db';
import { recordChargeRefund } from './refund-record';
import { cancelPendingOrder, markOrderPaid } from './payments';
import { cancelPendingBooking, markBookingPaid, recordBookingRefund } from './class-payments';
import { sendBookingConfirmation } from './email/send';
import { cancelPassPurchase, getPass, markPaidLate, markPassPaid, recordPassDispute, recordPassRefund, recordPassRefundFailed } from './class-passes';
import { passBase, sendPassMail } from './class-pass-send';
import { cancelLostDisputeBookings } from './class-pass-close';
import { cancelGiftPurchase, getPurchase, markGiftPurchasePaid, recordGiftDispute, recordGiftPurchaseRefund } from './gift-cards';
import { giftBase, sendGiftMail } from './gift-card-send';
import { orderGift } from './gift-redeem';
import { rememberApplicationFee, saleForPayment, settleShare } from './shop-fee-return';

/**
 * publiSH's share (lib/shop-fee-return.ts) after a refund or a lost chargeback on a sale that carried one: given back
 * exactly, whichever way the shop refunded (the Refund button, or the Stripe dashboard). False when Stripe couldn't be
 * asked: the webhook answers 500 so Stripe sends the event again (settling is safe to repeat).
 */
async function shareBack(db: D1Database, paymentIntentId: string, reason: string, cardRefundedCents?: number): Promise<boolean> {
  try {
    const sale = await saleForPayment(db, paymentIntentId);
    if (sale) await settleShare(db, sale.sale, sale.id, { reason, ...(cardRefundedCents !== undefined ? { cardRefundedCents } : {}) });
    return true;
  } catch (err) {
    console.error('[shop-fee] share not given back yet: Stripe will retry', err instanceof Error ? err.message : err);
    return false;
  }
}

/** The application fee Stripe made on a paid sale, kept for giving it back later (best effort: settleShare reads it too). */
const keepFee = (db: D1Database, sale: 'order' | 'purchase', id: number) =>
  rememberApplicationFee(db, sale, id).catch((err) => console.error('[shop-fee] fee id not read yet', err instanceof Error ? err.message : err));


export type ShopStripeEvent = {
  id: string;
  type: string;
  account?: string;
  livemode?: boolean;
  data: {
    object: {
      id: string;
      metadata?: Record<string, string>;
      // Present on charge.* events: the PaymentIntent that created the charge
      // and the cumulative refunded amount in cents.
      payment_intent?: string | null;
      amount_refunded?: number;
      // PaymentIntent events: amount and currency in minor units / ISO code.
      amount?: number;
      // A PaymentIntent's amount actually taken (class passes check it against the pass's price).
      amount_received?: number;
      currency?: string;
      // charge.dispute.* events: the dispute's state (won, lost, needs_response, warning_closed, ...).
      status?: string;
    };
  };
};

export async function handleShopStripeEvent(event: ShopStripeEvent, suppliedDb?: D1Database): Promise<Response> {
  const database = () => suppliedDb ?? getD1();
  // Refunds map to orders by PaymentIntent id — charges don't carry our orderId
  // metadata, so the metadata gate below would drop this event. amount_refunded
  // is cumulative; recordChargeRefund keeps the larger value, so repeats and stale events are harmless.
  if (event.type === 'charge.refunded') {
    const charge = event.data.object;
    if (charge.payment_intent && typeof charge.amount_refunded === 'number') {
      // A PaymentIntent belongs to an order, a class booking or a class pass, never two of them. A class pass
      // (lib/class-passes.ts) completes its refund, or closes if refunded in the Stripe dashboard.
      // A database error answers 500, so Stripe sends it again: it must never pass for "not a pass".
      let gift: boolean;
      try {
        if (await recordPassRefund(database(), charge.payment_intent, charge.amount_refunded, new Date(), sendPassMail)) {
          return Response.json({ received: true });
        }
        // A failed gift lookup must not fall through to the order handler. Only this event carries the amount
        // refunded on a gift purchase, and an acknowledgement would lose both the card and share adjustments.
        gift = await recordGiftPurchaseRefund(database(), charge.payment_intent, charge.amount_refunded);
      } catch (err) {
        console.error('[stripe-shop] refund not recorded: Stripe will retry', err instanceof Error ? err.message : err);
        return Response.json({ error: 'not recorded' }, { status: 500 });
      }
      // A gift card purchase (lib/gift-cards.ts) closes what's unspent on its card; then bookings; then orders.
      if (gift) {
        if (!(await shareBack(database(), charge.payment_intent, 'refund', charge.amount_refunded))) return Response.json({ error: 'share not given back' }, { status: 500 });
        return Response.json({ received: true });
      }
      if (!(await recordBookingRefund(database(), charge.payment_intent, charge.amount_refunded).catch(() => false))) {
        await recordChargeRefund(database(), charge.payment_intent, charge.amount_refunded);
        // A refund made in the Stripe dashboard (or the Refund button's, seen again): the same exact share comes back.
        if (!(await shareBack(database(), charge.payment_intent, 'refund'))) return Response.json({ error: 'share not given back' }, { status: 500 });
      }
    }
    return Response.json({ received: true });
  }

  // Class passes: a refund that failed or was cancelled after it was counted (charge.refund.updated; the endpoint must
  // send it, docs/RUNBOOK.md) is flagged for the client. Not a pass's payment: on to anything else.
  if (event.type === 'charge.refund.updated' && event.data.object.payment_intent && (event.data.object.status === 'failed' || event.data.object.status === 'canceled')) {
    let pass: boolean;
    try {
      pass = await recordPassRefundFailed(database(), event.data.object.payment_intent, event.data.object.metadata, new Date(), { id: event.data.object.id, amount: event.data.object.amount });
    } catch (err) {
      console.error('[class-passes] failed refund not recorded: Stripe will retry', err instanceof Error ? err.message : err);
      return Response.json({ error: 'not recorded' }, { status: 500 });
    }
    if (pass) return Response.json({ received: true });
  }

  // Class passes (lib/class-passes.ts): a bank dispute or inquiry on a pass's payment, one row per dispute id. While one
  // is open the pass is frozen (its bookings stand); lost, the pass closes and its classes not yet begun are cancelled
  // (lib/class-pass-close.ts). Not a pass's payment: on to anything else that handles disputes.
  // (The Stripe webhook endpoint must send charge.dispute.created and charge.dispute.closed: see docs/RUNBOOK.md.)
  if ((event.type === 'charge.dispute.created' || event.type === 'charge.dispute.closed') && event.data.object.payment_intent) {
    const d = event.data.object;
    // A database error answers 500, so Stripe sends it again (recording it is idempotent): a pass must never stay
    // unfrozen because its dispute couldn't be read or written.
    let pass: boolean;
    try {
      pass = await recordPassDispute(database(), { disputeId: d.id, paymentIntentId: d.payment_intent!, closed: event.type === 'charge.dispute.closed', stripeStatus: d.status });
      if (pass) await cancelLostDisputeBookings(database(), d.payment_intent!);
    } catch (err) {
      console.error('[class-passes] dispute not recorded: Stripe will retry', err instanceof Error ? err.message : err);
      return Response.json({ error: 'not recorded' }, { status: 500 });
    }
    if (pass) return Response.json({ received: true });
  }

  // Bank disputes (chargebacks), and the bank's inquiries that may become one (statuses warning_*). On a gift card
  // purchase (lib/gift-cards.ts recordGiftDispute) each is followed by its id: the card is frozen while any is open and
  // opened again only when none is; lost (at close, or already at creation) → what's left is closed. Other disputes are
  // left to the Stripe dashboard. (The Stripe webhook endpoint must send charge.dispute.created and
  // charge.dispute.closed: see docs/RUNBOOK.md.)
  if (event.type === 'charge.dispute.created' || event.type === 'charge.dispute.closed') {
    const d = event.data.object;
    if (d.payment_intent) {
      const dispute = { id: String(d.id), event: event.type === 'charge.dispute.created' ? ('created' as const) : ('closed' as const), status: String(d.status ?? '') };
      // Not recorded: 500, so Stripe sends it again (recording it is safe to repeat).
      const recorded = await recordGiftDispute(database(), d.payment_intent, dispute).then(
        () => true,
        (err) => (console.error('[gift-cards] dispute not recorded', err), false)
      );
      if (!recorded) return Response.json({ error: 'dispute not recorded' }, { status: 500 });
      // A lost chargeback on a sale that carried publiSH's share (owner decision D, 2026-12-19): what is left of the share
      // goes back and the sale stops counting in the month. Won, or still open: nothing changes. (An order's dispute is
      // recorded in stripe_connect_disputes before this runs, lib/stripe-connect-events.ts.)
      if (dispute.status === 'lost' && !(await shareBack(database(), d.payment_intent, 'dispute lost'))) {
        return Response.json({ error: 'share not given back' }, { status: 500 });
      }
    }
    return Response.json({ received: true });
  }

  // Class bookings (lib/class-payments.ts) carry bookingId, not orderId: handled here, apart from orders.
  const bookingIdStr = event.data.object.metadata?.bookingId;
  if (bookingIdStr && !event.data.object.metadata?.orderId) {
    const bookingId = parseInt(bookingIdStr, 10);
    if (!Number.isFinite(bookingId)) return Response.json({ received: true, ignored: 'bad bookingId' });
    const db = database();
    if (event.type === 'payment_intent.succeeded') {
      const paid = await markBookingPaid(db, bookingId);
      if (paid?.token) await sendBookingConfirmation(paid.booking, paid.token).catch((err) => console.error('[classes] confirmation failed', err));
      return Response.json(paid ? { received: true } : { received: true, idempotent: true });
    }
    if (event.type === 'payment_intent.canceled') {
      await cancelPendingBooking(db, bookingId);
      return Response.json({ received: true });
    }
    return Response.json({ received: true, ignored: event.type });
  }

  // Class passes (lib/class-passes.ts) carry classPassId: issued and sent here, apart from orders. The event must be about
  // the pass's own payment, for its price with tax: a PaymentIntent made elsewhere with this metadata can't issue a pass.
  const passIdStr = event.data.object.metadata?.classPassId;
  if (passIdStr && !event.data.object.metadata?.orderId) {
    // Only a PaymentIntent's own events are a pass's business (others carry the metadata copied, and aren't checked).
    if (event.type !== 'payment_intent.succeeded' && event.type !== 'payment_intent.canceled') return Response.json({ received: true, ignored: event.type });
    const passId = parseInt(passIdStr, 10);
    if (!Number.isFinite(passId)) return Response.json({ received: true, ignored: 'bad classPassId' });
    const db = database();
    const pass = await getPass(db, passId);
    const o = event.data.object;
    if (!pass || pass.payment_intent_id !== o.id || (event.type === 'payment_intent.succeeded' && (o.amount_received ?? o.amount) !== pass.price_cents + pass.tax_cents)) {
      console.error('[class-passes] WEBHOOK MISMATCH: an event names a class pass but not its payment or amount; ignored', { passId, type: event.type });
      return Response.json({ received: true, ignored: 'payment does not match the pass' });
    }
    if (event.type === 'payment_intent.succeeded') {
      if (pass.status === 'cancelled') {
        // Kept (never purged) and shown in Admin → Classes → Passes for the client to refund.
        await markPaidLate(db, passId);
        console.error('[class-passes] PAID AFTER CANCELLED: a class pass was paid after it was cancelled; refund it in Stripe', { passId });
        return Response.json({ received: true, ignored: 'pass cancelled' });
      }
      const base = passBase();
      if (!base) {
        // No https address to link to: Stripe retries, and the daily job settles it once the address is set.
        console.error('[class-passes] NEXT_PUBLIC_SITE_URL not set: pass not issued yet', passId);
        return Response.json({ error: 'not ready' }, { status: 503 });
      }
      const flipped = await markPassPaid(db, passId, sendPassMail, { base });
      return Response.json(flipped ? { received: true } : { received: true, idempotent: true });
    }
    await cancelPassPurchase(db, passId);
    return Response.json({ received: true });
  }

  // Gift card purchases (lib/gift-cards.ts) carry giftPurchaseId: issued and sent here, apart from orders. A failed
  // payment leaves the purchase for another try; a cancelled one is stopped (its cap budget freed).
  const giftIdStr = event.data.object.metadata?.giftPurchaseId;
  if (giftIdStr && !event.data.object.metadata?.orderId) {
    const giftId = parseInt(giftIdStr, 10);
    if (!Number.isFinite(giftId)) return Response.json({ received: true, ignored: 'bad giftPurchaseId' });
    const db = database();
    // The event must be about this purchase's own payment, for its amount: a PaymentIntent made elsewhere with this
    // metadata can't issue a card. Logged loudly and acknowledged (a retry would never match either).
    const purchase = await getPurchase(db, giftId);
    if (!purchase || purchase.payment_intent_id !== event.data.object.id || (event.type === 'payment_intent.succeeded' && (event.data.object.amount_received ?? event.data.object.amount) !== purchase.amount_cents)) {
      console.error('[gift-cards] WEBHOOK MISMATCH: an event names a gift card purchase but not its payment or amount; ignored', { giftId, type: event.type });
      return Response.json({ received: true, ignored: 'payment does not match the purchase' });
    }
    if (event.type === 'payment_intent.succeeded' && purchase.status === 'cancelled') {
      console.error('[gift-cards] PAID AFTER CANCELLED: a gift card purchase was paid after it was cancelled; refund it or issue by hand', { giftId });
      return Response.json({ received: true, ignored: 'purchase cancelled' });
    }
    if (event.type === 'payment_intent.succeeded') {
      const base = giftBase();
      if (!base) {
        // No https address to link to: Stripe retries, and the daily job settles it once the address is set.
        console.error('[gift-cards] NEXT_PUBLIC_SITE_URL not set: purchase not issued yet', giftId);
        return Response.json({ error: 'not ready' }, { status: 503 });
      }
      const flipped = await markGiftPurchasePaid(db, giftId, sendGiftMail, { base });
      await keepFee(db, 'purchase', giftId);
      return Response.json(flipped ? { received: true } : { received: true, idempotent: true });
    }
    if (event.type === 'payment_intent.canceled') {
      await cancelGiftPurchase(db, giftId);
      return Response.json({ received: true });
    }
    return Response.json({ received: true, ignored: event.type });
  }

  const orderIdStr = event.data.object.metadata?.orderId;
  const orderId = orderIdStr ? parseInt(orderIdStr, 10) : NaN;

  if (!Number.isFinite(orderId)) {
    // Event we don't care about (missing orderId metadata). ACK to stop retries.
    return Response.json({ received: true, ignored: 'no orderId' });
  }

  const db = database();

  switch (event.type) {
    case 'payment_intent.succeeded': {
      // The event must be about the order's own payment, for what it was to take (its total less any gift card part): a
      // payment made elsewhere with this metadata can't mark it paid. Logged loudly and acknowledged (a retry would never
      // match either).
      const o = await db.prepare('SELECT status, quote_id, stripe_payment_intent_id AS pi, total_amount FROM orders WHERE id = ?').bind(orderId).first<{ status: string; quote_id: number | null; pi: string | null; total_amount: number }>();
      if (o) {
        const gift = await orderGift(db, orderId);
        // The payment was made for the total less the card's hold, whatever has happened to the hold since.
        const expected = Math.round(Number(o.total_amount) * 100) - (gift?.cents ?? 0);
        const got = event.data.object.amount_received ?? event.data.object.amount;
        if ((o.pi && o.pi !== event.data.object.id) || got !== expected) {
          console.error('[stripe-webhook] WEBHOOK MISMATCH: an event names an order but not its payment or amount; ignored', { orderId, expected, got });
          return Response.json({ received: true, ignored: 'payment does not match the order' });
        }
        // Money taken for a shop order already cancelled (its stock and any gift card hold given back): markOrderPaid
        // leaves it cancelled (a quote order is recorded paid instead), so someone must look.
        if (o.status === 'cancelled' && !o.quote_id) {
          console.error('[stripe-webhook] PAID AFTER CANCELLED: an order was paid after it was cancelled; refund it in Stripe or fulfil it by hand', { orderId });
        }
      }
      // Idempotent: only the delivery (or confirmation page visit) that flips the order sends emails.
      const flipped = await markOrderPaid(db, orderId);
      if (flipped) await keepFee(db, 'order', orderId);
      return Response.json(flipped ? { received: true } : { received: true, idempotent: true });
    }

    case 'payment_intent.payment_failed': {
      // A failed payment is not terminal — the customer can retry the same
      // PaymentIntent with a different card. Leave the order in
      // pending_payment so the retry flow finds it; ACK so Stripe stops
      // re-delivering. Cancellation only happens on payment_intent.canceled
      // (cart abandoned, PI explicitly cancelled by us, or Stripe expiry).
      return Response.json({ received: true, ignored: 'payment_failed (allow retry)' });
    }

    case 'payment_intent.canceled': {
      // Stock comes back once, whichever path (this webhook or the checkout page) cancels first.
      const cancelled = await cancelPendingOrder(db, orderId);
      return Response.json(cancelled ? { received: true } : { received: true, idempotent: true });
    }

    default:
      // Unhandled event type — ACK to stop retries
      return Response.json({ received: true, ignored: event.type });
  }
}
