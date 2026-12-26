import { MARKET_SHOP, STRIPE_CHECKOUT_ORIGIN } from './market-shop-pilot';
import { marketShopStripeKey, stripeShopAccountValid } from './market-shop-connect';
import { marketSaleFee, orderIdValid, recordShopRefund, shopDisputeUpdate, shopOrder, shopOrderAccounts, shopOrderLines,
  type MarketShop, type MarketShopOrder, type ShopDisputeStatus, type ShopRefundStatus } from './market-shop';

const API = 'https://api.stripe.com/v1';
const SESSIONS = '/checkout/sessions';
const EXPIRES_IN = 35 * 60;
const SESSION_ID = /^cs_test_[A-Za-z0-9]+$/;
const PAYMENT_ID = /^pi_[A-Za-z0-9]+$/;
const REFUND_ID = /^re_[A-Za-z0-9]+$/;
const DISPUTE_ID = /^du_[A-Za-z0-9]+$/;

export function shopCheckoutConfig(shop: Pick<MarketShop, 'slug' | 'stripe_account' | 'stripe_card_status'>, env = process.env) {
  const key = marketShopStripeKey(env);
  if (!key) return null;
  if (shop.stripe_account) {
    return shop.stripe_card_status === 'active' && stripeShopAccountValid(shop.stripe_account)
      ? { key, account: shop.stripe_account } : null;
  }
  if (shop.slug !== env.PUBLISH_MARKET_SHOP_TEST_SLUG) return null;
  const account = env.PUBLISH_MARKET_SHOP_STRIPE_ACCOUNT ?? '';
  if (account ? !stripeShopAccountValid(account) : env.PUBLISH_MARKET_SHOP_STANDALONE_TEST !== '1') return null;
  return { key, account };
}

type Config = NonNullable<ReturnType<typeof shopCheckoutConfig>>;

export function shopOrderStripeConfig(order: Pick<MarketShopOrder, 'stripe_account'>, env = process.env): Config | null {
  const key = marketShopStripeKey(env);
  const account = order.stripe_account;
  if (!key || (account ? !stripeShopAccountValid(account) : env.PUBLISH_MARKET_SHOP_STANDALONE_TEST !== '1')) return null;
  return { key, account };
}
type Checkout = {
  id: string; url?: string; livemode: boolean; status: string; payment_status: string;
  client_reference_id: string; amount_total: number; currency: string;
  payment_intent?: string | null;
};

function checkoutUrl(session: Checkout) {
  if (!session.url || !URL.canParse(session.url)) return null;
  const url = new URL(session.url);
  return url.protocol === 'https:' && url.origin === STRIPE_CHECKOUT_ORIGIN && !url.username && !url.password ? url.href : null;
}

type Refund = {
  id: string; amount: number; currency: string; payment_intent: string;
  status: string | null; metadata?: Record<string, string>;
};

type DisputePayment = { id: string; livemode: boolean; metadata?: Record<string, string> };
type Dispute = { id: string; livemode: boolean; status: string; payment_intent: string | DisputePayment | null };

export const shopReceipt = (order: MarketShopOrder) =>
  `${MARKET_SHOP}/${encodeURIComponent(order.shop_slug)}/receipt?order=${encodeURIComponent(order.id)}`;

class ShopStripeError extends Error {
  constructor(readonly status: number) { super(`Stripe returned ${status}`); }
}

async function stripeShopRequest<T>(config: Config, path: string, body?: URLSearchParams, idempotencyKey?: string): Promise<T> {
  const response = await fetch(API + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      Authorization: `Bearer ${config.key}`,
      'Stripe-Version': '2025-02-24.acacia',
      ...(config.account ? { 'Stripe-Account': config.account } : {}),
      ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    },
    body,
    redirect: 'manual',
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new ShopStripeError(response.status);
  return await response.json() as T;
}

async function stripeCheckout(config: Config, order: MarketShopOrder, path = '', body?: URLSearchParams, operation?: string): Promise<Checkout> {
  if (config.account !== order.stripe_account) throw new Error('Test order account mismatch');
  const session = await stripeShopRequest<Checkout>(config, SESSIONS + path, body, body ? `makers-shop:${order.id}:${operation}` : undefined);
  if (session.livemode !== false || !SESSION_ID.test(session.id) || session.client_reference_id !== order.id ||
    session.amount_total !== order.amount_cents || session.currency !== 'usd' || (order.stripe_session && session.id !== order.stripe_session)) {
    throw new Error('Unexpected Stripe test session');
  }
  return session;
}

export async function beginShopCheckout(db: D1Database, order: MarketShopOrder, config: Config, origin: string) {
  const fee = marketSaleFee(order.prior_cents, order.amount_cents);
  const receipt = new URL(shopReceipt(order), origin);
  if (receipt.protocol !== 'https:') throw new Error('Stripe Checkout needs an HTTPS staging site');
  const lines = await shopOrderLines(db, order);
  if (!lines.length || lines.reduce((total, line) => total + line.unit_cents * line.quantity, 0) !== order.amount_cents) {
    throw new Error('Order lines do not match the checkout total');
  }
  const body = new URLSearchParams({
    mode: 'payment',
    'payment_method_types[0]': 'card',
    client_reference_id: order.id,
    'payment_intent_data[metadata][market_shop_order]': order.id,
    ...(config.account && fee ? { 'payment_intent_data[application_fee_amount]': String(fee) } : {}),
    success_url: receipt.href,
    cancel_url: receipt.href,
    expires_at: String(order.created_at + EXPIRES_IN),
  });
  lines.forEach((line, index) => {
    const field = `line_items[${index}]`;
    body.set(`${field}[price_data][currency]`, 'usd');
    body.set(`${field}[price_data][unit_amount]`, String(line.unit_cents));
    body.set(`${field}[price_data][product_data][name]`, line.item_name);
    body.set(`${field}[quantity]`, String(line.quantity));
  });
  try {
    const session = await stripeCheckout(config, order, '', body, 'create');
    const url = checkoutUrl(session);
    if (!url) throw new Error('Unexpected Checkout URL');
    await db.prepare("UPDATE market_shop_orders SET stripe_session = ?, fee_cents = ? WHERE id = ? AND state = 'open'")
      .bind(session.id, fee, order.id).run();
    return url;
  } catch (error) {
    // A refused request cannot have started a session. An ambiguous response keeps the reservation until expiry.
    if (error instanceof ShopStripeError && (error.status === 400 || error.status === 401 || error.status === 403)) {
      await db.prepare("UPDATE market_shop_orders SET state = 'expired' WHERE id = ? AND stripe_session IS NULL AND state = 'open'").bind(order.id).run();
    }
    throw error;
  }
}

export async function syncShopCheckout(db: D1Database, order: MarketShopOrder, config: Config | null, cancel = false) {
  return (await syncShopCheckoutStatus(db, order, config, cancel)).state;
}

export async function syncShopCheckoutStatus(
  db: D1Database, order: MarketShopOrder, config: Config | null, cancel = false,
): Promise<{ state: MarketShopOrder['state']; url: string | null }> {
  if (order.state !== 'open') return { state: order.state, url: null };
  let state: MarketShopOrder['state'] = 'open';
  let url = null;
  if (order.stripe_session) {
    if (!config || !SESSION_ID.test(order.stripe_session)) return { state, url };
    const path = '/' + order.stripe_session;
    let session = await stripeCheckout(config, order, path);
    if (cancel && session.status === 'open') {
      session = await stripeCheckout(config, order, path + '/expire', new URLSearchParams(), 'cancel')
        .catch(() => stripeCheckout(config, order, path));
    }
    if (session.status === 'complete' && session.payment_status === 'paid') state = 'paid';
    if (session.status === 'expired') state = 'expired';
    if (session.status === 'open') url = checkoutUrl(session);
  } else if (Math.floor(Date.now() / 1000) > order.created_at + EXPIRES_IN) {
    state = 'expired';
  }
  if (state !== 'open') {
    const saved = await db.prepare(
      "UPDATE market_shop_orders SET state = ? WHERE id = ? AND state = 'open' AND stripe_session IS ? RETURNING state"
    ).bind(state, order.id, order.stripe_session).first<{ state: MarketShopOrder['state'] }>();
    state = saved?.state ?? (await shopOrder(db, order.id))?.state ?? state;
  }
  return { state, url };
}

async function listShopDisputes(config: Config, query: URLSearchParams) {
  const disputes: Dispute[] = [];
  query.set('limit', '100');
  for (;;) {
    const page = await stripeShopRequest<{ data: Dispute[]; has_more: boolean }>(config, '/disputes?' + query);
    for (const dispute of page.data) {
      if (dispute.livemode !== false || !DISPUTE_ID.test(dispute.id)) throw new Error('Unexpected Stripe test dispute');
      disputes.push(dispute);
    }
    if (!page.has_more) return disputes;
    const cursor = page.data.at(-1)?.id;
    if (!cursor || query.get('starting_after') === cursor) throw new Error('Invalid Stripe dispute page');
    query.set('starting_after', cursor);
  }
}

function disputeHold(disputes: Dispute[]): ShopDisputeStatus | null {
  if (disputes.some(d => !['won', 'warning_closed', 'lost', 'prevented', 'charge_refunded'].includes(d.status))) return 'open';
  if (disputes.some(d => d.status === 'lost')) return 'lost';
  if (disputes.some(d => d.status === 'prevented' || d.status === 'charge_refunded')) return 'closed';
  return null;
}

// Account-wide reconciliation flags existing orders without requiring a connected-account webhook.
// An order action still checks its Checkout Session and PaymentIntent directly.
export async function syncShopDisputes(db: D1Database, slug: string) {
  const accounts = await shopOrderAccounts(db, slug);
  const results = await Promise.allSettled(accounts.map(async ({ stripe_account }) => {
    const config = shopOrderStripeConfig({ stripe_account });
    if (!config) return;
    const checkedAt = Date.now();
    const disputes = await listShopDisputes(config, new URLSearchParams({ 'expand[]': 'data.payment_intent' }));
    const byOrder = new Map<string, Dispute[]>();
    for (const dispute of disputes) {
      const intent = dispute.payment_intent;
      const payment = typeof intent === 'string' && PAYMENT_ID.test(intent)
        ? await stripeShopRequest<DisputePayment>(config, '/payment_intents/' + intent)
        : intent;
      if (!payment || typeof payment === 'string' || payment.livemode !== false) continue;
      const id = payment.metadata?.market_shop_order;
      if (!orderIdValid(id)) continue;
      const matches = byOrder.get(id) ?? [];
      matches.push(dispute);
      byOrder.set(id, matches);
    }
    const updates = Array.from(byOrder, ([id, matches]) =>
      shopDisputeUpdate(db, { id, shop_slug: slug, stripe_account }, disputeHold(matches), checkedAt));
    for (let start = 0; start < updates.length; start += 50) {
      await db.batch(updates.slice(start, start + 50));
    }
  }));
  const failure = results.find(result => result.status === 'rejected');
  if (failure) throw failure.reason;
}

async function paidShopPayment(order: MarketShopOrder, config: Config) {
  if (!SESSION_ID.test(order.stripe_session ?? '')) throw new Error('Invalid Stripe test session');
  const session = await stripeCheckout(config, order, '/' + order.stripe_session);
  const payment = session.payment_intent ?? '';
  if (session.status !== 'complete' || session.payment_status !== 'paid' || !PAYMENT_ID.test(payment)) {
    throw new Error('A paid test checkout is required');
  }
  return payment;
}

async function checkShopPaymentDispute(db: D1Database, order: MarketShopOrder, config: Config, payment: string, checkedAt: number) {
  const disputes = await listShopDisputes(config, new URLSearchParams({ payment_intent: payment }));
  if (disputes.some(dispute => dispute.payment_intent !== payment)) throw new Error('Unexpected Stripe dispute payment');
  const update = await shopDisputeUpdate(db, order, disputeHold(disputes), checkedAt)
    .first<{ dispute_status: ShopDisputeStatus | null }>();
  return update ? update.dispute_status : (await shopOrder(db, order.id))?.dispute_status ?? null;
}

export async function syncShopOrderDispute(db: D1Database, order: MarketShopOrder, config: Config | null) {
  if (order.state !== 'paid') return order.dispute_status;
  if (!config) throw new Error('Stripe test account is unavailable');
  const checkedAt = Date.now();
  const payment = await paidShopPayment(order, config);
  return checkShopPaymentDispute(db, order, config, payment, checkedAt);
}

export function canRefundShopOrder(order: MarketShopOrder, config: Config | null) {
  return config !== null && config.account === order.stripe_account && order.state === 'paid' && order.dispute_status === null &&
    SESSION_ID.test(order.stripe_session ?? '') && (order.refund_status === null || order.refund_status === 'failed');
}

function refundStatus(order: MarketShopOrder, refund: Refund): ShopRefundStatus {
  if (!REFUND_ID.test(refund.id) || refund.amount !== order.amount_cents || refund.currency !== 'usd' ||
    refund.metadata?.market_shop_order !== order.id) {
    throw new Error('Unexpected Stripe test refund');
  }
  switch (refund.status) {
    case 'succeeded': return 'succeeded';
    case 'pending':
    case 'requires_action': return 'pending';
    case 'failed':
    case 'canceled': return 'failed';
    default: throw new Error('Unexpected Stripe refund status');
  }
}

export async function syncShopRefund(db: D1Database, order: MarketShopOrder, config: Config | null) {
  if (order.refund_status !== 'pending' || !config || !REFUND_ID.test(order.stripe_refund_id ?? '')) return order.refund_status;
  if (config.account !== order.stripe_account) throw new Error('Test order account mismatch');
  const refund = await stripeShopRequest<Refund>(config, '/refunds/' + order.stripe_refund_id);
  if (refund.id !== order.stripe_refund_id) throw new Error('Unexpected Stripe refund ID');
  const status = refundStatus(order, refund);
  return status === 'pending' ? status : recordShopRefund(db, order, refund.id, status);
}

export async function refundShopOrder(db: D1Database, order: MarketShopOrder, config: Config) {
  if (!canRefundShopOrder(order, config)) return order.refund_status;
  const checkedAt = Date.now();
  const payment = await paidShopPayment(order, config);
  if (await checkShopPaymentDispute(db, order, config, payment, checkedAt)) return order.refund_status;
  const body = new URLSearchParams({
    payment_intent: payment,
    amount: String(order.amount_cents),
    'metadata[market_shop_order]': order.id,
    ...(config.account && order.fee_cents ? { refund_application_fee: 'true' } : {}),
  });
  const attempt = `makers-shop:${order.id}:refund:${order.stripe_refund_id ?? 'first'}`;
  const refund = await stripeShopRequest<Refund>(config, '/refunds', body, attempt).catch(async error => {
    // Recover an accepted request after a lost response or a failed write, even after the idempotency key expires.
    const list = await stripeShopRequest<{ data: Refund[] }>(config, '/refunds?payment_intent=' + payment)
      .catch(() => null);
    const existing = list?.data.find(candidate => candidate.metadata?.market_shop_order === order.id &&
      candidate.id !== order.stripe_refund_id && candidate.status !== 'failed' && candidate.status !== 'canceled');
    if (!existing) throw error;
    return existing;
  });
  if (refund.payment_intent !== payment) throw new Error('Unexpected Stripe refund payment');
  return recordShopRefund(db, order, refund.id, refundStatus(order, refund));
}
