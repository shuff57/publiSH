// Discount code maths, in whole cents. Pure, so the checkout page's preview and the server that
// charges compute the same numbers (the server is the authority). The rules live in lib/discounts.ts.

export type DiscountKind = 'percent' | 'amount' | 'shipping';

/** What a code does to one order. */
export interface AppliedDiscount {
  code: string;
  kind: DiscountKind;
  /** Taken off the products (never off shipping or tax). */
  discountCents: number;
  /** Shipping is free with this code. */
  freeShipping: boolean;
  /** For the order summary: "15% off", "$10 off", "Free shipping". */
  label: string;
}

/** Stripe's smallest charge: a code may not bring an order below it. */
export const MIN_CHARGE_CENTS = 50;

/** A code as stored and compared: trimmed, upper case. Null when it is not a usable code. */
export function normalizeCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const c = raw.trim().toUpperCase();
  return /^[A-Z0-9][A-Z0-9_-]{2,29}$/.test(c) ? c : null;
}

const usd = (cents: number) => `$${(cents / 100).toFixed(cents % 100 === 0 ? 0 : 2)}`;

/** "15% off", "$10 off", "Free shipping". */
export function describeDiscount(kind: DiscountKind, value: number): string {
  if (kind === 'percent') return `${value}% off`;
  if (kind === 'amount') return `${usd(value)} off`;
  return 'Free shipping';
}

/** How much a code takes off products that cost `subtotalCents`. Never more than they cost. */
export function discountOff(kind: DiscountKind, value: number, subtotalCents: number): number {
  if (subtotalCents <= 0) return 0;
  if (kind === 'percent') return Math.min(subtotalCents, Math.round((subtotalCents * Math.min(100, Math.max(0, value))) / 100));
  if (kind === 'amount') return Math.min(subtotalCents, Math.max(0, value));
  return 0;
}

/**
 * The discount spread over the lines, in proportion to what each costs, so each line's taxable amount
 * drops by its share (Stripe Tax is given the discounted lines). Largest remainder: the shares add up
 * to the discount exactly and no line goes below zero.
 */
export function spreadDiscount(lineCents: readonly number[], discountCents: number): number[] {
  const total = lineCents.reduce((s, c) => s + c, 0);
  if (total <= 0 || discountCents <= 0) return lineCents.map(() => 0);
  const d = Math.min(discountCents, total);
  const raw = lineCents.map((c) => (c * d) / total);
  const shares = raw.map(Math.floor);
  let left = d - shares.reduce((s, c) => s + c, 0);
  const order = raw.map((r, i) => ({ i, frac: r - Math.floor(r) })).sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (const { i } of order) {
    if (left <= 0) break;
    if (shares[i] < lineCents[i]) {
      shares[i] += 1;
      left -= 1;
    }
  }
  return shares;
}
