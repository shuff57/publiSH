import type { Customer, Order, OrderItem } from '@/lib/types';
import { wrapHtml, escapeHtml, formatUSD, returnsUrl, type EmailContent, textFooter, EMAIL, button, label } from './_layout';
import { site } from '../../site';
import { isDropStore } from '../../storefront';
import { firstOrderPaidLine, type FirstOrderPaid } from '../../checkout/first-order';

export interface OrderConfirmationInput {
  customer: Pick<Customer, 'name' | 'email'>;
  order: Pick<Order, 'id' | 'totalAmount' | 'shippingAddress' | 'createdAt'> & {
    fulfillment?: 'ship' | 'pickup';
    shippingAmount?: number;
    proudToPayAmount?: number;
    artistPick?: boolean;
    /** Sales tax collected (already in totalAmount); 0 or absent shows no tax line. */
    taxAmount?: number;
    /** Taken off by a discount code (already in totalAmount). */
    discountAmount?: number;
    discountCode?: string | null;
    /** Paid by a gift card (lib/gift-redeem.ts), of totalAmount, and the card's last 4 characters. */
    giftAmount?: number;
    giftLast4?: string | null;
    /** The first-order discount given back after paying (lib/first-order.ts), if this was the address's first order. */
    firstOrder?: FirstOrderPaid | null;
    /** Shipping is quoted after the order (SiteConfig.shippingNote): this stands where the shipping line would. */
    shippingNote?: string | null;
    /** The order came from a quote, whose price covers shipping. */
    shippingIncluded?: boolean;
  };
  items: Array<
    Pick<OrderItem, 'quantity' | 'unitPrice'> & {
      productName: string;
      /** Readable options summary, e.g. 'Garnet, Large (11 cm), "Avery"'. */
      size?: string | null;
      finalSale?: boolean;
    }
  >;
  trackingUrl: string;
}

export function orderConfirmation(input: OrderConfirmationInput): EmailContent {
  const { customer, order, items, trackingUrl } = input;
  const pickup = order.fulfillment === 'pickup';
  const quoted = order.shippingNote ?? null;
  // A drop shop sells finished pieces: none of the made-to-order printing words.
  const drop = isDropStore(site());
  const shipping = order.shippingAmount ?? 0;
  const tax = order.taxAmount ?? 0;
  const proudToPay = order.proudToPayAmount ?? 0;
  const discount = order.discountAmount ?? 0;
  const gift = order.giftAmount ?? 0;
  const discountLabel = order.discountCode ? `Discount (${order.discountCode})` : 'Discount';
  const subtotal = items.reduce((s, it) => s + it.unitPrice * it.quantity, 0);
  const first = customer.name.split(' ')[0] || customer.name;
  const subject = `Your ${site().name} order #${order.id}`;

  const rows = items
    .map(
      (it) => `
    <tr>
      <td style="padding:12px 0;border-bottom:1px solid ${EMAIL.line};vertical-align:top;">
        <span style="font-family:${EMAIL.serif};font-size:17px;color:${EMAIL.ink};">${escapeHtml(it.productName)}</span>${it.quantity > 1 ? ` <span style="color:${EMAIL.muted};">&times; ${it.quantity}</span>` : ''}
        ${it.size ? `<br><span style="font-family:${EMAIL.serif};font-style:italic;font-size:14px;color:${EMAIL.muted};">${escapeHtml(it.size)}</span>` : ''}
      </td>
      <td style="padding:12px 0;border-bottom:1px solid ${EMAIL.line};text-align:right;vertical-align:top;font-family:${EMAIL.serif};font-size:16px;">${formatUSD(it.unitPrice * it.quantity)}</td>
    </tr>`
    )
    .join('');

  const sumRow = (k: string, v: string, strong = false) =>
    `<tr><td style="padding:4px 0;${strong ? `font-family:${EMAIL.serif};font-size:19px;color:${EMAIL.ink};padding-top:10px;` : `color:${EMAIL.muted};`}">${k}</td><td style="padding:4px 0;text-align:right;${strong ? `font-family:${EMAIL.serif};font-size:19px;color:${EMAIL.ink};padding-top:10px;` : `color:${EMAIL.muted};`}">${v}</td></tr>`;

  const html = wrapHtml(
    `
    <p style="margin:0 0 6px 0;font-family:${EMAIL.sans};font-size:10px;letter-spacing:0.2em;text-transform:uppercase;color:${EMAIL.bronze};">Order #${order.id}</p>
    <h1 style="margin:0 0 14px 0;font-family:${EMAIL.serif};font-weight:400;font-size:30px;line-height:1.15;color:${EMAIL.ink};">Thank you, ${escapeHtml(first)}.</h1>
    <p style="margin:0 0 22px 0;">
      ${pickup
        ? 'Your order is in. We will email you again when it is ready to pick up, with the address and a time.'
        : order.artistPick
          ? 'Your order is in. The artist will choose your piece. We will email you a tracking number when it ships.'
          : drop
            ? 'Your order is in. We will email you a tracking number when it ships.'
            : 'Your order is in. Made-to-order pieces are printed now; we will email you a tracking number when it ships.'}
    </p>

    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-top:1px solid ${EMAIL.line};">${rows}</table>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:10px 0 24px 0;font-size:14px;">
      ${sumRow('Subtotal', formatUSD(subtotal))}
      ${proudToPay > 0 ? sumRow('Proud to Pay', formatUSD(proudToPay)) : ''}
      ${discount > 0 ? sumRow(escapeHtml(discountLabel), `−${formatUSD(discount)}`) : ''}
      ${quoted ? '' : sumRow(pickup ? 'Local pickup' : 'Shipping', shipping === 0 ? (order.shippingIncluded ? 'Included' : 'Free') : formatUSD(shipping))}
      ${tax > 0 ? sumRow('Sales tax', formatUSD(tax)) : ''}
      ${sumRow('Total', formatUSD(order.totalAmount), true)}
      ${gift > 0 ? sumRow(`Gift card (••${escapeHtml(order.giftLast4 ?? '')})`, `−${formatUSD(gift)}`) : ''}
      ${gift > 0 ? sumRow('Paid by bank card', formatUSD(Math.max(0, order.totalAmount - gift))) : ''}
    </table>
    ${order.firstOrder && order.firstOrder.cents > 0 ? `<p style="margin:0 0 24px 0;color:${EMAIL.ink};">${escapeHtml(firstOrderPaidLine(order.firstOrder))}</p>` : ''}

    ${quoted ? `<p style="margin:0 0 24px 0;color:${EMAIL.ink};">${escapeHtml(quoted)}</p>` : ''}

    ${!pickup && order.shippingAddress
      ? `${label('Shipping to')}<p style="margin:0 0 24px 0;white-space:pre-wrap;">${escapeHtml(order.shippingAddress)}</p>`
      : ''}

    <p style="margin:8px 0 18px 0;">${button(trackingUrl, 'View your order')}</p>
    <p style="margin:0;font-size:13px;color:${EMAIL.muted};">Questions? Reply to this email and it reaches ${drop ? 'the shop' : 'the maker'}. &middot; <a href="${escapeHtml(returnsUrl())}" style="color:${EMAIL.muted};">Returns</a></p>
    `,
    `Order #${order.id} is in. Total ${formatUSD(order.totalAmount)}.`
  );

  const text = [
    `Thank you, ${first}.`,
    ``,
    `Your ${site().name} order #${order.id} is in.`,
    pickup ? `We will email you when it is ready to pick up.` : `We will email you a tracking number when it ships.`,
    ``,
    ...items.map((it) => `- ${it.productName}${it.quantity > 1 ? ` x${it.quantity}` : ''}${it.size ? ` (${it.size})` : ''}  ${formatUSD(it.unitPrice * it.quantity)}`),
    ``,
    `Subtotal: ${formatUSD(subtotal)}`,
    ...(proudToPay > 0 ? [`Proud to Pay: ${formatUSD(proudToPay)}`] : []),
    ...(discount > 0 ? [`${discountLabel}: -${formatUSD(discount)}`] : []),
    ...(quoted ? [] : [`${pickup ? 'Local pickup' : 'Shipping'}: ${shipping === 0 ? (order.shippingIncluded ? 'Included' : 'Free') : formatUSD(shipping)}`]),
    ...(tax > 0 ? [`Sales tax: ${formatUSD(tax)}`] : []),
    `Total: ${formatUSD(order.totalAmount)}`,
    ...(quoted ? [quoted] : []),
    ...(gift > 0 ? [`Gift card (••${order.giftLast4 ?? ''}): -${formatUSD(gift)}`, `Paid by bank card: ${formatUSD(Math.max(0, order.totalAmount - gift))}`] : []),
    ...(order.firstOrder && order.firstOrder.cents > 0 ? [``, firstOrderPaidLine(order.firstOrder)] : []),
    ``,
    !pickup && order.shippingAddress ? `Shipping to:\n${order.shippingAddress}\n` : '',
    `Your order: ${trackingUrl}`,
    `Questions? Reply to this email.`,
    `Returns: ${returnsUrl()}`,
  ].join('\n');

  return { subject, html, text: text + textFooter() };
}
