// How much of an order a gift card pays (lib/gift-redeem.ts), shared with the checkout page. No imports.

/** Stripe's smallest card payment. */
export const MIN_CHARGE_CENTS = 50;

/**
 * All of the card's balance, up to the whole total. What's left for the bank card is either nothing or at least
 * Stripe's smallest charge: a remainder of 1 to 49 cents takes that much off the card instead.
 */
export function giftPart(totalCents: number, balanceCents: number): number {
  if (totalCents <= 0 || balanceCents <= 0) return 0;
  const part = Math.min(balanceCents, totalCents);
  const rest = totalCents - part;
  if (rest > 0 && rest < MIN_CHARGE_CENTS) return Math.max(0, totalCents - MIN_CHARGE_CENTS);
  return part;
}
