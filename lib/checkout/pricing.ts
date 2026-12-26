// Prices for a cart line and the shipping charge. Pure, so the cart, the checkout page and
// the server compute the same numbers. The server is the authority: it re-checks every line
// against the database before charging.
import { optionName, type Piece, type ShopSettings } from '@/lib/catalog-types';
import { spreadDiscount, type AppliedDiscount } from './discount';

export type Fulfillment = 'ship' | 'pickup';

export interface LineChoice {
  finish?: string;
  size?: string;
  text?: string;
}

const cents = (n: number) => Math.round(n * 100);

/**
 * Check a buyer's choices against a piece and price one unit. Returns a readable summary
 * of the options for the order line, e.g. 'Garnet, Large (11 cm), "Avery"'.
 */
export function priceLine(
  piece: Piece,
  choice: LineChoice
): { ok: true; unitPrice: number; label: string; text: string | null } | { ok: false; error: string } {
  const parts: string[] = [];
  let unitCents = cents(piece.price);

  if (piece.finishes.length > 0) {
    const f = piece.finishes.find((x) => x.name === choice.finish);
    if (!f) return { ok: false, error: `Choose a ${optionName(piece.optionNames, 1).toLowerCase()} for "${piece.name}".` };
    unitCents += cents(f.priceDelta ?? 0);
    parts.push(f.name);
  }

  if (piece.sizes.length > 0) {
    const s = piece.sizes.find((x) => x.label === choice.size);
    if (!s) return { ok: false, error: `Choose a ${optionName(piece.optionNames, 2).toLowerCase()} for "${piece.name}".` };
    unitCents += cents(s.priceDelta);
    parts.push(s.note ? `${s.label} (${s.note})` : s.label);
  }

  let text: string | null = null;
  const typed = (choice.text ?? '').trim();
  if (piece.personalization) {
    const p = piece.personalization;
    if (typed.length > p.maxLength) return { ok: false, error: `"${piece.name}": the text can be at most ${p.maxLength} characters.` };
    if (p.required && !typed) return { ok: false, error: `"${piece.name}" needs the ${p.label.toLowerCase()}.` };
    if (typed) {
      text = typed;
      unitCents += cents(p.price);
      parts.push(`“${typed}”`);
    }
  } else if (typed) {
    return { ok: false, error: `"${piece.name}" cannot be personalized.` };
  }

  return { ok: true, unitPrice: unitCents / 100, label: parts.join(', '), text };
}

/** Shipping for an order. Pickup is free; shipping is flat, or free at the threshold. */
export function shippingFor(subtotal: number, fulfillment: Fulfillment, settings: ShopSettings): number {
  if (fulfillment === 'pickup') return 0;
  if (settings.freeShippingOver !== null && cents(subtotal) >= cents(settings.freeShippingOver)) return 0;
  return settings.shippingFlat;
}

/** Dollars to Stripe's integer cents. */
export const toCents = cents;

/**
 * An order's sums in cents, with its one discount if there is one (a code, or an automatic rule): the discount comes off
 * the products (spread over the lines, so each line's taxable amount drops by its share; or line by line, as an
 * automatic rule gives it: buy X get 1 puts the free piece's price on its own line), free shipping makes shipping 0, and
 * the free-shipping threshold looks at the products after the discount.
 */
export function orderSums(
  lineCents: readonly number[],
  fulfillment: Fulfillment,
  settings: ShopSettings,
  applied: (Pick<AppliedDiscount, 'discountCents' | 'freeShipping'> & { shares?: readonly number[] }) | null
): { subtotalCents: number; discountCents: number; taxableLines: number[]; shippingCents: number } {
  const subtotalCents = lineCents.reduce((s, c) => s + c, 0);
  const given = applied?.shares;
  // Shares given line by line are used only when they fit: one per line, none below 0 or above its line.
  const fits = !!given && given.length === lineCents.length && given.every((x, i) => Number.isInteger(x) && x >= 0 && x <= lineCents[i]);
  const discountCents = fits ? given!.reduce((s, x) => s + x, 0) : Math.min(subtotalCents, Math.max(0, applied?.discountCents ?? 0));
  const shares = fits ? [...given!] : spreadDiscount(lineCents, discountCents);
  const shippingCents = applied?.freeShipping ? 0 : cents(shippingFor((subtotalCents - discountCents) / 100, fulfillment, settings));
  return { subtotalCents, discountCents, taxableLines: lineCents.map((c, i) => c - shares[i]), shippingCents };
}
