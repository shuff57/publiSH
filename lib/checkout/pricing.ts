// Prices for a cart line and the shipping charge. Pure, so the cart, the checkout page and
// the server compute the same numbers. The server is the authority: it re-checks every line
// against the database before charging.
import type { Piece, ShopSettings } from '@/lib/catalog-types';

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
    if (!f) return { ok: false, error: `Choose a finish for "${piece.name}".` };
    parts.push(f.name);
  }

  if (piece.sizes.length > 0) {
    const s = piece.sizes.find((x) => x.label === choice.size);
    if (!s) return { ok: false, error: `Choose a size for "${piece.name}".` };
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
