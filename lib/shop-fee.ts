// publiSH's share of a hosted shop's sales (owner decision, 2026-12-19): per shop and per calendar month ON THE SHOP'S OWN
// CLOCK (owner, 2026-12-20: the site's time zone, lib/site.ts siteTimeZone; the Makers market keeps its UTC month), 4% of the
// first $1,000, 2.5% of the next $4,000, 1.5% above $5,000, taken as a Stripe application fee on each card payment. The
// Site plan takes nothing. The schedule is the Makers market's (lib/market-shop.ts monthlyMarketFee), rounded on the
// cumulative total so many small sales pay what one big sale would. lib/sales-share.ts holds the bands and rounding. This file adds what the
// orders and gift card purchases need (the month's net total before a sale, kept in step with concurrent checkouts, and
// the exact share a refund gives back) and the words. Giving the share back at Stripe: lib/shop-fee-return.ts.
//
// The owner's rules after the review (2026-12-19):
//   - A gift card carries the share when it is SOLD (a purchase or a top-up). Spending it carries none: an order's basis is
//     the goods the CARD pays, never the gift card's part, so a mixed order's share is the band rate on its card part only.
//   - The card's money counts as goods first when a GIFT CARD pays part (the gift card part covers sales tax and shipping
//     first): an order's basis is min(goods, card charge).
//   - A refund to the card is split between goods and the rest (sales tax, shipping) IN PROPORTION, the way Stripe Tax
//     reverses tax on the same refund (owner, 2026-12-20): goods refunded = card refunded × basis ÷ card charge, rounded
//     half up on the cumulative figure. The share given back is exactly the share on those goods (fee × goods refunded ÷
//     basis, rounded on the cumulative figure), never more than was taken. A lost chargeback gives back all that is left.
//     A $300 order with $30 tax and a $12 share, refunded $165: $150 of goods, $6.00 of share.
//   - The month's total is net of refunds: a refunded or charged-back sale stops counting by the goods refunded, for every
//     sale priced afterwards. Sales already priced are never re-priced (their fee is fixed on their PaymentIntent).
//   - An unpaid checkout ends when its RESERVATION_MINUTES end: lib/shop-fee-return.ts endStaleCheckouts cancels its
//     PaymentIntent and the order. Until then (and until Stripe confirms the cancel) it counts in the month.

import { dollarsText, salesBandsText, salesFeeCents, SHOP_SHARE_TIMING } from './sales-share';
import { siteKey, siteTimeZone } from './site';

/** The owner's site-specific sales-share agreement (2026-12-22). */
export const shopShareExempt = () => siteKey() === 'example';

/**
 * How long an unpaid checkout (or gift card purchase) that carries the share is kept. When it ends, the checkout ENDS
 * (owner, 2026-12-19): its PaymentIntent is cancelled at Stripe and the order cancelled, which gives its place in the
 * month back; a buyer who comes back starts checkout again (Stripe refuses to confirm a cancelled PaymentIntent). It
 * counts in the month until Stripe confirms the cancel, so a payment that lands meanwhile is never priced as if it
 * hadn't happened.
 */
export const RESERVATION_MINUTES = 35;

/**
 * The month a sale counts in: the calendar month on the SHOP's clock (owner, 2026-12-20), "2026-11" for a sale at 23:30
 * on 30 November in Los Angeles although it is already December in UTC. Intl does the zone's rules, summer time
 * included. The site's zone is lib/sites.ts timeZone (missing: America/Los_Angeles, as for class dates and gift cards).
 * Its own function: the Makers market's shopMonth (lib/market-shop.ts) stays the UTC month.
 */
export function feeMonth(date = new Date(), timeZone = siteTimeZone()): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit' }).formatToParts(date).map((x) => [x.type, x.value])
  );
  return `${p.year}-${p.month}`;
}

/** The sale's fee: the schedule's fee for this sale, but never more than the card is charged (Stripe refuses that). */
export function saleFee(priorCents: number, basisCents: number, chargeCents: number): number {
  if (basisCents <= 0 || chargeCents <= 0) return 0;
  const prior = Math.max(0, priorCents);
  return Math.min(salesFeeCents(prior + basisCents) - salesFeeCents(prior), chargeCents);
}

/**
 * An order's basis: the goods (its total less sales tax and shipping) the card pays. The card's money counts as goods
 * first, so a gift card part pays the tax and shipping first and then goods; the goods it paid for were counted when the
 * card was sold. 0 when the card pays nothing.
 */
export function orderBasis(goodsCents: number, chargeCents: number): number {
  return Math.max(0, Math.min(goodsCents, chargeCents));
}

/**
 * Goods refunded on a sale: the card's refunds so far (cumulative), split between goods and the rest in proportion, the
 * way Stripe Tax splits a refund (owner, 2026-12-20): card refunded × basis ÷ card charge, rounded half up with integer
 * math (the same as goodsRefundedSql), never past the basis. Where the card charge is all goods (no tax or shipping on
 * the card), it is the card refunded itself. A sale without a stored charge counts its basis as the charge.
 */
export function refundedGoods(basisCents: number, chargeCents: number | null | undefined, cardRefundedCents: number): number {
  const basis = Math.max(0, Math.round(basisCents));
  const charge = Math.max(basis, Math.round(Number(chargeCents ?? 0)));
  if (basis === 0 || charge === 0) return 0;
  const r = Math.max(0, Math.min(charge, Math.round(cardRefundedCents)));
  return Math.min(basis, Math.floor((2 * r * basis + charge) / (2 * charge)));
}

/**
 * refundedGoods in SQL, for a row with fee_basis_cents and fee_charge_cents and the card refunded `refunded` (an
 * integer cents expression). Integer division, exactly as refundedGoods.
 */
export const goodsRefundedSql = (refunded: string) => {
  const charge = 'MAX(fee_basis_cents, COALESCE(fee_charge_cents, fee_basis_cents))';
  // CAST: integer division even where a value arrives as a float (it truncates, the same as floor for these positives).
  return `MIN(fee_basis_cents, CAST((2 * MAX(0, MIN(${charge}, ${refunded})) * fee_basis_cents + ${charge}) / (2 * ${charge}) AS INTEGER))`;
};

/**
 * The share due back on a sale: fee × goods refunded ÷ basis, rounded half up on the cumulative goods refunded (so the
 * refunds' shares add up to the share on their total, never a cent more or less), all of it once the goods are all
 * refunded or the chargeback is lost. Integer math, the same as settleShares' SQL (lib/shop-fee-return.ts).
 */
export function shareDue(feeCents: number, basisCents: number, goodsRefundedCents: number, lost = false): number {
  if (feeCents <= 0 || basisCents <= 0) return 0;
  if (lost) return feeCents;
  const g = Math.max(0, Math.min(basisCents, Math.round(goodsRefundedCents)));
  return Math.min(feeCents, Math.floor((2 * feeCents * g + basisCents) / (2 * basisCents)));
}

/**
 * What the month's net total was before a sale, as a SQL expression with TWO binds (the month, twice). It counts what the
 * shop has sold under the schedule, less goods refunded since: orders not cancelled (unpaid ones included until their
 * reservation is ended and Stripe confirms it, so two buyers paying at once don't both get the first band) and gift card
 * purchases waiting or paid. Used inside the INSERT that writes the sale, so the read and the write are one statement.
 */
export const FEE_PRIOR_SQL = `(COALESCE((SELECT SUM(f.fee_basis_cents - COALESCE(f.fee_refunded_basis_cents, 0)) FROM orders f
    WHERE f.fee_month = ? AND f.fee_basis_cents IS NOT NULL AND f.status <> 'cancelled'), 0)
  + COALESCE((SELECT SUM(g.fee_basis_cents - COALESCE(g.fee_refunded_basis_cents, 0)) FROM gift_card_purchases g
    WHERE g.fee_month = ? AND g.fee_basis_cents IS NOT NULL AND g.status IN ('pending_payment', 'paid', 'refunded')), 0))`;

/** The bands in plain words, for Admin → Settings. */
export function feeBandsText(): string {
  return `Once your shop joins Stripe Connect, publiSH takes ${salesBandsText()}. ${SHOP_SHARE_TIMING}`;
}

export interface MonthShare {
  month: string;
  sales: number;
  salesCents: number;
  feeCents: number;
}

/**
 * This month's paid sales under the schedule and publiSH's share of them, both net of refunds (and of lost chargebacks),
 * from the stored orders and gift card purchases.
 */
export async function monthShare(db: D1Database, month = feeMonth()): Promise<MonthShare> {
  const row = await db
    .prepare(
      `SELECT SUM(n) AS sales, SUM(s) AS sales_cents, SUM(f) AS fee FROM (
         SELECT COUNT(*) AS n, COALESCE(SUM(fee_basis_cents - COALESCE(fee_refunded_basis_cents, 0)), 0) AS s,
                COALESCE(SUM(COALESCE(fee_cents, 0) - COALESCE(fee_refunded_cents, 0)), 0) AS f
           FROM orders WHERE fee_month = ? AND fee_basis_cents IS NOT NULL AND status NOT IN ('pending_payment', 'cancelled')
         UNION ALL
         SELECT COUNT(*), COALESCE(SUM(fee_basis_cents - COALESCE(fee_refunded_basis_cents, 0)), 0),
                COALESCE(SUM(COALESCE(fee_cents, 0) - COALESCE(fee_refunded_cents, 0)), 0)
           FROM gift_card_purchases WHERE fee_month = ? AND fee_basis_cents IS NOT NULL AND status IN ('paid', 'refunded'))`
    )
    .bind(month, month)
    .first<{ sales: number | null; sales_cents: number | null; fee: number | null }>();
  return { month, sales: row?.sales ?? 0, salesCents: row?.sales_cents ?? 0, feeCents: row?.fee ?? 0 };
}

export { dollarsText as feeDollars };
