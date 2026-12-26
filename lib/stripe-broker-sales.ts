import { feeMonth, saleFee, refundedGoods, shareDue } from './shop-fee';
import { isSiteKey, SITES, type SiteConfig } from './sites';
import type { BrokerSite } from './stripe-broker-registry';
import { cents } from './stripe-broker-policy';

interface Sale {
  id: string;
  charge: number;
  basis: number;
  prior: number;
  fee: number | null;
  refunded_basis: number;
  lost: number;
}

/** Amount, eligible goods subtotal, and feature request are shop inputs. Prior sales and the rate are platform data. */
export function prepareBrokerSale(merchant: BrokerSite, form: URLSearchParams) {
  const site = merchant.site_key;
  const configured = isSiteKey(site) ? SITES[site] as SiteConfig : null;
  const amount = cents(form.get('amount'));
  const kind = form.get('publish_kind');
  const inScope = form.get('metadata[orderId]') || form.get('metadata[giftPurchaseId]') ||
    form.get('metadata[bookingId]') || form.get('metadata[classPassId]');
  if (!amount || !inScope || form.get('currency') !== 'usd') return null;
  const exactlyOne = ['orderId', 'giftPurchaseId', 'bookingId', 'classPassId'].filter((key) => form.has(`metadata[${key}]`));
  if (exactlyOne.length !== 1 || !/^\d+$/.test(inScope)) return null;
  const [what] = exactlyOne;
  if (kind === 'quote' && (what !== 'orderId' || !merchant.allow_quotes)) return null;
  // Bookings and class passes are not checked against the site's config: an owner switches classes on in their own
  // database (lib/site-features.ts), which this platform can't see. The request is signed by the shop's own Worker.
  if (kind !== 'quote' && kind !== null) return null;
  const basis = what === 'giftPurchaseId' ? amount : what === 'orderId' && kind !== 'quote' ? cents(form.get('publish_basis'), 0) : 0;
  if (basis === null || basis > amount) return null;
  if (site !== 'example' && what === 'orderId' && kind !== 'quote' &&
    amount - basis > merchant.order_exclusion_cents + Math.ceil(amount * merchant.order_exclusion_bps / 10_000)) return null;
  const eligible = site === 'example' ? 0 : basis;
  return async (db: D1Database, id: string) => {
    const now = Date.now();
    const month = feeMonth(new Date(now), configured?.timeZone ?? 'America/Los_Angeles');
    // The INSERT and sum share a D1 statement so concurrent reservations each have a distinct position in the bands.
    await db.prepare(`INSERT INTO stripe_broker_sales (id, site_key, month, charge, basis, prior, expires_at, expires_checkout)
      SELECT ?, ?, ?, ?, ?, COALESCE(SUM(basis - refunded_basis), 0), ?, ?
      FROM stripe_broker_sales WHERE site_key = ? AND month = ? AND cancelled = 0
        AND (payment_intent IS NOT NULL OR expires_at > ?)
      ON CONFLICT(id) DO NOTHING`).bind(id, site, month, amount, eligible, now + 35 * 60_000, what === 'giftPurchaseId' || (what === 'orderId' && kind !== 'quote') ? 1 : 0, site, month, now).run();
    const row = await db.prepare('SELECT * FROM stripe_broker_sales WHERE id = ?').bind(id).first<Sale>();
    if (!row) throw new Error('Failed to reserve Stripe sale');
    const fee = saleFee(row.prior, row.basis, row.charge);
    await db.prepare('UPDATE stripe_broker_sales SET fee = ? WHERE id = ?').bind(fee, id).run();
    form.delete('publish_kind');
    form.delete('publish_basis');
    if (fee > 0) form.set('application_fee_amount', String(fee));
    form.set('metadata[publish_connect_seller]', merchant.provision_key!);
    form.set('automatic_payment_methods[enabled]', 'true');
    return fee;
  };
}

export async function recordBrokerSaleEvent(db: D1Database, site: string, type: string, object?: Record<string, unknown>) {
  if (!object) return;
  const intent = type.startsWith('payment_intent.') ? object.id : object.payment_intent;
  if (typeof intent !== 'string') return;
  if (type === 'payment_intent.canceled') {
    await db.prepare('UPDATE stripe_broker_sales SET cancelled = 1 WHERE site_key = ? AND payment_intent = ?')
      .bind(site, intent).run();
  } else if (type === 'payment_intent.succeeded') {
    await db.prepare('UPDATE stripe_broker_sales SET paid = 1 WHERE site_key = ? AND payment_intent = ?').bind(site, intent).run();
  } else if (type === 'charge.dispute.closed' && object.status === 'lost') {
    await db.prepare('UPDATE stripe_broker_sales SET lost = 1, refunded_basis = basis WHERE site_key = ? AND payment_intent = ?')
      .bind(site, intent).run();
  } else if (type === 'charge.refunded') {
    const row = await db.prepare('SELECT * FROM stripe_broker_sales WHERE site_key = ? AND payment_intent = ?')
      .bind(site, intent).first<Sale>();
    if (row) {
      const goods = refundedGoods(row.basis, row.charge, Number(object.amount_refunded ?? 0));
      await db.prepare('UPDATE stripe_broker_sales SET refunded_basis = MAX(refunded_basis, ?) WHERE id = ?').bind(goods, row.id).run();
    }
  }
}

/** Compute the upper bound for an application-fee refund using the original sale and Stripe's own charge. */
export async function brokerFeeRefundDue(db: D1Database, site: string, intent: string, chargeRefunded: number) {
  const row = await db.prepare('SELECT * FROM stripe_broker_sales WHERE site_key = ? AND payment_intent = ?').bind(site, intent).first<Sale>();
  if (!row?.fee || !row.basis) return 0;
  const goods = refundedGoods(row.basis, row.charge, chargeRefunded);
  return shareDue(row.fee, row.basis, goods, row.lost === 1);
}
