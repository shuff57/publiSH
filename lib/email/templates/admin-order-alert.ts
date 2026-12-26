import type { Customer, Order, OrderItem } from '@/lib/types';
import { wrapHtml, escapeHtml, formatUSD, type EmailContent, EMAIL, button, label } from './_layout';

export interface AdminOrderAlertInput {
  customer: Pick<Customer, 'name' | 'email' | 'phone'>;
  order: Pick<Order, 'id' | 'totalAmount' | 'shippingAddress' | 'createdAt'> & {
    fulfillment?: 'ship' | 'pickup';
    shippingAmount?: number;
    /** Sales tax collected (already in totalAmount). */
    taxAmount?: number;
    discountAmount?: number;
    discountCode?: string | null;
    notes?: string | null;
    /** Given back as the first-order discount (cents), right after paying (lib/first-order.ts). */
    firstOrderBackCents?: number;
  };
  items: Array<
    Pick<OrderItem, 'quantity' | 'unitPrice'> & {
      productName: string;
      size?: string | null;
      /** Exactly what the buyer typed, to print as-is. */
      personalization?: string | null;
    }
  >;
  adminUrl: string;
}

/** The maker's new-order email: what to make, for whom, and how it leaves. */
export function adminOrderAlert(input: AdminOrderAlertInput): EmailContent {
  const { customer, order, items, adminUrl } = input;
  const pickup = order.fulfillment === 'pickup';
  const count = items.reduce((n, it) => n + it.quantity, 0);
  const subject = `New order #${order.id}: ${count} ${count === 1 ? 'piece' : 'pieces'}, ${formatUSD(order.totalAmount)}${pickup ? ' (pickup)' : ''}`;

  const rows = items
    .map(
      (it) => `
      <tr><td style="padding:12px 0;border-bottom:1px solid ${EMAIL.line};">
        <span style="font-family:${EMAIL.serif};font-size:18px;">${it.quantity} &times; ${escapeHtml(it.productName)}</span>
        ${it.size ? `<br><span style="color:${EMAIL.muted};">${escapeHtml(it.size)}</span>` : ''}
        ${it.personalization ? `<br><span style="display:inline-block;margin-top:6px;padding:6px 10px;background:#F4EBDD;border-left:3px solid ${EMAIL.bronze};">Print exactly: <strong style="font-family:Menlo,Consolas,monospace;">${escapeHtml(it.personalization)}</strong></span>` : ''}
      </td></tr>`
    )
    .join('');

  const html = wrapHtml(
    `
    <h1 style="margin:0 0 6px 0;font-family:${EMAIL.serif};font-weight:400;font-size:28px;">New order #${order.id}</h1>
    <p style="margin:0 0 20px 0;color:${EMAIL.muted};">${formatUSD(order.totalAmount)} paid &middot; ${pickup ? 'Local pickup' : `Ship${order.shippingAmount ? ` (${formatUSD(order.shippingAmount)} charged)` : ' (free)'}`}${order.taxAmount ? ` &middot; ${formatUSD(order.taxAmount)} sales tax` : ''}${order.discountAmount ? ` &middot; ${escapeHtml(order.discountCode ?? 'a discount')} took ${formatUSD(order.discountAmount)} off` : ''}${order.firstOrderBackCents ? ` &middot; first order: ${formatUSD(order.firstOrderBackCents / 100)} given back` : ''}</p>

    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-top:1px solid ${EMAIL.line};margin-bottom:22px;">${rows}</table>

    ${label(pickup ? 'Pickup for' : 'Ship to')}
    <p style="margin:0 0 18px 0;white-space:pre-wrap;">${escapeHtml(pickup ? (order.shippingAddress ?? '').replace(/^Local pickup\n?/, '') || customer.name : order.shippingAddress ?? '(none)')}</p>

    ${label('Buyer')}
    <p style="margin:0 0 18px 0;">${escapeHtml(customer.name)} &middot; <a href="mailto:${escapeHtml(customer.email)}" style="color:${EMAIL.ink};">${escapeHtml(customer.email)}</a>${customer.phone ? ` &middot; ${escapeHtml(customer.phone)}` : ''}</p>

    ${order.notes ? `${label('Note from the buyer')}<p style="margin:0 0 18px 0;white-space:pre-wrap;">${escapeHtml(order.notes)}</p>` : ''}

    <p style="margin:12px 0 0 0;">${button(adminUrl, 'Open the order')}</p>
    `,
    `${count} ${count === 1 ? 'piece' : 'pieces'} for ${customer.name}, ${formatUSD(order.totalAmount)}`
  );

  const text = [
    `New order #${order.id}: ${formatUSD(order.totalAmount)} paid, ${pickup ? 'local pickup' : 'ship'}${order.taxAmount ? `, ${formatUSD(order.taxAmount)} sales tax` : ''}${order.discountAmount ? `, ${order.discountCode ?? 'a discount'} took ${formatUSD(order.discountAmount)} off` : ''}${order.firstOrderBackCents ? `, first order: ${formatUSD(order.firstOrderBackCents / 100)} given back` : ''}`,
    ``,
    ...items.flatMap((it) => [
      `- ${it.quantity} x ${it.productName}${it.size ? ` (${it.size})` : ''}`,
      ...(it.personalization ? [`    PRINT EXACTLY: ${it.personalization}`] : []),
    ]),
    ``,
    `${pickup ? 'Pickup for' : 'Ship to'}:`,
    pickup ? (order.shippingAddress ?? '').replace(/^Local pickup\n?/, '') || customer.name : order.shippingAddress ?? '(none)',
    ``,
    `Buyer: ${customer.name} <${customer.email}>${customer.phone ? `, ${customer.phone}` : ''}`,
    order.notes ? `\nNote: ${order.notes}` : '',
    ``,
    `Open: ${adminUrl}`,
  ].join('\n');

  return { subject, html, text };
}
