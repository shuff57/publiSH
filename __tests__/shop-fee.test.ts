// publiSH's banded share of a shop's sales (lib/shop-fee.ts, lib/shop-fee-return.ts): the fee at checkout and on gift card
// sales, kept on the sale, given back exactly by refunds and lost chargebacks, and stale checkouts ended at 35 minutes.
// Real migrations on in-memory SQLite. Stripe is NOT mocked at the function level: a fetch stub plays Stripe and records
// every request (its URL, headers and form body), so the tests read what would really be sent. Everything here is made up.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let sqlite: DatabaseSync;
const authState = vi.hoisted(() => ({ session: null as null | { user: { role: string; customerId?: number; email?: string } } }));
vi.mock('@/lib/db', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => authState.session }));
vi.mock('@/lib/email/send', () => ({ sendOrderConfirmation: vi.fn(), sendAdminOrderAlert: vi.fn(), sendStatusUpdate: vi.fn() }));
vi.mock('@/lib/email/transport', async (orig) => ({ ...(await orig<typeof import('@/lib/email/transport')>()), sendEmail: async () => ({ success: true, error: null }) }));
vi.mock('@/lib/gift-card-flag', () => ({ GIFT_CARDS_SELLABLE: true }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {} }),
  notFound: () => { throw new Error('NEXT_NOT_FOUND'); },
}));
// The connected account's onboarding state is read through the Stripe SDK (v2 accounts): answered here as onboarded.
vi.mock('@/lib/stripe-connect', async (orig) => ({
  ...(await orig<typeof import('@/lib/stripe-connect')>()),
  refreshConnectStatus: async () => ({ cardStatus: 'active', requirementsDue: false }),
}));

// ── Stripe, played by a fetch stub ───────────────────────────────────────────────────────────────────────────────────────
type Sent = { method: string; path: string; query: string; body: Record<string, string>; account: string | null; key: string | null; auth: string | null };
type Pi = { id: string; amount: number; fee: number; status: string; metadata: Record<string, string> };
const S = {
  sent: [] as Sent[],
  pis: new Map<string, Pi>(),
  refunds: [] as { id: string; pi: string; amount: number; metadata: Record<string, string>; key: string | null }[],
  fees: new Map<string, { amount: number; refunded: number; byKey: Map<string, { id: string; amount: number }>; list: { id: string; amount: number; metadata: Record<string, string> }[] }>(),
  /** The next application-fee refund is made, but its answer is lost (a timeout). */
  loseNextFeeAnswer: false,
  n: 0,
};
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
const err = (status: number, code: string) => new Response(JSON.stringify({ error: { code, type: code } }), { status });

async function stripeFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
  if (url.hostname !== 'api.stripe.com') throw new Error(`unexpected fetch ${url.href}`);
  const method = (init.method ?? 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  const body = Object.fromEntries(new URLSearchParams(typeof init.body === 'string' ? init.body : ''));
  const p = url.pathname.replace(/^\/v1/, '');
  S.sent.push({ method, path: p, query: url.search, body, account: headers.get('Stripe-Account'), key: headers.get('Idempotency-Key'), auth: headers.get('Authorization') });
  let m: RegExpMatchArray | null;
  if (method === 'POST' && p === '/payment_intents') {
    const id = `pi_t${++S.n}`;
    const metadata = Object.fromEntries(Object.entries(body).filter(([k]) => k.startsWith('metadata[')).map(([k, v]) => [k.slice(9, -1), v]));
    const pi = { id, amount: Number(body.amount), fee: Number(body.application_fee_amount ?? 0), status: 'requires_payment_method', metadata };
    S.pis.set(id, pi);
    return ok({ ...pi, client_secret: `${id}_secret_x`, currency: 'usd' });
  }
  if ((m = p.match(/^\/payment_intents\/([^/]+)\/cancel$/)) && method === 'POST') {
    const pi = S.pis.get(m[1]);
    if (!pi || ['succeeded', 'processing', 'canceled'].includes(pi.status)) return err(400, 'payment_intent_unexpected_state');
    pi.status = 'canceled';
    return ok(pi);
  }
  if ((m = p.match(/^\/payment_intents\/([^/]+)$/)) && method === 'GET') {
    const pi = S.pis.get(m[1]);
    if (!pi) return err(404, 'resource_missing');
    const charge = pi.status === 'succeeded' ? { id: `ch_${pi.id}`, application_fee: pi.fee > 0 ? `fee_${pi.id}` : null } : null;
    return ok({ ...pi, latest_charge: url.searchParams.get('expand[]') === 'latest_charge' ? charge : charge?.id ?? null });
  }
  if (p === '/refunds' && method === 'POST') {
    const key = headers.get('Idempotency-Key');
    const same = S.refunds.find((r) => r.key === key);
    if (same) return ok({ ...same, status: 'succeeded' });
    const metadata = Object.fromEntries(Object.entries(body).filter(([k]) => k.startsWith('metadata[')).map(([k, v]) => [k.slice(9, -1), v]));
    const r = { id: `re_t${++S.n}`, pi: body.payment_intent, amount: Number(body.amount), metadata, key };
    S.refunds.push(r);
    return ok({ ...r, status: 'succeeded' });
  }
  if (p === '/refunds' && method === 'GET') {
    const pi = url.searchParams.get('payment_intent');
    return ok({ data: S.refunds.filter((r) => r.pi === pi).map((r) => ({ ...r, status: 'succeeded' })) });
  }
  if ((m = p.match(/^\/application_fees\/(fee_(pi_t\d+))(\/refunds)?$/))) {
    const pi = S.pis.get(m[2]);
    if (!pi || pi.fee <= 0 || pi.status !== 'succeeded') return err(404, 'resource_missing');
    const fee = S.fees.get(m[1]) ?? { amount: pi.fee, refunded: 0, byKey: new Map(), list: [] as { id: string; amount: number; metadata: Record<string, string> }[] };
    S.fees.set(m[1], fee);
    if (!m[3] && method === 'GET') return ok({ id: m[1], amount: fee.amount, amount_refunded: fee.refunded });
    if (m[3] && method === 'GET') return ok({ data: [...fee.list].reverse() });
    if (m[3] && method === 'POST') {
      const amount = Number(body.amount);
      const key = headers.get('Idempotency-Key') ?? '';
      const seen = fee.byKey.get(key);
      if (seen) return seen.amount === amount ? ok({ id: seen.id, amount }) : err(400, 'idempotency_error');
      if (!(amount > 0) || fee.refunded + amount > fee.amount) return err(400, 'parameter_invalid_integer');
      fee.refunded += amount;
      const made = { id: `fr_t${++S.n}`, amount };
      fee.byKey.set(key, made);
      fee.list.push({ ...made, metadata: Object.fromEntries(Object.entries(body).filter(([k]) => k.startsWith('metadata[')).map(([k, v]) => [k.slice(9, -1), v])) });
      if (S.loseNextFeeAnswer) {
        S.loseNextFeeAnswer = false;
        throw new Error('The operation was aborted due to timeout');
      }
      return ok(made);
    }
  }
  if (p === '/tax/calculations' && method === 'POST') {
    const lines = Object.entries(body).filter(([k]) => /^line_items\[\d+\]\[amount\]$/.test(k)).reduce((s, [, v]) => s + Number(v), 0);
    const shipping = Number(body['shipping_cost[amount]'] ?? 0);
    return ok({ id: `taxcalc_${++S.n}`, tax_amount_exclusive: Math.round(lines * 0.1) + Math.round(shipping * 0.1), shipping_cost: { amount_tax: Math.round(shipping * 0.1) } });
  }
  if (p.startsWith('/tax/transactions')) return ok({ id: `tax_tx_${++S.n}` });
  return err(404, 'unknown_route');
}

// Drop shops' restock alerts (lib/stock-notifications.ts, tested in restock-alerts.test.tsx): only when they are asked for.
const restockAlerts = vi.fn(async () => 0);
vi.mock('@/lib/stock-notifications', () => ({ sendRestockAlerts: () => restockAlerts() }));

const { POST: checkoutPOST } = await import('@/app/api/checkout/session/route');
const buyRoute = await import('@/app/api/gift-cards/buy/route');
const loadRoute = await import('@/app/api/gift-cards/load/route');
const { default: AdminOrderPage } = await import('@/app/(admin)/admin/orders/[id]/page');
const { refundOrder } = await import('@/lib/admin-orders');
const { saveMenu, savePiece } = await import('@/lib/catalog');
const { monthlyMarketFee } = await import('@/lib/market-shop');
const { SALES_BANDS, salesFeeCents, overlappingCheckoutExample, SHOP_SHARE_HOLDS, SHOP_SHARE_REFUNDS, SHOP_SHARE_SALES } = await import('@/lib/sales-share');
const { feeBandsText, feeMonth, monthShare, orderBasis, refundedGoods, saleFee, shareDue } = await import('@/lib/shop-fee');
const { shopMonth } = await import('@/lib/market-shop');
const { endStaleCheckouts, settleShares, saleShareMonth } = await import('@/lib/shop-fee-return');
const { goodsRefundedSql } = await import('@/lib/shop-fee');
const { connectConfig } = await import('@/lib/stripe-connect');
const sellerStore = await import('@/lib/stripe-connect-store');
const { handleShopStripeEvent } = await import('@/lib/stripe-shop-events');
const { enqueueConnectEvent, processConnectEvent } = await import('@/lib/stripe-connect-events');
const { createPaymentIntent } = await import('@/lib/stripe');
const { setSiteKey } = await import('@/lib/site');
const gc = await import('@/lib/gift-cards');
const store = await import('@/lib/auto-discounts');

const rows = <T = Record<string, unknown>>(sql: string, ...a: unknown[]) => sqlite.prepare(sql).all(...a) as T[];
const db = () => d1(sqlite);
let menuId: number;
let pieceByPrice: Map<number, number>;

async function pieceFor(dollars: number) {
  let id = pieceByPrice.get(dollars);
  if (!id) {
    id = await savePiece(db(), {
      menuId, course: '', short: '', story: '', material: '', care: '', images: [], finishes: [], sizes: [], personalization: null,
      visible: true, name: `Piece ${dollars}`, price: dollars, stock: { kind: 'made-to-order', leadDays: 7 },
    });
    pieceByPrice.set(dollars, id);
  }
  return id;
}

let ip = 0;
const checkout = (body: object) =>
  checkoutPOST(new Request('http://localhost/api/checkout/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', origin: 'http://localhost', 'cf-connecting-ip': `198.51.100.${ip++ % 250}` },
    body: JSON.stringify(body),
  }));
/** Starts a gift card purchase or top-up through its route, as the gift card page sends it. */
const buyGift = (body: object, action: 'buy' | 'load' = 'buy') => {
  const text = JSON.stringify(body);
  const route = action === 'buy' ? buyRoute : loadRoute;
  return route.POST(new Request(`http://localhost/api/gift-cards/${action}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'content-length': String(new TextEncoder().encode(text).length), origin: 'http://localhost', 'cf-connecting-ip': `203.0.113.${ip++ % 250}` },
    body: text,
  }));
};
/** One pickup checkout of a single made-to-order piece at `dollars` (no shipping), as the browser would send it. */
async function sale(dollars: number, extra: Record<string, unknown> = {}, email = `buyer${ip}@example.test`) {
  const productId = await pieceFor(dollars);
  const res = await checkout({ items: [{ productId, qty: 1 }], fulfillment: 'pickup', customer: { name: 'Avery', email }, ...extra });
  const json = (await res.json()) as { success: boolean; error?: string; data: { orderId: number; amountCents: number } };
  if (!json.success) throw new Error(json.error);
  return json.data.orderId;
}
type FeeRow = { fee_month: string | null; fee_basis_cents: number | null; fee_charge_cents: number | null; fee_prior_cents: number | null; fee_cents: number | null; fee_refunded_basis_cents: number | null; fee_refunded_cents: number | null; application_fee_id: string | null };
const orderFee = (id: number) => rows<FeeRow>(
  'SELECT fee_month, fee_basis_cents, fee_charge_cents, fee_prior_cents, fee_cents, fee_refunded_basis_cents, fee_refunded_cents, application_fee_id FROM orders WHERE id = ?', id)[0];
const piOf = (id: number) => rows<{ pi: string }>('SELECT stripe_payment_intent_id AS pi FROM orders WHERE id = ?', id)[0].pi;
/** What was sent to Stripe for the order's PaymentIntent. */
const intentSent = (id: number) => S.sent.find((s) => s.method === 'POST' && s.path === '/payment_intents' && s.body['metadata[orderId]'] === String(id))!;
/** Every application-fee refund sent, in order. */
const feeRefunds = () => S.sent.filter((s) => s.method === 'POST' && /^\/application_fees\/[^/]+\/refunds$/.test(s.path));
const event = (type: string, object: Record<string, unknown>) =>
  handleShopStripeEvent({ id: `evt_${++S.n}`, type, data: { object: object as never } }, db());
/** The buyer pays: Stripe takes the card (and the fee) and its webhook arrives. */
async function pay(id: number) {
  const pi = S.pis.get(piOf(id))!;
  pi.status = 'succeeded';
  const res = await event('payment_intent.succeeded', { id: pi.id, amount: pi.amount, amount_received: pi.amount, metadata: { orderId: String(id) } });
  expect(res.status).toBe(200);
}
const shareLeft = (id: number) => { const f = orderFee(id); return Number(f.fee_cents) - Number(f.fee_refunded_cents ?? 0); };
const page = async (id: number) =>
  renderToStaticMarkup((await AdminOrderPage({ params: Promise.resolve({ id: String(id) }), searchParams: Promise.resolve({}) })) as React.ReactElement);

function connectShop() {
  vi.stubEnv('STRIPE_CONNECT_SECRET_KEY', 'sk_test_platform');
  vi.stubEnv('STRIPE_CONNECT_PUBLISHABLE_KEY', 'pk_test_platform');
  vi.stubEnv('STRIPE_CONNECT_WEBHOOK_SECRET', 'whsec_test_snapshot');
  vi.stubEnv('STRIPE_CONNECT_THIN_SECRET', 'whsec_test_thin');
  vi.stubEnv('STRIPE_CONNECT_SELLER_EMAIL', 'seller@example.test');
  vi.stubEnv('SHOP_ENV', '');
  sqlite.exec(`INSERT INTO admin_users (id, email, password_hash, salt) VALUES (1, 'seller@example.test', 'h', 's')`);
  sqlite.exec(`INSERT INTO stripe_connect_seller (id, admin_id, provision_key, contact_email, country, website, display_name, account_id, card_status)
    VALUES (1, 1, 'seller-key', 'seller@example.test', 'us', 'https://shop.example.test', 'Test shop', 'acct_test123', 'active')`);
}
function plainStripe() {
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_plain');
  vi.stubEnv('STRIPE_PUBLISHABLE_KEY', 'pk_test_plain');
}

beforeEach(async () => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  sqlite.exec('UPDATE shop_settings SET live = 1');
  setSiteKey('testcandles');
  vi.stubEnv('AUTH_SECRET', `shop-fee-test-${'k'.repeat(40)}`);
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://testcandles.example');
  vi.stubEnv('GIFT_CARDS_DAILY', '1');
  vi.stubGlobal('fetch', vi.fn(stripeFetch));
  authState.session = null;
  S.sent = [];
  S.pis = new Map();
  S.refunds = [];
  S.fees = new Map();
  S.loseNextFeeAnswer = false;
  menuId = await saveMenu(db(), { title: 'Winter', slug: '', served: '', status: 'current', accent: '#6F9180', note: '', cover: null, courses: [] });
  pieceByPrice = new Map();
});
afterEach(() => {
  setSiteKey(undefined);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('the schedule', () => {
  it('the bands in the copy match the Makers market schedule at every edge', () => {
    for (const cents of [0, 1, 99_999, 100_000, 150_000, 499_999, 500_000, 1_000_000, 12_345_678]) expect(salesFeeCents(cents)).toBe(monthlyMarketFee(cents));
    expect(SALES_BANDS.map((b) => b.basisPoints)).toEqual([400, 250, 150]);
  });
  it('keeps the published fee examples and cumulative rounding at the band edges', () => {
    // Independent expected values keep these checks useful when the market shares the same function.
    expect([0, 50_000, 100_000, 150_000, 500_000, 600_000].map(salesFeeCents))
      .toEqual([0, 2000, 4000, 5250, 14_000, 15_500]);
    for (const [edge, expected] of [[100_000, 4000], [500_000, 14_000]]) {
      let fees = salesFeeCents(edge - 100);
      for (let prior = edge - 100; prior < edge + 100; prior++) fees += saleFee(prior, 1, 1);
      expect(fees).toBe(expected + (edge === 100_000 ? 3 : 2));
    }
  });
  it('says the bands, and the gift card and refund rules, in plain words from the same table', () => {
    expect(feeBandsText()).toContain('Once your shop joins Stripe Connect');
    expect(feeBandsText()).toContain('4% of the first $1,000');
    expect(feeBandsText()).toContain('2.5% of the next $4,000');
    expect(feeBandsText()).toContain('1.5% of anything above $5,000');
    expect(feeBandsText()).toContain('shop’s time zone');
    expect(feeBandsText()).toContain('when checkout starts');
    expect(SHOP_SHARE_HOLDS).toContain('Other orders keep the share set at checkout');
    expect(SHOP_SHARE_SALES).toContain('Gift cards count when sold or topped up. Spending one does not count again.');
    expect(SHOP_SHARE_REFUNDS).toContain('the share on the refunded goods');
    const settings = readFileSync('app/(admin)/admin/settings/page.tsx', 'utf8');
    for (const part of ['feeBandsText()', 'SHOP_SHARE_SALES', 'SHOP_SHARE_REFUNDS', 'SHOP_SHARE_HOLDS', 'overlappingCheckoutExample()']) {
      expect(settings).toContain(`{${part}}`);
    }
  });
  it('never takes more than the card is charged, and nothing when there is no card charge', () => {
    expect(saleFee(0, 100_000, 50)).toBe(50);
    expect(saleFee(0, 100_000, 0)).toBe(0);
    expect(saleFee(0, 0, 500)).toBe(0);
  });
  it('the card pays goods first: a gift card part covers tax and shipping before goods', () => {
    expect(orderBasis(4000, 3800)).toBe(3800);
    expect(orderBasis(4000, 4800)).toBe(4000);
    expect(orderBasis(4000, 0)).toBe(0);
  });
  it('the share due back is exact on the cumulative goods refunded, all of it when all goods or a chargeback are gone', () => {
    expect(shareDue(1200, 30_000, 15_000)).toBe(600);
    expect(shareDue(1200, 30_000, 30_000)).toBe(1200);
    expect(shareDue(1200, 30_000, 99_999)).toBe(1200);
    expect(shareDue(1200, 30_000, 0, true)).toBe(1200);
    expect(shareDue(0, 30_000, 100)).toBe(0);
    // Every split of a $333.33 sale (fee 1333) into cent-sized refunds lands on the same total as one refund.
    const fee = saleFee(0, 33_333, 33_333);
    let back = 0;
    for (let g = 0; g <= 33_333; g += 7) back = Math.max(back, shareDue(fee, 33_333, g));
    expect(shareDue(fee, 33_333, 33_333)).toBe(fee);
    expect(back).toBeLessThanOrEqual(fee);
  });
  it('a refund is split between goods and tax or shipping in proportion, as Stripe Tax splits it (owner, 2026-12-20)', () => {
    // $300 of goods + $30 tax, refunded $165 (one item with its tax): $150 of goods, so $6.00 of a $12 share.
    expect(refundedGoods(30_000, 33_000, 16_500)).toBe(15_000);
    expect(shareDue(1200, 30_000, refundedGoods(30_000, 33_000, 16_500))).toBe(600);
    // All of the charge back: all the goods; never past the basis, whatever is claimed.
    expect(refundedGoods(30_000, 33_000, 33_000)).toBe(30_000);
    expect(refundedGoods(30_000, 33_000, 99_000)).toBe(30_000);
    // A card charge that is all goods: the refund itself. No stored charge: the basis is the charge.
    expect(refundedGoods(30_000, 30_000, 5000)).toBe(5000);
    expect(refundedGoods(30_000, null, 5000)).toBe(5000);
    // Integer rounding, half up, on the cumulative figure: 1 cent of a $308 charge with $300 of goods is 0.97 → 1.
    expect(refundedGoods(30_000, 30_800, 1)).toBe(1);
    expect(refundedGoods(30_000, 30_800, 10_000)).toBe(9740);
    expect(refundedGoods(0, 30_800, 10_000)).toBe(0);
  });
  it('the SQL retry job splits a refund exactly as refundedGoods does', () => {
    const cases: [number, number | null, number][] = [[30_000, 33_000, 16_500], [30_000, 30_800, 1], [30_000, 30_800, 10_000], [30_000, null, 5000], [33_333, 36_667, 12_345], [30_000, 33_000, 99_000], [5000, 5000, 2500]];
    for (const [b, c, r] of cases) {
      const [{ g }] = rows<{ g: number }>(`SELECT ${goodsRefundedSql('r')} AS g FROM (SELECT ? AS fee_basis_cents, ? AS fee_charge_cents, ? AS r)`, b, c, r);
      expect(g, `${b} ${c} ${r}`).toBe(refundedGoods(b, c, r));
    }
  });
});

describe('the month (owner, 2026-12-20: the shop’s own time zone, not UTC)', () => {
  it('is the calendar month on the shop’s clock, summer time and month edges included', () => {
    const la = 'America/Los_Angeles';
    // 23:30 on 30 November in Los Angeles is already 1 December in UTC: it counts in November.
    expect(feeMonth(new Date('2026-12-01T07:30:00Z'), la)).toBe('2026-11');
    expect(feeMonth(new Date('2026-12-01T08:00:00Z'), la)).toBe('2026-12');
    // The last evening of October 2026 is still summer time (UTC−7; it ends on 1 November at 02:00).
    expect(feeMonth(new Date('2026-11-01T06:59:59Z'), la)).toBe('2026-10');
    expect(feeMonth(new Date('2026-11-01T07:00:00Z'), la)).toBe('2026-11');
    // The last evening of March 2027 is summer time (it began on 14 March): midnight is 07:00 UTC.
    expect(feeMonth(new Date('2027-04-01T06:59:59Z'), la)).toBe('2027-03');
    expect(feeMonth(new Date('2027-04-01T07:00:00Z'), la)).toBe('2027-04');
    // A shop east of UTC: its new month starts before UTC's.
    expect(feeMonth(new Date('2026-12-31T13:30:00Z'), 'Australia/Sydney')).toBe('2027-01');
    expect(feeMonth(new Date('2026-12-31T12:59:59Z'), 'Australia/Sydney')).toBe('2026-12');
    // The site's zone is the default; a site without one is on Los Angeles time (lib/site.ts siteTimeZone).
    expect(feeMonth(new Date('2026-12-01T07:30:00Z'))).toBe('2026-11');
  });
  it('leaves the Makers market’s own month in UTC', () => {
    expect(shopMonth(new Date('2026-12-01T07:30:00Z'))).toBe('2026-12');
  });
});

describe('at checkout, for a shop with its own Stripe Connect account', () => {
  beforeEach(connectShop);

  it('pauses checkout when a single seller lookup fails, then prices a retry normally', async () => {
    const productId = await pieceFor(300);
    const seller = vi.spyOn(sellerStore, 'connectSeller').mockRejectedValueOnce(new Error('D1 unavailable'));
    try {
      const res = await checkout({ items: [{ productId, qty: 1 }], fulfillment: 'pickup', customer: { name: 'Avery', email: 'retry@example.test' } });
      expect(res.status).toBe(503);
      expect(rows('SELECT id FROM orders')).toHaveLength(0);
      expect(S.sent).toEqual([]);
      expect(intentSent(await sale(300)).body.application_fee_amount).toBe('1200');
    } finally {
      seller.mockRestore();
    }
  });

  it('sends 4% of the first sale as the application fee, on the shop’s account, and keeps the figures on the order', async () => {
    const id = await sale(300);
    const sent = intentSent(id);
    expect(sent.body).toMatchObject({ amount: '30000', application_fee_amount: '1200' });
    expect(sent.account).toBe('acct_test123');
    expect(orderFee(id)).toMatchObject({ fee_month: feeMonth(), fee_basis_cents: 30_000, fee_charge_cents: 30_000, fee_prior_cents: 0, fee_cents: 1200 });
    // Paid: the application fee's id is read from the charge (on the shop's account) and kept for refunds.
    await pay(id);
    expect(orderFee(id).application_fee_id).toBe(`fee_${piOf(id)}`);
    expect(S.sent.some((s) => s.path === `/payment_intents/${piOf(id)}` && s.query.includes('expand') && s.account === 'acct_test123')).toBe(true);
  });

  it('prices the part of a sale that crosses $1,000 and $5,000 at each band, from the month so far', async () => {
    await pay(await sale(900));
    const id = await sale(300);
    expect(intentSent(id).body.application_fee_amount).toBe(String(400 + 500));
    await pay(id);
    await pay(await sale(3700));
    const top = await sale(300);
    expect(orderFee(top)).toMatchObject({ fee_prior_cents: 490_000, fee_cents: 250 + 300 });
  });

  it('many small sales pay what one big sale would', async () => {
    let total = 0;
    for (let i = 0; i < 14; i++) { await pay(await sale(333)); total += 33_300; }
    expect(rows<{ s: number }>('SELECT SUM(fee_cents) AS s FROM orders')[0].s).toBe(monthlyMarketFee(total));
  });

  it('two checkouts at once do not both get the first band', async () => {
    await pieceFor(800);
    const [a, b] = await Promise.all([sale(800), sale(800)]);
    const [first, second] = [orderFee(a), orderFee(b)].sort((x, y) => Number(x.fee_prior_cents) - Number(y.fee_prior_cents));
    expect([first.fee_prior_cents, second.fee_prior_cents]).toEqual([0, 80_000]);
    expect(Number(first.fee_cents) + Number(second.fee_cents)).toBe(monthlyMarketFee(160_000));
  });

  it('a sale late on the last evening of the month counts in that month on the shop’s clock; one paid after midnight still does', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // 23:50 on 30 November in Los Angeles (the test site has no zone of its own): already 1 December in UTC.
    vi.setSystemTime(new Date('2026-12-01T07:50:00Z'));
    const nov = await sale(1000);
    // Paid at 00:10 on 1 December, Los Angeles time.
    vi.setSystemTime(new Date('2026-12-01T08:10:00Z'));
    await pay(nov);
    expect(orderFee(nov)).toMatchObject({ fee_month: '2026-11', fee_cents: 4000 });
    const dec = await sale(100);
    expect(orderFee(dec)).toMatchObject({ fee_month: '2026-12', fee_prior_cents: 0, fee_cents: 400 });
    expect(await monthShare(db(), '2026-11')).toMatchObject({ sales: 1, salesCents: 100_000, feeCents: 4000 });
    expect(await monthShare(db(), '2026-12')).toMatchObject({ sales: 0, salesCents: 0 });
  });

  it('is not taken on tax or shipping, and the order total still is what the card pays', async () => {
    sqlite.exec(`UPDATE shop_settings SET tax_enabled = 1, tax_pickup_line1 = '1 Shop St', tax_pickup_city = 'Chico', tax_pickup_state = 'CA', tax_pickup_postal = '95926', shipping_flat = 8`);
    const id = await sale(300);
    // 10% tax (the stub's rate) is charged, never shared.
    expect(intentSent(id).body).toMatchObject({ amount: '33000', application_fee_amount: '1200' });
    expect(orderFee(id)).toMatchObject({ fee_basis_cents: 30_000, fee_cents: 1200 });
    const productId = await pieceFor(40);
    const res = await checkout({
      items: [{ productId, qty: 1 }], fulfillment: 'ship', customer: { name: 'Avery', email: 'ship@example.test' },
      shipping: { name: 'Avery', address: { line1: '1 Main St', city: 'Chico', state: 'CA', postal_code: '95926', country: 'US' } },
    });
    const { data } = (await res.json()) as { data: { orderId: number; amountCents: number } };
    expect(data.amountCents).toBe(4000 + 800 + 400 + 80);
    expect(orderFee(data.orderId)).toMatchObject({ fee_basis_cents: 4000, fee_cents: 160 });
  });

  it('counts an Artist’s Pick’s extra in the basis', async () => {
    // The 4U3D site (its order policies offer Artist's Pick).
    setSiteKey(undefined);
    const stocked = await savePiece(db(), {
      menuId, course: '', short: '', story: '', material: '', care: '', images: [], finishes: [], sizes: [], personalization: null,
      visible: true, name: 'Vase', price: 58, stock: { kind: 'in-stock', qty: 2 },
    });
    sqlite.exec(`INSERT INTO customers (id, name, email) VALUES (30, 'Avery', 'avery@example.com');
      INSERT INTO artist_pick_collections (menu_id, price_cents, enabled) VALUES (${menuId}, 5800, 1);
      INSERT INTO artist_pick_members (menu_id, product_id) VALUES (${menuId}, ${stocked});`);
    authState.session = { user: { role: 'customer', customerId: 30, email: 'avery@example.com' } };
    const res = await checkout({ items: [], artistPick: { menuId, extraCents: 725, baseCents: 5800 }, fulfillment: 'pickup', customer: { name: 'Avery', email: 'avery@example.com' } });
    const { data } = (await res.json()) as { data: { orderId: number } };
    expect(intentSent(data.orderId).body).toMatchObject({ amount: '6525', application_fee_amount: String(Math.round(6525 * 0.04)) });
    expect(orderFee(data.orderId)).toMatchObject({ fee_basis_cents: 6525, fee_cents: 261 });
  });

  it('shows the share only on a paid order, with what has really come back', async () => {
    const unpaid = await sale(300);
    expect(await page(unpaid)).not.toContain('share of this sale');
    await pay(unpaid);
    expect(await page(unpaid)).toContain('share of this sale:</strong> $12.00');
    await refundOrder(db(), unpaid, { amount: 150 });
    const html = await page(unpaid);
    expect(html).toContain('$6.00 given back');
    expect(html).toContain('a refund is split between goods, sales tax and shipping in proportion');
    // Settings: this month, net of refunds.
    expect(await monthShare(db())).toMatchObject({ sales: 1, salesCents: 15_000, feeCents: 600 });
  });
});

describe('a late payer (owner decision A: the checkout ends at 35 minutes)', () => {
  beforeEach(connectShop);

  it.each(['expires', 'is refunded'])('keeps the $500 sale at $12.50 when an earlier $1,000 checkout %s', async outcome => {
    const earlier = await sale(1000);
    if (outcome === 'is refunded') await pay(earlier);
    const kept = await sale(500);
    await pay(kept);
    expect(intentSent(kept).body.application_fee_amount).toBe('1250');
    if (outcome === 'expires') {
      sqlite.exec(`UPDATE orders SET created_at = datetime('now', '-36 minutes') WHERE id = ${earlier}`);
      expect(await endStaleCheckouts(db())).toMatchObject({ orders: 1 });
    } else {
      expect(await refundOrder(db(), earlier, { amount: 1000 })).toMatchObject({ ok: true });
    }
    expect(await monthShare(db())).toMatchObject({ salesCents: 50_000, feeCents: 1_250 });
    expect(shareLeft(kept)).toBe(1_250);
    expect(overlappingCheckoutExample()).toContain('Its share stays $12.50');
    expect(orderFee(await sale(500))).toMatchObject({ fee_prior_cents: 50_000, fee_cents: 2_000 });
  });

  it('cancels the PaymentIntent on the shop’s account, cancels the order, gives its place back; later orders price without it', async () => {
    const late = await sale(500);
    const kept = await sale(200);
    expect(orderFee(kept).fee_prior_cents).toBe(50_000);
    // Within 35 minutes it holds its place; past it, the next checkout ends it first.
    sqlite.exec(`UPDATE orders SET created_at = datetime('now', '-36 minutes') WHERE id = ${late}`);
    const next = await sale(100);
    const cancel = S.sent.find((s) => s.path === `/payment_intents/${piOf(late)}/cancel`)!;
    expect(cancel).toMatchObject({ method: 'POST', account: 'acct_test123' });
    expect(S.pis.get(piOf(late))!.status).toBe('canceled');
    expect(rows('SELECT status FROM orders WHERE id = ?', late)).toEqual([{ status: 'cancelled' }]);
    // The unpaid one still waiting (kept, 3 minutes old) still counts; the ended one doesn't.
    expect(orderFee(next).fee_prior_cents).toBe(20_000);
    // Stripe refuses to confirm it now; a payment event for it anyway (it can't happen) changes nothing and counts nowhere.
    expect((await stripeFetch(`https://api.stripe.com/v1/payment_intents/${piOf(late)}/cancel`, { method: 'POST' })).status).toBe(400);
    await event('payment_intent.succeeded', { id: piOf(late), amount: 50_000, amount_received: 50_000, metadata: { orderId: String(late) } });
    expect(rows('SELECT status FROM orders WHERE id = ?', late)).toEqual([{ status: 'cancelled' }]);
    expect(orderFee(await sale(100)).fee_prior_cents).toBe(30_000);
    expect((await monthShare(db())).sales).toBe(0);
  });

  it('stock it gives back during another checkout is announced once, after that checkout; from the scheduled job, by itself', async () => {
    const stale = async () => {
      const id = await sale(500);
      sqlite.exec(`INSERT INTO stock_movements (product_id, delta, reason, order_id) SELECT product_id, -1, 'order', ${id} FROM order_items WHERE order_id = ${id};
        UPDATE orders SET created_at = datetime('now', '-36 minutes') WHERE id = ${id}`);
      restockAlerts.mockClear();
      return id;
    };
    const first = await stale();
    await sale(100);
    expect(rows('SELECT status FROM orders WHERE id = ?', first)).toEqual([{ status: 'cancelled' }]);
    expect(restockAlerts).toHaveBeenCalledTimes(1);
    await stale();
    expect(await endStaleCheckouts(db())).toMatchObject({ orders: 1 });
    expect(restockAlerts).toHaveBeenCalledTimes(1);
  });

  it('a payment going through at minute 35 is left to land, and keeps counting', async () => {
    const paying = await sale(500);
    S.pis.get(piOf(paying))!.status = 'processing';
    sqlite.exec(`UPDATE orders SET created_at = datetime('now', '-40 minutes') WHERE id = ${paying}`);
    expect(await endStaleCheckouts(db())).toEqual({ orders: 0, purchases: 0 });
    expect(S.sent.some((s) => s.path.endsWith('/cancel'))).toBe(false);
    expect(orderFee(await sale(100)).fee_prior_cents).toBe(50_000);
  });

  it('rotates past processing payments when the stale checkout batch is full', async () => {
    const paying = await sale(500);
    const stale = await sale(200);
    S.pis.get(piOf(paying))!.status = 'processing';
    sqlite.exec("UPDATE orders SET created_at = datetime('now', '-40 minutes') WHERE status = 'pending_payment'");

    expect(await endStaleCheckouts(db(), { limit: 1 })).toEqual({ orders: 0, purchases: 0 });
    expect(await endStaleCheckouts(db(), { limit: 1 })).toEqual({ orders: 1, purchases: 0 });
    expect(rows('SELECT status FROM orders WHERE id IN (?, ?) ORDER BY id', paying, stale))
      .toEqual([{ status: 'pending_payment' }, { status: 'cancelled' }]);
  });
});

describe('gift cards (owner decision B)', () => {
  beforeEach(() => {
    connectShop();
    sqlite.exec(`UPDATE gift_card_settings SET enabled = 1, amounts = '[2500,5000]', other_min_cents = 1000, other_max_cents = 30000 WHERE id = 1`);
  });
  const buy = (amountCents = 5000) => buyGift({ amountCents, buyerName: 'Avery Reed', buyerEmail: `gift${ip}@example.com`, delivery: 'self' });
  async function card(cents: number) {
    const code = gc.newCode();
    const id = Number((sqlite.prepare(`INSERT INTO gift_cards (code_hash, last4, kind, recipient_email) VALUES (?, ?, 'purchased', 'sam@example.com') RETURNING id`).all(await gc.codeHash(code), code.slice(-4))[0] as { id: number }).id);
    sqlite.exec(`INSERT INTO gift_card_moves (card_id, kind, cents) VALUES (${id}, 'issue', ${cents})`);
    return gc.formatCode(code);
  }

  it.each(['buy', 'load'] as const)('pauses a gift card sale on a failed seller lookup without reserving a purchase (%s)', async action => {
    const code = action === 'load' ? await card(1000) : null;
    const attempt = () => code ? buyGift({ code, amountCents: 5000, buyerName: 'Avery Reed', buyerEmail: 'load@example.com' }, 'load') : buy();
    const seller = vi.spyOn(sellerStore, 'connectSeller').mockRejectedValueOnce(new Error('D1 unavailable'));
    try {
      expect((await attempt()).status).toBe(503);
      expect(rows('SELECT id FROM gift_card_purchases')).toHaveLength(0);
      expect(S.sent).toEqual([]);
      expect((await attempt()).status).toBe(200);
      expect(S.sent.at(-1)?.body.application_fee_amount).toBe('200');
    } finally {
      seller.mockRestore();
    }
  });

  it('requests another webhook delivery after the gift purchase lookup fails and refunds the share only once', async () => {
    const { data } = await (await buy()).json() as { data: { purchaseId: number } };
    const pi = [...S.pis.values()].find(p => p.metadata.giftPurchaseId === String(data.purchaseId))!;
    pi.status = 'succeeded';
    await event('payment_intent.succeeded', { id: pi.id, amount: pi.amount, amount_received: pi.amount, metadata: pi.metadata });
    const refund = () => event('charge.refunded', { id: 'ch_gift_retry', payment_intent: pi.id, amount_refunded: 2000 });
    const prepare = sqlite.prepare.bind(sqlite);
    let outage = true;
    const spy = vi.spyOn(sqlite, 'prepare').mockImplementation(sql => {
      if (outage && sql.includes('FROM gift_card_purchases WHERE payment_intent_id')) {
        outage = false;
        throw new Error('temporary read error');
      }
      return prepare(sql);
    });
    try {
      expect((await refund()).status).toBe(500);
      expect(outage).toBe(false);
      expect(feeRefunds()).toHaveLength(0);
    } finally {
      spy.mockRestore();
    }
    expect((await refund()).status).toBe(200);
    expect((await refund()).status).toBe(200);
    expect(feeRefunds().map(r => r.body.amount)).toEqual(['80']);
    expect(rows("SELECT cents FROM gift_card_moves WHERE kind = 'close'")).toEqual([{ cents: -2000 }]);
    expect(await monthShare(db())).toMatchObject({ salesCents: 3000, feeCents: 120 });
  });

  it('a gift card sale carries the share, counts in the month, and its refund gives the share back exactly', async () => {
    const res = await buy(5000);
    const { data } = (await res.json()) as { data: { purchaseId: number } };
    const sent = S.sent.find((s) => s.method === 'POST' && s.path === '/payment_intents' && s.body['metadata[giftPurchaseId]'] === String(data.purchaseId))!;
    expect(sent.body).toMatchObject({ amount: '5000', application_fee_amount: '200' });
    expect(rows('SELECT fee_month, fee_basis_cents, fee_prior_cents, fee_cents FROM gift_card_purchases WHERE id = ?', data.purchaseId))
      .toEqual([{ fee_month: feeMonth(), fee_basis_cents: 5000, fee_prior_cents: 0, fee_cents: 200 }]);
    // Waiting for payment, it already counts: the next sale is priced after it.
    expect(orderFee(await sale(300)).fee_prior_cents).toBe(5000);
    const pi = [...S.pis.values()].find((p) => p.metadata.giftPurchaseId === String(data.purchaseId))!;
    pi.status = 'succeeded';
    await event('payment_intent.succeeded', { id: pi.id, amount: 5000, amount_received: 5000, metadata: { giftPurchaseId: String(data.purchaseId) } });
    expect(rows('SELECT status, application_fee_id FROM gift_card_purchases WHERE id = ?', data.purchaseId)).toEqual([{ status: 'paid', application_fee_id: `fee_${pi.id}` }]);
    expect(await monthShare(db())).toMatchObject({ sales: 1, salesCents: 5000, feeCents: 200 });
    // Refunded (here, in the Stripe dashboard; its charge.refunded): $20 of $50 → 2/5 of the share.
    expect((await event('charge.refunded', { id: 'ch_g', payment_intent: pi.id, amount_refunded: 2000 })).status).toBe(200);
    expect(feeRefunds().map((s) => [s.path, s.body.amount, s.account])).toEqual([[`/application_fees/fee_${pi.id}/refunds`, '80', null]]);
    expect(await monthShare(db())).toMatchObject({ salesCents: 3000, feeCents: 120 });
  });

  it('a mixed order’s share is on the card part only (the card pays goods first); the gift card part takes none', async () => {
    const code = await card(2000);
    const id = await sale(300, { giftCode: code });
    expect(intentSent(id).body).toMatchObject({ amount: '28000', application_fee_amount: '1120' });
    expect(orderFee(id)).toMatchObject({ fee_basis_cents: 28_000, fee_cents: 1120 });
    // Never above the band rate on the card charge.
    expect(Number(orderFee(id).fee_cents)).toBeLessThanOrEqual(Math.round(28_000 * 0.04));
    // With shipping: the gift card pays the $8 shipping first, then $2 of goods; the card pays $38 of goods.
    sqlite.exec('UPDATE shop_settings SET shipping_flat = 8');
    const small = await card(1000);
    const productId = await pieceFor(40);
    const res = await checkout({
      items: [{ productId, qty: 1 }], fulfillment: 'ship', customer: { name: 'Avery', email: 'mix@example.test' }, giftCode: small,
      shipping: { name: 'Avery', address: { line1: '1 Main St', city: 'Chico', state: 'CA', postal_code: '95926', country: 'US' } },
    });
    const { data } = (await res.json()) as { data: { orderId: number } };
    expect(intentSent(data.orderId).body).toMatchObject({ amount: '3800', application_fee_amount: '152' });
    expect(orderFee(data.orderId)).toMatchObject({ fee_basis_cents: 3800 });
    // A refund of the mixed order: split between the gift card and the card; only the card's goods give the share back.
    await pay(id);
    await refundOrder(db(), id, {});
    expect(feeRefunds().map((s) => s.body.amount)).toEqual(['1120']);
    expect(shareLeft(id)).toBe(0);
  });

  it('a gift-card-only order carries no share and adds nothing to the month', async () => {
    const code = await card(50_000);
    const id = await sale(300, { giftCode: code, shownCents: 30_000 });
    expect(rows('SELECT status FROM orders WHERE id = ?', id)).toEqual([{ status: 'pending' }]);
    expect(orderFee(id)).toMatchObject({ fee_month: null, fee_basis_cents: null, fee_cents: null });
    expect(S.sent.some((s) => s.path === '/payment_intents' && s.method === 'POST')).toBe(false);
    expect(await monthShare(db())).toMatchObject({ sales: 0, salesCents: 0, feeCents: 0 });
    expect(orderFee(await sale(100)).fee_prior_cents).toBe(0);
  });
});

describe('refunds give back exactly the share on the goods refunded (owner decision C)', () => {
  beforeEach(connectShop);

  it.each(['admin', 'webhook', 'retry'])('removes a refunded sale from the bands when the fee rounded to zero (%s)', async path => {
    // At 1.5%, the cumulative share on $5,000.34 and $5,000.84 rounds to the same cent.
    await pay(await sale(5000.34));
    const id = await sale(0.50);
    await pay(id);
    expect(orderFee(id)).toMatchObject({ fee_prior_cents: 500034, fee_basis_cents: 50, fee_cents: 0 });
    if (path === 'admin') expect(await refundOrder(db(), id, {})).toMatchObject({ ok: true });
    else if (path === 'webhook') {
      expect((await event('charge.refunded', { id: 'ch_rounded', payment_intent: piOf(id), amount_refunded: 50 })).status).toBe(200);
    } else {
      sqlite.prepare('UPDATE orders SET refunded_amount = 0.50 WHERE id = ?').run(id);
      expect(await settleShares(db(), 'sk_test_platform')).toEqual({ tried: 1, failed: 0 });
    }
    expect(orderFee(id).fee_refunded_basis_cents).toBe(50);
    expect(await monthShare(db())).toMatchObject({ salesCents: 500034, feeCents: 14001 });
    expect(orderFee(await sale(1)).fee_prior_cents).toBe(500034);
    expect(feeRefunds()).toEqual([]);
    expect(await settleShares(db(), 'sk_test_platform')).toEqual({ tried: 0, failed: 0 });
  });

  it('repairs a one-cent partial refund after an interruption even if the amount of share due stays at zero', async () => {
    const id = await sale(300);
    await pay(id);
    sqlite.prepare('UPDATE orders SET refunded_amount = 0.01 WHERE id = ?').run(id);
    expect(await settleShares(db(), 'sk_test_platform')).toEqual({ tried: 1, failed: 0 });
    expect(await monthShare(db())).toMatchObject({ salesCents: 29999, feeCents: 1200 });
    expect(feeRefunds()).toEqual([]);
    expect(await settleShares(db(), 'sk_test_platform')).toEqual({ tried: 0, failed: 0 });
  });

  it('several partial refunds, then the rest: rounded on the total, never more than taken, on the platform account', async () => {
    const id = await sale(300);
    await pay(id);
    const fee = `fee_${piOf(id)}`;
    await refundOrder(db(), id, { amount: 50 });
    await refundOrder(db(), id, { amount: 33.33 });
    await refundOrder(db(), id, { amount: 0.01 });
    await refundOrder(db(), id, {});
    // The card refunds go to the shop's account, never with refund_application_fee.
    const cardRefunds = S.sent.filter((s) => s.method === 'POST' && s.path === '/refunds');
    expect(cardRefunds.map((s) => s.body.amount)).toEqual(['5000', '3333', '1', '21666']);
    expect(cardRefunds.every((s) => s.account === 'acct_test123' && !('refund_application_fee' in s.body))).toBe(true);
    // $50 → $2.00; $83.33 → $3.33 (1200 × 8333 ÷ 30000 = 333.3); $83.34 → still $3.33, nothing sent; all → $12.
    expect(feeRefunds().map((s) => [s.path, s.body.amount, s.key, s.account, s.auth])).toEqual([
      [`/application_fees/${fee}/refunds`, '200', `shop-fee-${fee}-from-0`, null, 'Bearer sk_test_platform'],
      [`/application_fees/${fee}/refunds`, '133', `shop-fee-${fee}-from-200`, null, 'Bearer sk_test_platform'],
      [`/application_fees/${fee}/refunds`, '867', `shop-fee-${fee}-from-333`, null, 'Bearer sk_test_platform'],
    ]);
    expect(S.fees.get(fee)).toMatchObject({ amount: 1200, refunded: 1200 });
    expect(orderFee(id)).toMatchObject({ fee_refunded_cents: 1200, fee_refunded_basis_cents: 30_000 });
    expect(rows('SELECT amount_cents, target_cents, reason FROM shop_fee_refunds WHERE order_id = ? ORDER BY rowid', id))
      .toEqual([{ amount_cents: 200, target_cents: 200, reason: 'refund' }, { amount_cents: 133, target_cents: 333, reason: 'refund' }, { amount_cents: 867, target_cents: 1200, reason: 'refund' }]);
    // The refund's charge.refunded, arriving after: the same rule, nothing more to give back.
    await event('charge.refunded', { id: 'ch_x', payment_intent: piOf(id), amount_refunded: 30_000 });
    expect(feeRefunds()).toHaveLength(3);
    // Out of the month: a later sale is priced from zero again.
    expect(orderFee(await sale(100)).fee_prior_cents).toBe(0);
  });

  it('with tax on, a refund is split between goods and tax in proportion, as Stripe Tax splits it (owner, 2026-12-20)', async () => {
    sqlite.exec(`UPDATE shop_settings SET tax_enabled = 1, tax_pickup_line1 = '1 Shop St', tax_pickup_city = 'Chico', tax_pickup_state = 'CA', tax_pickup_postal = '95926'`);
    const id = await sale(300);
    await pay(id);
    expect(orderFee(id)).toMatchObject({ fee_basis_cents: 30_000, fee_charge_cents: 33_000, fee_cents: 1200 });
    // $165 back (an item and its tax): $150 of goods, $6.00 of the $12 share.
    await refundOrder(db(), id, { amount: 165 });
    expect(feeRefunds().map((s) => s.body.amount)).toEqual(['600']);
    expect(orderFee(id).fee_refunded_basis_cents).toBe(15_000);
    // The scheduled retry splits it the same way: nothing is left due, so it picks nothing.
    expect(await settleShares(db(), 'sk_test_platform')).toEqual({ tried: 0, failed: 0 });
    // $50 more: $215 in all is $195.45 of goods, 781.8 → 782, so 182 more.
    await refundOrder(db(), id, { amount: 50 });
    expect(feeRefunds().map((s) => s.body.amount)).toEqual(['600', '182']);
    // The rest: all of the share, exactly.
    await refundOrder(db(), id, {});
    expect(feeRefunds().map((s) => s.body.amount)).toEqual(['600', '182', '418']);
    expect(orderFee(id)).toMatchObject({ fee_refunded_cents: 1200, fee_refunded_basis_cents: 30_000 });
  });

  it('a multi-item shipped order refunded a part at a time: goods and shipping in proportion, the share exact in total', async () => {
    sqlite.exec('UPDATE shop_settings SET shipping_flat = 8, free_shipping_over = NULL');
    const [big, small] = [await pieceFor(200), await pieceFor(100)];
    const res = await checkout({
      items: [{ productId: big, qty: 1 }, { productId: small, qty: 1 }], fulfillment: 'ship', customer: { name: 'Avery', email: 'multi@example.test' },
      shipping: { name: 'Avery', address: { line1: '1 Main St', city: 'Chico', state: 'CA', postal_code: '95926', country: 'US' } },
    });
    const { data } = (await res.json()) as { data: { orderId: number; amountCents: number } };
    const id = data.orderId;
    expect(data.amountCents).toBe(30_800);
    expect(intentSent(id).body).toMatchObject({ amount: '30800', application_fee_amount: '1200' });
    await pay(id);
    // $100 back of a $308 charge with $300 of goods: $97.40 of goods (9740.26 → 9740), share 389.6 → 390.
    await refundOrder(db(), id, { amount: 100 });
    expect(feeRefunds().map((s) => s.body.amount)).toEqual(['390']);
    // $200 more ($300 in all): $292.21 of goods, share 1168.84 → 1169, so 779 more.
    await refundOrder(db(), id, { amount: 200 });
    expect(feeRefunds().map((s) => s.body.amount)).toEqual(['390', '779']);
    // The last $8: the rest of the goods and the share; 390 + 779 + 31 = 1200, never more.
    await refundOrder(db(), id, {});
    expect(feeRefunds().map((s) => s.body.amount)).toEqual(['390', '779', '31']);
    expect(orderFee(id)).toMatchObject({ fee_refunded_cents: 1200, fee_refunded_basis_cents: 30_000 });
  });

  it('a refund that crosses months gives back the sale’s own share and lowers ITS month, not the new one', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // 23:30 on 30 November, Los Angeles time (already December in UTC).
    vi.setSystemTime(new Date('2026-12-01T07:30:00Z'));
    const nov = await sale(1000);
    await pay(nov);
    expect(orderFee(nov)).toMatchObject({ fee_month: '2026-11', fee_cents: 4000 });
    // 00:30 on 1 December, Los Angeles time: a new month, priced from zero.
    vi.setSystemTime(new Date('2026-12-01T08:30:00Z'));
    const dec = await sale(100);
    expect(orderFee(dec)).toMatchObject({ fee_month: '2026-12', fee_prior_cents: 0 });
    vi.setSystemTime(new Date('2026-12-02T18:00:00Z'));
    // Half of November's sale refunded in December: its own share (4% band, 2000), exactly.
    await refundOrder(db(), nov, { amount: 500 });
    expect(feeRefunds().map((s) => s.body.amount)).toEqual(['2000']);
    expect(orderFee(nov)).toMatchObject({ fee_refunded_basis_cents: 50_000, fee_refunded_cents: 2000 });
    // November is net of it; December's sales so far are untouched (the next sale is priced after the $100 one only).
    expect(await monthShare(db(), '2026-11')).toMatchObject({ salesCents: 50_000, feeCents: 2000 });
    expect(orderFee(await sale(100)).fee_prior_cents).toBe(10_000);
  });

  it('a refund made in the Stripe dashboard gives the share back by the same rule (charge.refunded, through the Connect inbox)', async () => {
    const id = await sale(300);
    await pay(id);
    const ev = { id: 'evt_dash', type: 'charge.refunded', account: 'acct_test123', livemode: false, data: { object: { id: 'ch_dash', payment_intent: piOf(id), amount_refunded: 10_000 } } };
    const queued = await enqueueConnectEvent(db(), ev);
    expect(await processConnectEvent(db(), 'sk_test_platform', queued!)).toBe(true);
    expect(rows('SELECT refunded_amount FROM orders WHERE id = ?', id)).toEqual([{ refunded_amount: 100 }]);
    expect(feeRefunds().map((s) => s.body.amount)).toEqual(['400']);
    // A Refund-button refund after it carries on from there.
    await refundOrder(db(), id, { amount: 50, expectedRefunded: 100 });
    expect(feeRefunds().map((s) => s.body.amount)).toEqual(['400', '200']);
  });

  it('a share Stripe couldn’t be asked for is given back later by the scheduled job, once', async () => {
    const id = await sale(300);
    await pay(id);
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
      String(input).includes('/application_fees/') ? err(503, 'api_error') : stripeFetch(input, init)));
    await refundOrder(db(), id, { amount: 100 });
    expect(orderFee(id)).toMatchObject({ fee_refunded_cents: null, fee_refunded_basis_cents: 10_000 });
    expect(await page(id)).toContain('$4.00 more is due back');
    vi.stubGlobal('fetch', vi.fn(stripeFetch));
    expect(await settleShares(db(), 'sk_test_platform')).toEqual({ tried: 1, failed: 0 });
    expect(orderFee(id).fee_refunded_cents).toBe(400);
    expect(await settleShares(db(), 'sk_test_platform')).toEqual({ tried: 0, failed: 0 });
  });

  it('a fee refund Stripe made but whose answer was lost is found and recorded, never made twice', async () => {
    const id = await sale(300);
    await pay(id);
    S.loseNextFeeAnswer = true;
    await refundOrder(db(), id, { amount: 150 });
    expect(rows('SELECT COUNT(*) AS n FROM shop_fee_refunds')).toEqual([{ n: 0 }]);
    expect(await settleShares(db(), 'sk_test_platform')).toEqual({ tried: 1, failed: 0 });
    // Nothing more sent: Stripe already had it. Recorded from Stripe's own list.
    expect(feeRefunds().map((s) => s.body.amount)).toEqual(['600']);
    expect(rows('SELECT amount_cents, target_cents, reason FROM shop_fee_refunds WHERE order_id = ?', id)).toEqual([{ amount_cents: 600, target_cents: 600, reason: 'found at Stripe' }]);
    expect(orderFee(id).fee_refunded_cents).toBe(600);
    const html = await page(id);
    expect(html).toContain('$6.00 given back');
    expect(html).not.toContain('more is due back');
  });

  it('a first-order refund gives back the share on the discount it returns', async () => {
    const c = store.cleanRule({ kind: 'first_order', value: '10' }, 'America/Los_Angeles');
    if (!c.ok) throw new Error(c.error);
    await store.createRule(db(), c.value);
    const id = await sale(60, {}, 'first@example.com');
    expect(orderFee(id).fee_cents).toBe(240);
    await pay(id);
    const card = S.sent.filter((s) => s.method === 'POST' && s.path === '/refunds');
    expect(card.map((s) => [s.body.amount, s.body['metadata[first_order]'], 'refund_application_fee' in s.body])).toEqual([['600', String(id), false]]);
    expect(feeRefunds().map((s) => s.body.amount)).toEqual(['24']);
    expect(rows('SELECT reason FROM shop_fee_refunds WHERE order_id = ?', id)).toEqual([{ reason: 'first-order' }]);
  });
});

describe('chargebacks (owner decision D)', () => {
  beforeEach(connectShop);
  const dispute = async (pi: string, type: string, status: string, n: number) => {
    const ev = { id: `evt_dp_${n}`, type, account: 'acct_test123', livemode: false, data: { object: { id: 'dp_1', payment_intent: pi, status } } };
    expect(await processConnectEvent(db(), 'sk_test_platform', (await enqueueConnectEvent(db(), ev))!)).toBe(true);
  };

  it('lost: what is left of the share comes back and the order stops counting in the month', async () => {
    const id = await sale(300);
    await pay(id);
    await refundOrder(db(), id, { amount: 50 });
    await dispute(piOf(id), 'charge.dispute.created', 'needs_response', 1);
    expect(feeRefunds()).toHaveLength(1);
    await dispute(piOf(id), 'charge.dispute.closed', 'lost', 2);
    expect(feeRefunds().map((s) => s.body.amount)).toEqual(['200', '1000']);
    expect(orderFee(id)).toMatchObject({ fee_refunded_cents: 1200, fee_refunded_basis_cents: 30_000 });
    expect(await monthShare(db())).toMatchObject({ salesCents: 0, feeCents: 0 });
    expect(orderFee(await sale(100)).fee_prior_cents).toBe(0);
  });

  it('won: nothing changes', async () => {
    const id = await sale(300);
    await pay(id);
    await dispute(piOf(id), 'charge.dispute.created', 'needs_response', 1);
    await dispute(piOf(id), 'charge.dispute.closed', 'won', 2);
    expect(feeRefunds()).toHaveLength(0);
    expect(await monthShare(db())).toMatchObject({ salesCents: 30_000, feeCents: 1200 });
  });
});

describe('no share where it isn’t taken', () => {
  it('example takes a Connect payment with zero application fee, no fee basis, and a stale checkout release', async () => {
    connectShop();
    setSiteKey('example');
    sqlite.exec(`UPDATE gift_card_settings SET enabled = 1, amounts = '[2500,5000]', other_min_cents = 1000, other_max_cents = 30000 WHERE id = 1`);
    const id = await sale(300);
    expect(intentSent(id).body).toMatchObject({ application_fee_amount: '0', 'metadata[publish_connect_seller]': 'seller-key' });
    expect(orderFee(id)).toMatchObject({ fee_month: null, fee_basis_cents: null, fee_cents: null });
    expect((await buyGift({ amountCents: 5000, buyerName: 'Avery Reed', buyerEmail: 'exempt@example.com', delivery: 'self' })).status).toBe(200);
    const giftSent = S.sent.find((s) => s.method === 'POST' && s.path === '/payment_intents' && s.body['metadata[giftPurchaseId]'])!;
    expect(giftSent.body.application_fee_amount).toBe('0');
    expect(rows('SELECT fee_basis_cents, fee_cents FROM gift_card_purchases')).toEqual([{ fee_basis_cents: null, fee_cents: null }]);
    sqlite.exec("UPDATE orders SET created_at = datetime('now', '-40 minutes')");
    expect(await endStaleCheckouts(db())).toMatchObject({ orders: 1 });
    expect(S.pis.get(piOf(id))?.status).toBe('canceled');
  });

  it('releases a example checkout interrupted before the Stripe account or intent was saved', async () => {
    connectShop();
    setSiteKey('example');
    const id = await sale(300);
    sqlite.exec(`UPDATE orders SET created_at = datetime('now', '-40 minutes'),
      stripe_account = NULL, stripe_payment_intent_id = NULL WHERE id = ${id}`);
    expect(orderFee(id).fee_basis_cents).toBeNull();
    expect(await endStaleCheckouts(db())).toMatchObject({ orders: 1 });
    expect(rows('SELECT status FROM orders WHERE id = ?', id)).toEqual([{ status: 'cancelled' }]);
  });

  it('skips old or other-account intents before applying the stale checkout batch limit', async () => {
    connectShop();
    setSiteKey('example');
    const older = await sale(100);
    const unknown = await sale(100);
    const due = await sale(100);
    sqlite.exec(`UPDATE orders SET created_at = datetime('now', '-40 minutes');
      UPDATE orders SET stripe_account = 'acct_OldShop:test' WHERE id = ${older};
      UPDATE orders SET stripe_account = NULL WHERE id = ${unknown};`);
    expect(await endStaleCheckouts(db(), { limit: 1 })).toMatchObject({ orders: 1 });
    expect(S.pis.get(piOf(due))?.status).toBe('canceled');
    expect(S.pis.get(piOf(older))?.status).toBe('requires_payment_method');
    expect(S.pis.get(piOf(unknown))?.status).toBe('requires_payment_method');
  });

  it('a site without Connect sends no application fee anywhere: orders, gift card sales, refunds', async () => {
    plainStripe();
    sqlite.exec(`UPDATE gift_card_settings SET enabled = 1, amounts = '[2500,5000]', other_min_cents = 1000, other_max_cents = 30000 WHERE id = 1`);
    const id = await sale(300);
    expect(intentSent(id).body).not.toHaveProperty('application_fee_amount');
    expect(orderFee(id)).toMatchObject({ fee_month: null, fee_basis_cents: null, fee_prior_cents: null, fee_cents: null });
    expect((await buyGift({ amountCents: 5000, buyerName: 'Avery Reed', buyerEmail: 'plain@example.com', delivery: 'self' })).status).toBe(200);
    const giftSent = S.sent.find((s) => s.method === 'POST' && s.path === '/payment_intents' && s.body['metadata[giftPurchaseId]'])!;
    expect(giftSent.body).not.toHaveProperty('application_fee_amount');
    expect(rows('SELECT fee_cents FROM gift_card_purchases')).toEqual([{ fee_cents: null }]);
    await pay(id);
    await refundOrder(db(), id, {});
    expect(S.sent.filter((s) => s.path === '/refunds' && s.method === 'POST').every((s) => !('refund_application_fee' in s.body))).toBe(true);
    expect(S.sent.some((s) => s.path.startsWith('/application_fees'))).toBe(false);
    expect(await page(id)).not.toContain('share of this sale');
    expect(await monthShare(db())).toMatchObject({ sales: 0, salesCents: 0, feeCents: 0 });
  });

  it('production with sandbox Connect keys: checkout stays closed as on master, no share, nothing sent to Stripe', async () => {
    connectShop();
    vi.stubEnv('SHOP_ENV', 'production');
    vi.stubEnv('NODE_ENV', 'production');
    expect(connectConfig()?.secretKey).toBeNull();
    expect(await saleShareMonth(db())).toBe('unavailable');
    const productId = await pieceFor(300);
    const res = await checkout({ items: [{ productId, qty: 1 }], fulfillment: 'pickup', customer: { name: 'Avery', email: 'prod@example.test' } });
    expect(res.status).toBe(503);
    expect(rows('SELECT COUNT(*) AS n FROM orders')).toEqual([{ n: 0 }]);
    expect(S.sent).toEqual([]);
  });

  it('classes, class passes and quotes carry no sales share on Connect', async () => {
    connectShop();
    await createPaymentIntent({ amountCents: 4500, metadata: { bookingId: '7' }, idempotencyKey: 'booking-7' });
    expect(S.sent.at(-1)!.body).toMatchObject({ amount: '4500', application_fee_amount: '0' });
    for (const f of ['lib/class-payments.ts', 'lib/class-pass-pay.ts', 'lib/quote-pay.ts']) {
      expect(readFileSync(path.join(process.cwd(), f), 'utf8')).not.toMatch(/applicationFeeCents/);
    }
  });
});
