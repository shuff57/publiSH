import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { getStripeEnv, verifyWebhookSignature } from '@/lib/stripe';
import { recordChargeRefund } from '@/lib/refund-record';
import { cancelPendingOrder, markOrderPaid } from '@/lib/payments';
import { cancelPendingBooking, markBookingPaid, recordBookingRefund } from '@/lib/class-payments';
import { sendBookingConfirmation } from '@/lib/email/send';


type StripeEvent = {
  id: string;
  type: string;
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
      currency?: string;
    };
  };
};

export async function POST(req: Request) {
  const { webhookSecret } = getStripeEnv();
  if (!webhookSecret) {
    return new NextResponse('Webhook secret not configured', { status: 503 });
  }

  const sig = req.headers.get('stripe-signature') ?? '';
  const rawBody = await req.text();

  const check = await verifyWebhookSignature(rawBody, sig, webhookSecret);
  if (!check.valid) {
    return new NextResponse(`Invalid signature: ${check.error}`, { status: 400 });
  }

  const event = JSON.parse(rawBody) as StripeEvent;

  // Refunds map to orders by PaymentIntent id — charges don't carry our orderId
  // metadata, so the metadata gate below would drop this event. amount_refunded
  // is cumulative; recordChargeRefund keeps the larger value, so repeats and stale events are harmless.
  if (event.type === 'charge.refunded') {
    const charge = event.data.object;
    if (charge.payment_intent && typeof charge.amount_refunded === 'number') {
      // A PaymentIntent belongs to an order or to a class booking, never both.
      if (!(await recordBookingRefund(getD1(), charge.payment_intent, charge.amount_refunded).catch(() => false))) {
        await recordChargeRefund(getD1(), charge.payment_intent, charge.amount_refunded);
      }
    }
    return NextResponse.json({ received: true });
  }

  // Class bookings (lib/class-payments.ts) carry bookingId, not orderId: handled here, apart from orders.
  const bookingIdStr = event.data.object.metadata?.bookingId;
  if (bookingIdStr && !event.data.object.metadata?.orderId) {
    const bookingId = parseInt(bookingIdStr, 10);
    if (!Number.isFinite(bookingId)) return NextResponse.json({ received: true, ignored: 'bad bookingId' });
    const db = getD1();
    if (event.type === 'payment_intent.succeeded') {
      const paid = await markBookingPaid(db, bookingId);
      if (paid?.token) await sendBookingConfirmation(paid.booking, paid.token).catch((err) => console.error('[classes] confirmation failed', err));
      return NextResponse.json(paid ? { received: true } : { received: true, idempotent: true });
    }
    if (event.type === 'payment_intent.canceled') {
      await cancelPendingBooking(db, bookingId);
      return NextResponse.json({ received: true });
    }
    return NextResponse.json({ received: true, ignored: event.type });
  }

  const orderIdStr = event.data.object.metadata?.orderId;
  const orderId = orderIdStr ? parseInt(orderIdStr, 10) : NaN;

  if (!Number.isFinite(orderId)) {
    // Event we don't care about (missing orderId metadata). ACK to stop retries.
    return NextResponse.json({ received: true, ignored: 'no orderId' });
  }

  const db = getD1();

  switch (event.type) {
    case 'payment_intent.succeeded': {
      // Idempotent: only the delivery (or confirmation page visit) that flips the order sends emails.
      const flipped = await markOrderPaid(db, orderId);
      return NextResponse.json(flipped ? { received: true } : { received: true, idempotent: true });
    }

    case 'payment_intent.payment_failed': {
      // A failed payment is not terminal — the customer can retry the same
      // PaymentIntent with a different card. Leave the order in
      // pending_payment so the retry flow finds it; ACK so Stripe stops
      // re-delivering. Cancellation only happens on payment_intent.canceled
      // (cart abandoned, PI explicitly cancelled by us, or Stripe expiry).
      return NextResponse.json({ received: true, ignored: 'payment_failed (allow retry)' });
    }

    case 'payment_intent.canceled': {
      // Stock comes back once, whichever path (this webhook or the checkout page) cancels first.
      const cancelled = await cancelPendingOrder(db, orderId);
      return NextResponse.json(cancelled ? { received: true } : { received: true, idempotent: true });
    }

    default:
      // Unhandled event type — ACK to stop retries
      return NextResponse.json({ received: true, ignored: event.type });
  }
}
