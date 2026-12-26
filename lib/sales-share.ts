// The share of a shop's own sales that publiSH takes (owner, 2026-12-19): per shop, per calendar month, banded.
// ONE place for the numbers, so the Makers market's fee (lib/market-shop.ts monthlyMarketFee), the Shop plan's price
// copy (components/showcase/pricing-lists.ts) and the notice to existing clients can never say different things.
// No imports: the showcase pages and the Worker's daily job both read it.

/** One band of a month's sales: the sales in it, up to `upToCents` in total for the month, are charged `basisPoints`/10,000. */
export interface SalesBand {
  upToCents: number;
  basisPoints: number;
}

/** 4% of the first $1,000, 2.5% of the next $4,000 ($1,000 to $5,000), 1.5% of anything above $5,000. */
export const SALES_BANDS: readonly SalesBand[] = [
  { upToCents: 100_000, basisPoints: 400 },
  { upToCents: 500_000, basisPoints: 250 },
  { upToCents: Infinity, basisPoints: 150 },
];

/**
 * The fee on a month's sales so far, in cents. Round on the cumulative total, so a stream of small sales pays the same
 * fee as one sale of the same value.
 */
export function salesFeeCents(monthSalesCents: number): number {
  let weighted = 0;
  let from = 0;
  for (const band of SALES_BANDS) {
    weighted += Math.max(0, Math.min(monthSalesCents, band.upToCents) - from) * band.basisPoints;
    from = band.upToCents;
  }
  return Math.round(weighted / 10_000);
}

/** A band's rate as the words say it: 400 → "4%", 250 → "2.5%", 150 → "1.5%". */
export const bandPercent = (basisPoints: number): string => `${basisPoints / 100}%`;

/** Whole dollars or dollars and cents, with thousands commas: 4000 → "$40", 5250 → "$52.50", 100000 → "$1,000". */
export function dollarsText(cents: number): string {
  const whole = cents % 100 === 0;
  return `$${(cents / 100).toLocaleString('en-US', whole ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Hosted Shop copy for pricing, the owner’s terms and Settings. The Makers market has its own clock. */
export function salesBandsText(): string {
  const [a, b, c] = SALES_BANDS;
  return `${bandPercent(a.basisPoints)} of the first ${dollarsText(a.upToCents)} of a month’s sales, ${bandPercent(b.basisPoints)} of the next ${dollarsText(b.upToCents - a.upToCents)}, and ${bandPercent(c.basisPoints)} of anything above ${dollarsText(b.upToCents)}`;
}

export const SHOP_SHARE_TIMING =
  'The bands reset each month in your shop’s time zone. We set the share when checkout starts and collect it when the buyer pays.';
export const SHOP_SHARE_HOLDS =
  'Unpaid checkouts hold a place in that month’s bands. A confirmed cancellation or refund frees up room for later checkouts in the same month. Other orders keep the share set at checkout.';
export const SHOP_SHARE_SALES =
  'We count what buyers pay by card for goods after discounts. Sales tax and shipping are excluded. Gift cards count when sold or topped up. Spending one does not count again. Quotes, classes and class passes carry no share.';
export const SHOP_SHARE_REFUNDS =
  'We return the share on the refunded goods. For a partial card refund, we use the original card payment’s split between goods, tax and shipping.';

/** An earlier checkout fills the first band. The next sale keeps its price even after that first order leaves. */
export function overlappingCheckoutExample(): string {
  const prior = SALES_BANDS[0].upToCents;
  const sale = 50_000;
  const fee = salesFeeCents(prior + sale) - salesFeeCents(prior);
  return `Suppose a ${dollarsText(prior)} checkout is pending when a ${dollarsText(sale)} checkout starts. The ${dollarsText(sale)} sale falls in the ${bandPercent(SALES_BANDS[1].basisPoints)} band. Its share stays ${dollarsText(fee)} even if the earlier checkout expires or the earlier sale is later refunded in full.`;
}
