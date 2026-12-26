import type { Customer, Order, OrderStatus } from '@/lib/types';
import { wrapHtml, escapeHtml, returnsUrl, type EmailContent, textFooter, EMAIL, button, label } from './_layout';
import { site } from '../../site';
import { isDropStore } from '../../storefront';

export function pickupInstructions(details?: string | null) {
  return details?.trim() || 'Reply to this email and we will arrange a time.';
}

export interface StatusUpdateInput {
  customer: Pick<Customer, 'name' | 'email'>;
  order: Pick<Order, 'id' | 'trackingCarrier' | 'trackingNumber'>;
  newStatus: OrderStatus;
  trackingUrl: string;
  /** Set for a partial refund (status unchanged): dollars refunded in this step and in total. */
  partialRefund?: { amount: number; totalRefunded: number };
  /** For ready_for_pickup: the private address and hours from admin Settings. */
  pickupDetails?: string | null;
  /** A local-pickup order: "delivered" reads as picked up, as on the buyer's order page. */
  pickup?: boolean;
}

const PICKED_UP = { headline: 'Picked up', body: 'You have picked up your order. We hope you love it.' };

/** A drop shop sells finished pieces: nothing is being printed. */
const DROP_PROCESSING = { headline: 'Processing', body: 'We are getting your order ready.' };

const STATUS_COPY: Record<OrderStatus, { headline: string; body: string }> = {
  pending: { headline: 'Order received', body: 'We have your order and it is in the queue.' },
  processing: { headline: 'Being made', body: 'Your pieces are being printed and finished by hand.' },
  ready_for_pickup: { headline: 'Ready for pickup', body: 'Your order is finished and waiting for you.' },
  shipped: { headline: 'On its way', body: 'Your order has shipped.' },
  out_for_delivery: { headline: 'Out for delivery', body: 'Your order is out for delivery today.' },
  delivered: { headline: 'Delivered', body: 'Your order has been delivered. We hope you love it.' },
  cancelled: { headline: 'Order cancelled', body: 'Your order has been cancelled. If this was unexpected, reply to this email.' },
  refunded: {
    headline: 'Order refunded',
    body: 'Your order has been refunded in full to your original payment method. Your bank may take a few days to show it.',
  },
};

export function statusUpdate(input: StatusUpdateInput): EmailContent {
  const { customer, order, newStatus, trackingUrl } = input;
  const pr = input.partialRefund;
  const money = (n: number) => `$${n.toFixed(2)}`;
  const copy = pr
    ? {
        headline: 'Partial refund issued',
        body: `We refunded ${money(pr.amount)} to your original payment method (${money(pr.totalRefunded)} refunded so far). Your bank may take a few days to show it.`,
      }
    : input.pickup && newStatus === 'delivered'
      ? PICKED_UP
      : (newStatus === 'processing' && isDropStore(site()) ? DROP_PROCESSING : STATUS_COPY[newStatus]);
  const subject = `Order #${order.id}: ${copy.headline}`;
  const first = customer.name.split(' ')[0] || customer.name;

  const tracking = newStatus === 'shipped' && order.trackingCarrier && order.trackingNumber;
  const pickup = newStatus === 'ready_for_pickup' && !pr;
  const details = pickup ? pickupInstructions(input.pickupDetails) : '';

  const block = (title: string, body: string) =>
    `<div style="margin:0 0 22px 0;padding:16px 18px;background:#F4EBDD;border-left:3px solid ${EMAIL.bronze};">${label(title)}<p style="margin:0;white-space:pre-wrap;font-size:15px;">${body}</p></div>`;

  const html = wrapHtml(
    `
    <p style="margin:0 0 6px 0;font-family:${EMAIL.sans};font-size:10px;letter-spacing:0.2em;text-transform:uppercase;color:${EMAIL.bronze};">Order #${order.id}</p>
    <h1 style="margin:0 0 12px 0;font-family:${EMAIL.serif};font-weight:400;font-size:30px;line-height:1.15;">${escapeHtml(copy.headline)}</h1>
    <p style="margin:0 0 22px 0;">${escapeHtml(first)}, ${escapeHtml(copy.body.charAt(0).toLowerCase() + copy.body.slice(1))}</p>
    ${tracking ? block('Tracking', `${escapeHtml(order.trackingCarrier!)} &middot; <strong>${escapeHtml(order.trackingNumber!)}</strong>`) : ''}
    ${pickup ? block('Where and when', escapeHtml(details)) : ''}
    <p style="margin:8px 0 18px 0;">${button(trackingUrl, 'View your order')}</p>
    <p style="margin:0;font-size:13px;color:${EMAIL.muted};">Questions? Reply to this email. &middot; <a href="${escapeHtml(returnsUrl())}" style="color:${EMAIL.muted};">Returns</a></p>
    `,
    `Order #${order.id}: ${copy.headline}`
  );

  const text = [
    `${copy.headline}`,
    ``,
    `${first}, ${copy.body.charAt(0).toLowerCase() + copy.body.slice(1)}`,
    tracking ? `\nTracking: ${order.trackingCarrier} ${order.trackingNumber}` : '',
    pickup ? `\nWhere and when:\n${details}` : '',
    ``,
    `Your order: ${trackingUrl}`,
    `Questions? Reply to this email.`,
    `Returns: ${returnsUrl()}`,
  ]
    .filter((l) => l !== '')
    .join('\n');

  return { subject, html, text: text + textFooter() };
}
