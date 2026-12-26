// Plain words for what the order screens show. The stored values (status codes, email kinds, UTC timestamps)
// stay as they are; only what a person reads changes here.

/** What an order's status is called on the owner's screens. */
const STATUS_LABEL: Record<string, string> = {
  pending: 'New',
  processing: 'Being made',
  ready_for_pickup: 'Ready for pickup',
  shipped: 'Shipped',
  out_for_delivery: 'Out for delivery',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
  refunded: 'Refunded',
  pending_payment: 'Not paid',
};

export function orderStatusLabel(status: string): string {
  return STATUS_LABEL[status] ?? status.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

/** What a pickup order saves where a shipped one keeps its address, followed by the buyer's name and phone. */
export const PICKUP_ADDRESS = 'Local pickup';

/**
 * Is this a local-pickup order? The one rule for the buyer's page, the status email and the owner's screens. Orders
 * from before the delivery method was saved (migration 0042) read 'ship', but a pickup one still starts its address
 * with "Local pickup" (app/api/checkout/session/route.ts, lib/quote-pay.ts).
 */
export function isPickupOrder(fulfillment: string | null | undefined, shippingAddress: string | null | undefined): boolean {
  return fulfillment === 'pickup' || Boolean(shippingAddress?.startsWith(PICKUP_ADDRESS));
}

/** A status on the owner's screens for one order: a delivered pickup order was picked up. */
export function adminStatusLabel(status: string, pickup: boolean): string {
  return pickup && status === 'delivered' ? 'Picked up' : orderStatusLabel(status);
}

// The buyer's order page. A shipped order goes placed → made → shipped → out for delivery → delivered. A pickup
// order is never shipped (the server refuses it, lib/admin-orders.ts), so its road is placed → made → ready for
// pickup → picked up, with "delivered" read as "picked up". The stored statuses are the same for both.
const SHIP_STEPS = ['pending', 'processing', 'shipped', 'out_for_delivery', 'delivered'] as const;
const PICKUP_STEPS = ['pending', 'processing', 'ready_for_pickup', 'delivered'] as const;

const BUYER_LABEL: Record<string, string> = {
  pending: 'Order Placed',
  processing: 'Being made',
  ready_for_pickup: 'Ready for pickup',
  shipped: 'Shipped',
  out_for_delivery: 'Out for Delivery',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
  refunded: 'Refunded',
};
const PICKUP_LABEL: Record<string, string> = { ...BUYER_LABEL, pending: 'Order placed', delivered: 'Picked up' };

/** What the buyer reads for a status: a delivered pickup order was picked up. */
export function buyerStatusLabel(status: string, pickup: boolean): string {
  return (pickup ? PICKUP_LABEL : BUYER_LABEL)[status] ?? orderStatusLabel(status);
}

export type StepState = 'done' | 'current' | 'upcoming';

/**
 * The timeline on the buyer's order page, or null when there is none to show (a new order, a cancelled or refunded
 * one, or a status that isn't on this order's road).
 */
export function buyerSteps(status: string, pickup: boolean): { status: string; label: string; state: StepState }[] | null {
  const steps: readonly string[] = pickup ? PICKUP_STEPS : SHIP_STEPS;
  const current = steps.indexOf(status);
  if (current <= 0) return null;
  return steps.map((s, i) => ({
    status: s,
    label: buyerStatusLabel(s, pickup),
    // The last step is the end of the road: it is finished, not "current".
    state: i < current || (i === current && i === steps.length - 1) ? 'done' : i === current ? 'current' : 'upcoming',
  }));
}

/** The emails the shop logs for an order, in words the owner would use. */
const EMAIL_LABEL: Record<string, string> = {
  order_confirmation: 'Order confirmation to the buyer',
  status_update: 'Status update to the buyer',
  admin_alert: 'New-order alert to you',
  quote: 'Quote to the buyer',
  form_autoreply: 'Reply to a contact form',
};

export function emailKindLabel(kind: string): string {
  return EMAIL_LABEL[kind] ?? kind.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

// Order times are stored as 'YYYY-MM-DD HH:MM:SS' in UTC.
function parse(stored: string | null | undefined): Date | null {
  if (!stored) return null;
  const d = new Date(stored.includes('T') ? stored : `${stored.replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** 'Dec 18, 2026', or the stored text when it can't be read. */
export function orderDate(stored: string | null | undefined): string {
  const d = parse(stored);
  return d ? d.toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' }) : (stored ?? '');
}

/** 'Dec 18, 2026, 2:38 am UTC'. The time carries its zone because the server keeps UTC. */
export function orderDateTime(stored: string | null | undefined): string {
  const d = parse(stored);
  if (!d) return stored ?? '';
  const time = d.toLocaleTimeString('en-US', { timeZone: 'UTC', hour: 'numeric', minute: '2-digit' }).replace(' AM', ' am').replace(' PM', ' pm');
  return `${orderDate(stored)}, ${time} UTC`;
}

/** "River Stone, Rainline x2 and 1 more": what is in an order, for a list row. Two names at most. */
export function itemsSummary(items: { name: string | null; quantity: number }[]): string {
  const names = items.map(i => `${i.name?.trim() || 'Custom item'}${i.quantity > 1 ? ` \u00d7${i.quantity}` : ''}`);
  if (names.length <= 2) return names.join(', ');
  return `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
}
