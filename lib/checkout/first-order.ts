// The first-order discount (customer tools 8, PR C; owner 2026-12-13): refunded right after paying, topped up to the
// better. Pure, in whole cents: what the first-order rule would give back for an order, worked out at Pay with the same
// figures checkout charged (lib/checkout/auto-discount.ts), and paid only once the order is the address's first paid one
// (lib/first-order.ts). Never shown before payment.
import type { DiscountLine } from './auto-discount';

const usd = (cents: number) => `$${(cents / 100).toFixed(cents % 100 === 0 ? 0 : 2)}`;

export interface FirstOrderRule {
  /** Percent back, 1-100. */
  percent: number;
  /** On the pieces a rule counts (not private listings); null: any order. */
  minOrderCents: number | null;
}

/** Pre-tax sums as checkout works them out (orderSums). */
interface Sums {
  subtotalCents: number;
  discountCents: number;
  shippingCents: number;
}

/**
 * What a first order gets back, in cents: the percent of the pieces a rule counts, less what the order's code or
 * automatic rule already saved it (free shipping included: one discount per order, the better one), never more than the
 * pieces were paid; plus that part's share of the sales tax; never more than the order's total. 0: nothing.
 */
export function firstOrderBack(
  rule: FirstOrderRule,
  order: { lines: readonly DiscountLine[]; chosen: Sums; none: Sums; taxCents: number; totalCents: number; shippingTaxCents?: number }
): number {
  if (!Number.isInteger(rule.percent) || rule.percent < 1) return 0;
  const eligibleCents = order.lines.reduce((s, l) => s + (l.private ? 0 : l.cents), 0);
  if (eligibleCents <= 0 || (rule.minOrderCents && eligibleCents < rule.minOrderCents)) return 0;
  const worth = Math.round((eligibleCents * Math.min(rule.percent, 100)) / 100);
  const payable = (s: Sums) => s.subtotalCents - s.discountCents + s.shippingCents;
  const saved = Math.max(0, payable(order.none) - payable(order.chosen));
  const piecesPaid = order.chosen.subtotalCents - order.chosen.discountCents;
  const pieces = Math.min(Math.max(0, worth - saved), piecesPaid);
  if (pieces <= 0) return 0;
  // The sales tax on the pieces given back: their share of the tax on the pieces (the shipping's tax stays: shipping isn't
  // given back).
  const piecesTax = Math.max(0, order.taxCents - Math.max(0, order.shippingTaxCents ?? 0));
  const tax = piecesPaid > 0 ? Math.round((piecesTax * pieces) / piecesPaid) : 0;
  return Math.max(0, Math.min(pieces + tax, order.totalCents));
}

/** The line buyers see before paying, the same for everyone (owner: product page and cart). */
export function firstOrderLine(rule: FirstOrderRule): string {
  const min = rule.minOrderCents ? ` of ${usd(rule.minOrderCents)} or more` : '';
  return `First order${min}? ${rule.percent}% back to your card after you pay, less any discount the order already gets.`;
}

/** What a paid first order got back, for the confirmation page and email. */
export interface FirstOrderPaid {
  cents: number;
  /** The part back on the gift card that paid part of the order (the rest goes to the bank card). */
  giftCents: number;
  giftLast4: string | null;
  /** Not through yet (Stripe refused for now): tried again later. */
  pending?: boolean;
}

/** "First order: $6 back to your card (it can take a few days)." On its way, while it isn't through yet. */
export function firstOrderPaidLine(p: FirstOrderPaid): string {
  const cardCents = p.cents - p.giftCents;
  const back = p.pending ? 'on its way back' : 'back';
  if (p.giftCents <= 0) return `First order: ${usd(p.cents)} ${back} to your card (it can take a few days).`;
  const gift = `${usd(p.giftCents)} ${p.pending ? 'going back ' : ''}on your gift card${p.giftLast4 ? ` ending ${p.giftLast4}` : ''}`;
  if (cardCents <= 0) return `First order: ${gift}.`;
  return `First order: ${usd(p.cents)} ${back}: ${usd(cardCents)} to your card (it can take a few days) and ${gift}.`;
}
