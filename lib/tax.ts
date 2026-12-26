// Sales tax through Stripe Tax (migration 0047). Off until the maker turns it on in Admin → Settings.
//   1. Checkout asks Stripe for a tax calculation (shipped orders: the delivery address; pickup: the
//      shop's pickup address) and adds the tax to the PaymentIntent.
//   2. When the order is paid, the calculation becomes a tax transaction (what Stripe's tax reports use).
//   3. A refund reverses that transaction (in full, or the refunded amount).
// Shipping is sent separately so Stripe applies each state's rule for it (California: not taxed).
import { fetchStripeShop, getStripeEnv, stripeShopHeaders } from './stripe';
import { site } from './site';
import { stableSiteKey } from './sites';

const STRIPE_API = 'https://api.stripe.com/v1';
/** General tangible goods. */
export const PRODUCT_TAX_CODE = 'txcd_99999999';
/** Shipping (delivery by common carrier). */
export const SHIPPING_TAX_CODE = 'txcd_92010001';

export interface TaxAddress {
  line1: string;
  line2?: string | null;
  city: string;
  state: string;
  postal_code: string;
  country: string;
}

export interface TaxSettings {
  enabled: boolean;
  pickupAddress: TaxAddress;
}

export async function getTaxSettings(db: D1Database): Promise<TaxSettings> {
  const row = await db
    .prepare('SELECT tax_enabled, tax_pickup_line1, tax_pickup_city, tax_pickup_state, tax_pickup_postal FROM shop_settings WHERE id = 1')
    .first<Record<string, unknown>>()
    .catch(() => null);
  return {
    enabled: Boolean(row?.tax_enabled),
    pickupAddress: {
      line1: String(row?.tax_pickup_line1 ?? ''),
      city: String(row?.tax_pickup_city ?? ''),
      state: String(row?.tax_pickup_state ?? 'CA'),
      postal_code: String(row?.tax_pickup_postal ?? ''),
      country: 'US',
    },
  };
}

export async function saveTaxSettings(db: D1Database, s: TaxSettings): Promise<void> {
  await db
    .prepare(
      `UPDATE shop_settings SET tax_enabled = ?, tax_pickup_line1 = ?, tax_pickup_city = ?, tax_pickup_state = ?,
         tax_pickup_postal = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1`
    )
    .bind(s.enabled ? 1 : 0, s.pickupAddress.line1, s.pickupAddress.city, s.pickupAddress.state, s.pickupAddress.postal_code)
    .run();
}

export const pickupAddressComplete = (a: TaxAddress) => Boolean(a.line1 && a.city && a.state && /^\d{5}(-\d{4})?$/.test(a.postal_code));

type Params = Record<string, string | number>;

async function stripe(path: string, method: 'GET' | 'POST', params?: Params, idempotencyKey?: string, key?: string | null): Promise<Record<string, unknown>> {
  const secretKey = key || getStripeEnv().secretKey;
  if (!secretKey) throw new Error('STRIPE_SECRET_KEY not configured');
  const headers = await stripeShopHeaders(secretKey);
  let body: string | undefined;
  if (params) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    body = Object.entries(params).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join('&');
  }
  if (idempotencyKey || (method === 'POST' && (headers['Stripe-Account'] || headers['x-publish-stripe-transport']))) headers['Idempotency-Key'] = idempotencyKey ?? crypto.randomUUID();
  const res = await fetchStripeShop(`${STRIPE_API}${path}`, { method, headers, body });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const message = ((json.error as { message?: string } | undefined)?.message ?? `HTTP ${res.status}`).slice(0, 300);
    throw new Error(`Stripe Tax ${path}: ${message}`);
  }
  return json;
}

export interface TaxLine {
  /** Line total in cents (unit price × quantity). */
  amountCents: number;
  /** Shown in Stripe's tax reports, e.g. the piece id. */
  reference: string;
  /** Stripe Tax code; missing: PRODUCT_TAX_CODE (goods). */
  taxCode?: string;
}

export interface TaxQuote {
  taxCents: number;
  calculationId: string;
  /** The part of taxCents on the shipping (Stripe's shipping_cost.amount_tax); 0 where shipping isn't taxed. */
  shippingTaxCents?: number;
}

/** Ask Stripe Tax for the tax on these lines and this shipping, delivered to (or picked up at) `address`. */
export async function calculateTax(lines: TaxLine[], shippingCents: number, address: TaxAddress): Promise<TaxQuote> {
  const p: Params = {
    currency: 'usd',
    'customer_details[address_source]': 'shipping',
    'customer_details[address][line1]': address.line1,
    'customer_details[address][city]': address.city,
    'customer_details[address][state]': address.state,
    'customer_details[address][postal_code]': address.postal_code,
    'customer_details[address][country]': address.country || 'US',
    'shipping_cost[amount]': shippingCents,
    'shipping_cost[tax_code]': SHIPPING_TAX_CODE,
  };
  if (address.line2) p['customer_details[address][line2]'] = address.line2;
  // Stripe asks for positive amounts. A line a discount made free (buy X get 1's free piece) carries no tax: left out.
  // (If every line is 0, they go as before: that is a code's case, unchanged here.)
  const paid = lines.filter((l) => l.amountCents > 0);
  (paid.length ? paid : lines).forEach((l, i) => {
    p[`line_items[${i}][amount]`] = l.amountCents;
    // Stripe wants each reference unique within a calculation.
    p[`line_items[${i}][reference]`] = `${l.reference}-${i}`;
    p[`line_items[${i}][tax_code]`] = l.taxCode ?? PRODUCT_TAX_CODE;
    p[`line_items[${i}][tax_behavior]`] = 'exclusive';
  });
  const c = await stripe('/tax/calculations', 'POST', p);
  const ship = c.shipping_cost as { amount_tax?: unknown } | null | undefined;
  return { taxCents: Number(c.tax_amount_exclusive ?? 0), calculationId: String(c.id), shippingTaxCents: Math.max(0, Number(ship?.amount_tax ?? 0) || 0) };
}

/** Classes (looked up in Stripe's tax codes, 2026-12-08): "Training", and "Training Services - Live Virtual". */
export const CLASS_TAX_CODE = 'txcd_20060044';
export const ONLINE_CLASS_TAX_CODE = 'txcd_20060045';

/** Record a paid class booking's calculation as a tax transaction. Idempotent per booking. */
export async function recordBookingTax(calculationId: string, bookingId: number): Promise<string> {
  const t = await stripe('/tax/transactions/create_from_calculation', 'POST', { calculation: calculationId, reference: `booking-${bookingId}`, 'metadata[booking_id]': String(bookingId) }, `tax-tx-booking-${bookingId}`);
  return String(t.id);
}

/** Reverse a booking's tax transaction in full (it is refunded in full). Idempotent per booking. */
export async function reverseBookingTax(transactionId: string, bookingId: number): Promise<string> {
  const r = await stripe('/tax/transactions/create_reversal', 'POST', { original_transaction: transactionId, reference: `booking-${bookingId}-refund`, mode: 'full' }, `tax-rev-booking-${bookingId}`);
  return String(r.id);
}

/**
 * Record a paid class pass's calculation as a tax transaction (lib/class-passes.ts). Idempotent per site and pass: sites
 * can share a Stripe account (the sandbox), so the site is in the key and the reference: its stable key (lib/sites.ts
 * stableKey), so a renamed site's retries still match what Stripe already has.
 */
export async function recordPassTax(calculationId: string, passId: number, secretKey?: string | null): Promise<string> {
  const t = await stripe(
    '/tax/transactions/create_from_calculation',
    'POST',
    { calculation: calculationId, reference: `${stableSiteKey(site().key)}-class-pass-${passId}`, 'metadata[class_pass_id]': String(passId) },
    `tax-tx-${stableSiteKey(site().key)}-class-pass-${passId}`,
    secretKey
  );
  return String(t.id);
}

/**
 * Reverse `refundCents` (tax included; Stripe spreads it) of a class pass's tax, bringing its reversals up to `upToCents`
 * refunded in all. Partial, so a pass refunded in parts adds up. Idempotent per pass and refunded total: whichever path
 * records a refund (the refund itself, the webhook, the daily job) asks the same, once.
 */
export async function reversePassTax(transactionId: string, passId: number, refundCents: number, upToCents: number, secretKey?: string | null): Promise<string> {
  const r = await stripe(
    '/tax/transactions/create_reversal',
    'POST',
    { original_transaction: transactionId, reference: `${stableSiteKey(site().key)}-class-pass-${passId}-refund-to-${upToCents}`, mode: 'partial', flat_amount: -Math.abs(Math.round(refundCents)) },
    `tax-rev-${stableSiteKey(site().key)}-class-pass-${passId}-to-${upToCents}`,
    secretKey
  );
  return String(r.id);
}

/**
 * Record a paid order's calculation as a tax transaction. Idempotent per order. The `3d4u-order-` prefix stays after the
 * site's rename to 4u3d: Stripe already holds these references for past orders and their refunds.
 */
export async function recordTaxTransaction(calculationId: string, orderId: number, secretKey?: string | null): Promise<string> {
  const t = await stripe(
    '/tax/transactions/create_from_calculation',
    'POST',
    { calculation: calculationId, reference: `3d4u-order-${orderId}`, 'metadata[order_id]': String(orderId) },
    `tax-tx-${orderId}`,
    secretKey
  );
  return String(t.id);
}

/** Reverse an order's tax transaction for a refund: in full, or `refundCents` (tax included). */
export async function reverseTaxTransaction(
  transactionId: string,
  orderId: number,
  refund: { full: true } | { full: false; refundCents: number },
  refundKey: string,
  secretKey?: string | null
): Promise<string> {
  const p: Params = { original_transaction: transactionId, reference: `3d4u-order-${orderId}-refund-${refundKey}` };
  if (refund.full) p.mode = 'full';
  else {
    p.mode = 'partial';
    p.flat_amount = -Math.abs(Math.round(refund.refundCents));
  }
  const r = await stripe('/tax/transactions/create_reversal', 'POST', p, `tax-rev-${orderId}-${refundKey}`, secretKey);
  return String(r.id);
}

/**
 * Before the maker can turn tax on: Stripe Tax must be active (head office set) and registered
 * somewhere, or every calculation comes back as $0. Returns the problems; empty means ready.
 */
export async function stripeTaxProblems(): Promise<string[]> {
  try {
    const settings = await stripe('/tax/settings', 'GET');
    const regs = await stripe('/tax/registrations?status=active&limit=10', 'GET');
    const problems: string[] = [];
    if (settings.status !== 'active') problems.push('Stripe Tax is not set up yet: add the business address in Stripe → Tax → Settings.');
    if (!((regs.data as unknown[] | undefined) ?? []).length) problems.push('No tax registration in Stripe yet: add California (your seller’s permit) in Stripe → Tax → Registrations.');
    return problems;
  } catch (err) {
    return [`Could not reach Stripe Tax (${err instanceof Error ? err.message : 'error'}).`];
  }
}

/**
 * After a refund: reverse that much of the order's tax transaction (the amount refunded, tax included;
 * Stripe spreads it across the lines). Always partial, so several partial refunds add up to the whole.
 * Best effort: a failure is logged and never undoes the refund. No transaction (tax was off) = nothing.
 */
export async function reverseTaxForRefund(
  db: D1Database,
  orderId: number,
  refundedNowCents: number,
  refundedTotalCents: number,
  secretKey?: string | null,
  /** Its own key (the first-order refund's 'first-order'); otherwise the refunded total, as the admin refund keys it. */
  refundKey?: string
): Promise<void> {
  if (refundedNowCents <= 0) return;
  try {
    const row = await db.prepare('SELECT tax_transaction_id FROM orders WHERE id = ?').bind(orderId).first<{ tax_transaction_id: string | null }>();
    if (!row?.tax_transaction_id) return;
    await reverseTaxTransaction(row.tax_transaction_id, orderId, { full: false, refundCents: refundedNowCents }, refundKey ?? String(refundedTotalCents), secretKey);
  } catch (err) {
    console.error('[tax] reversal failed', { orderId, err: err instanceof Error ? err.message : err });
  }
}
