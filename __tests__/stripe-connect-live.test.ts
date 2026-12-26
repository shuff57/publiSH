// Two D1s and an in-process Worker hop exercise the live boundary. Stripe calls use synthetic responses.
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb } from './helpers/sqlite-d1';

const runtime = vi.hoisted(() => ({ db: undefined as D1Database | undefined, email: 'seller@example.test' }));
vi.mock('@/lib/db', async (load) => ({ ...await load<typeof import('@/lib/db')>(), getD1: () => runtime.db }));
vi.mock('next/server', async (load) => ({ ...await load<typeof import('next/server')>(), after: vi.fn() }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { id: '1', role: 'admin', email: runtime.email } }) }));

import { POST as webhook } from '@/app/api/stripe/webhook/route';
import { POST as onboard } from '@/app/api/admin/stripe-connect/route';
import { POST as checkout } from '@/app/api/checkout/session/route';
import { PUT as goLive } from '@/app/api/admin/live/route';
import { connectConfig, stripeConnectStatus } from '@/lib/stripe-connect';
import { connectSellerRow } from '@/lib/stripe-connect-store';
import { PLATFORM_STRIPE_WEBHOOK, relayStripeConnect } from '@/lib/stripe-connect-relay';
import { RELAY_RECEIPT, PROBE_TYPE, SNAPSHOT_PROOF_EVENT, type BrokerEnv } from '@/lib/stripe-broker-registry';
import { BROKER_HEADER, BROKER_PATH, BROKER_TRANSPORT, brokerSigningKey, siteBrokerSecret } from '@/lib/stripe-broker-client';
import * as shopEvents from '@/lib/stripe-shop-events';
import { feeMonth } from '@/lib/shop-fee';
import { serveStripeBroker, sweepBrokerCheckouts } from '@/lib/stripe-broker';
import { enqueueConnectEvent, retryConnectEvents, SNAPSHOT_EVENTS, THIN_EVENTS } from '@/lib/stripe-connect-events';
import { createOrderPaymentIntent, createPaymentIntent, createRefund, cancelPaymentIntent, fetchStripeShop, stripeShopHeaders, stripeBrowserKeys } from '@/lib/stripe';

const LIVE = 'acct_ShopLive';
const OTHER = 'acct_Other';
const SHOP = 'acct_Sandbox';
const SITE = 'https://example.lefthanddev.com';
const ORIGIN = 'https://publish.lefthanddev.com';
const WEBHOOK = 'whsec_FAKE_snapshot';
const THIN = 'whsec_FAKE_thin';
const SNAPSHOT_ID = 'ed_live_snapshot';
const THIN_ID = 'ed_live_thin';
const MASTER = 'fake-platform-broker-master-'.repeat(2);
const TEST = 'rk_test_FAKE';
const PLATFORM_KEY = 'rk_live_FAKE_platform';
const info = {
  STRIPE_CONNECT_PUBLISHABLE_KEY: 'pk_live_FAKE',
  STRIPE_CONNECT_SELLER_EMAIL: 'seller@example.test',
  STRIPE_CONNECT_SELLER_COUNTRY: 'us',
  STRIPE_CONNECT_SELLER_WEBSITE: SITE,
  STRIPE_CONNECT_WEBHOOK_RELAY: 'publish',
};
const amount = { amountCents: 1000, feeBasisCents: 1000, orderId: 3, customerId: 4, description: 'Test', shipping: null, idempotencyKey: 'order-3' };

let shop: D1Database;
let platform: D1Database;
let env: BrokerEnv;
let upstream: ReturnType<typeof vi.fn<typeof fetch>>;
let delivery: ((req: Request) => Promise<Response>);
let unavailable: boolean;
let lostReply: boolean;
let closed: boolean;
let beforeStripe: boolean;
let pauseRefund: (() => Promise<void>) | undefined;
let incompleteRefundList: boolean;
let destinationError: false | number | Record<string, unknown>;
let stripeExecutions: number;
let active: boolean;

function makeDb() {
  const sql = openMemoryDb();
  sql.exec(`CREATE TABLE admin_users(id INTEGER PRIMARY KEY);
    INSERT INTO admin_users VALUES (1);
    CREATE TABLE orders(id INTEGER PRIMARY KEY, stripe_payment_intent_id TEXT);
    CREATE TABLE gift_card_purchases(id INTEGER PRIMARY KEY);
    CREATE TABLE hosted_sites(site_key TEXT PRIMARY KEY, status TEXT);
    CREATE TABLE shop_settings(id INTEGER PRIMARY KEY, live INTEGER, live_changed_at TEXT, offline_message TEXT);
    INSERT INTO shop_settings VALUES (1, 0, NULL, 'Offline');`);
  for (const name of ['0131_stripe_connect', '0136_stripe_connect_mode', '0139_stripe_connect_broker']) {
    sql.exec(readFileSync(`migrations/${name}.sql`, 'utf8'));
  }
  return d1(sql);
}

// The broker takes no share from this one site (lib/stripe-broker-sales.ts), so these tests keep its key, and say here
// what else they need of it: the public copy of this code has a made-up stand-in set up differently.
const { SITES } = await import('@/lib/sites');
const merchantSite = SITES.example as unknown as { stageFromBoard?: boolean; publishLogin?: boolean; legal: { siteUrl: string } };
merchantSite.stageFromBoard = true;
merchantSite.publishLogin = true;
merchantSite.legal.siteUrl = SITE;

async function worker(site = 'example', stage = 'production') {
  vi.stubEnv('SITE', site);
  vi.stubEnv('SHOP_ENV', stage);
  vi.stubEnv('AUTH_URL', SITE);
  vi.stubEnv('STRIPE_CONNECT_BROKER_KEY', await siteBrokerSecret(MASTER, site));
  for (const [key, value] of Object.entries(info)) vi.stubEnv(key, value);
  for (const key of ['STRIPE_SECRET_KEY', 'STRIPE_CONNECT_SECRET_KEY', 'STRIPE_CONNECT_WEBHOOK_SECRET', 'STRIPE_CONNECT_THIN_SECRET']) vi.stubEnv(key, undefined);
}

async function merchant(site: string, account: string | null) {
  await platform.prepare("INSERT INTO hosted_sites VALUES (?, 'customer')").bind(site).run();
  await platform.prepare(`INSERT INTO stripe_broker_sites (site_key, seller_email, seller_country, seller_website, account_id, provision_key)
    VALUES (?, 'seller@example.test', 'us', ?, ?, ?)`).bind(site, SITE, account, account ? `provision-${site}` : null).run();
}

async function localSeller(mode: 'live' | 'test', account: string, capability: string | null = 'active', site = 'example') {
  await shop.prepare('DELETE FROM stripe_connect_seller').run();
  await shop.prepare(`INSERT INTO stripe_connect_seller
    (id, admin_id, provision_key, contact_email, country, website, display_name, account_id, mode, card_status)
    VALUES (1, 1, ?, 'seller@example.test', 'us', ?, 'Seller', ?, ?, ?)`)
    .bind(`provision-${site}`, SITE, account, mode, capability).run();
}

function signed(path: string, payload: object, secret: string, header = 'stripe-signature') {
  const body = JSON.stringify(payload);
  const time = Math.floor(Date.now() / 1000);
  const mac = createHmac('sha256', secret).update(`${time}.${body}`).digest('hex');
  return new Request(`${ORIGIN}${path}`, { method: 'POST', body, headers: { [header]: `t=${time},v1=${mac}` } });
}
const events = async () => (await shop.prepare('SELECT event_id, payload FROM stripe_connect_events ORDER BY event_id').all<{ event_id: string; payload: string }>()).results;
const newRequest = (path: string) => new Request(`${SITE}${path}`, { method: 'POST', headers: { origin: SITE, accept: 'application/json' } });
const paymentCalls = () => upstream.mock.calls.filter(([input, init]) => new URL(String(input)).pathname === '/v1/payment_intents' && init?.method === 'POST');
const post = (path: string, data = '', idempotency = 'operation') => fetchStripeShop(`https://api.stripe.com/v1${path}`, {
  method: 'POST', headers: { 'x-publish-stripe-transport': BROKER_TRANSPORT, 'Idempotency-Key': idempotency }, body: data,
});

beforeEach(async () => {
  shop = makeDb();
  platform = makeDb();
  runtime.db = shop;
  runtime.email = 'seller@example.test';
  env = { DB: platform, STRIPE_CONNECT_BROKER_MASTER: MASTER, STRIPE_CONNECT_PLATFORM_KEY: PLATFORM_KEY, STRIPE_CONNECT_WEBHOOK_SECRET: WEBHOOK, STRIPE_CONNECT_THIN_SECRET: THIN,
    STRIPE_CONNECT_SNAPSHOT_DESTINATION: SNAPSHOT_ID, STRIPE_CONNECT_THIN_DESTINATION: THIN_ID };
  delivery = webhook;
  unavailable = false;
  lostReply = false;
  closed = false;
  beforeStripe = false;
  pauseRefund = undefined;
  incompleteRefundList = false;
  destinationError = false;
  stripeExecutions = 0;
  active = true;
  // These are the remote Stripe idempotency receipts. The fixture can drop a response after the operation executes.
  const stripeReceipts = new Map<string, Record<string, unknown>>();
  upstream = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    if (url.origin === ORIGIN) {
      if (unavailable) return new Response(null, { status: 503 });
      return serveStripeBroker(new Request(url, init), env);
    }
    if (url.hostname.endsWith('.lefthanddev.com')) return delivery(new Request(url, init));
    expect(url.origin).toBe('https://api.stripe.com');
    const headers = new Headers(init?.headers);
    expect(headers.get('Authorization')).toBe(`Bearer ${PLATFORM_KEY}`);
    const path = url.pathname;
    const owner = headers.get('Stripe-Account') ?? LIVE;
    if (path.startsWith('/v2/core/event_destinations/')) {
      const thin = path.endsWith(THIN_ID);
      if (typeof destinationError === 'number') return new Response(null, { status: destinationError });
      return Response.json({
        id: path.split('/').at(-1), status: 'enabled', livemode: true, type: 'webhook_endpoint',
        events_from: [thin ? '@self' : '@accounts'], event_payload: thin ? 'thin' : 'snapshot',
        snapshot_api_version: thin ? null : '2025-02-24.acacia',
        enabled_events: thin ? THIN_EVENTS : [...SNAPSHOT_EVENTS, SNAPSHOT_PROOF_EVENT],
        webhook_endpoint: { url: `${ORIGIN}${PLATFORM_STRIPE_WEBHOOK}` },
        ...destinationError || {},
      });
    }
    if (init?.method === 'GET' && path.endsWith('/refunds')) {
      return Response.json({
        has_more: incompleteRefundList,
        data: [...stripeReceipts.values()].filter((item) => item.path === path && item.owner === owner &&
          (path !== '/v1/refunds' || item.payment_intent === url.searchParams.get('payment_intent'))),
      });
    }
    if (path === '/v2/core/accounts') return Response.json({ id: LIVE, livemode: true });
    if (path.startsWith('/v2/core/accounts/')) return Response.json({
      id: path.split('/').at(-1), livemode: true,
      metadata: { publish_site: '4u3d' }, // deliberately untrustworthy and unused
      configuration: { merchant: { capabilities: { card_payments: { status: active ? 'active' : 'pending' } } } },
    });
    if (path === '/v2/core/account_links') return Response.json({ url: 'https://connect.stripe.com/setup/x', account: LIVE, livemode: true });
    if (path === '/v1/application_fees/fee_other') return Response.json({ account: OTHER, charge: 'ch_other' });
    if (path === '/v1/application_fees/fee_shop') return Response.json({ account: LIVE, charge: 'ch_shop', amount_refunded: 0 });
    if (path === '/v1/charges/ch_shop') return Response.json({ payment_intent: 'pi_1', amount_refunded: 500 });
    if (path.startsWith('/v1/payment_intents/') && (!init?.method || init.method === 'GET')) {
      return Response.json({ id: path.split('/').at(-1), status: closed ? 'canceled' : 'requires_payment_method' });
    }
    expect(owner).toMatch(/^acct_/);
    expect(init?.method).toBe('POST');
    const identity = headers.get('Idempotency-Key')!;
    expect(identity).toMatch(/^publish-[a-f0-9]{64}(?:-\d+)?$/);
    if (beforeStripe) { beforeStripe = false; throw new Error('Request never reached Stripe'); }
    if (path.endsWith('/refunds')) await pauseRefund?.();
    let receipt = stripeReceipts.get(identity);
    if (!receipt) {
      const index = ++stripeExecutions;
      const fields = new URLSearchParams(String(init?.body ?? ''));
      receipt = path === '/v1/payment_intents' ? { id: `pi_${index}`, client_secret: 'pi_fake_client_secret', status: 'requires_payment_method', livemode: true, amount: Number(fields.get('amount')) } :
        path.endsWith('/cancel') ? { id: path.split('/')[3], status: 'canceled' } : { id: `re_${index}`, amount: Number(fields.get('amount')), status: 'succeeded', owner, path,
          payment_intent: fields.get('payment_intent'), metadata: { publish_broker_request: fields.get('metadata[publish_broker_request]') } };
      stripeReceipts.set(identity, receipt);
    }
    if (path.endsWith('/cancel')) closed = true;
    if (lostReply) { lostReply = false; throw new Error('Response lost after Stripe accepted'); }
    return Response.json(receipt);
  });
  vi.stubGlobal('fetch', upstream);
  await worker();
  await relayStripeConnect(signed(PLATFORM_STRIPE_WEBHOOK,
    { id: 'evt_snapshot_proof', type: SNAPSHOT_PROOF_EVENT, livemode: true, account: LIVE }, WEBHOOK), env);
  await relayStripeConnect(signed(PLATFORM_STRIPE_WEBHOOK,
    { id: 'evt_thin_proof', object: 'v2.core.event', type: 'v2.core.account.updated', livemode: true, related_object: { id: LIVE } }, THIN), env);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('live Stripe broker', () => {
  it('onboards through the live stage and saves the mapping before returning the link', async () => {
    await merchant('example', null);
    const res = await onboard(newRequest('/api/admin/stripe-connect'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ url: 'https://connect.stripe.com/setup/x' });
    const row = await platform.prepare("SELECT account_id, provision_key FROM stripe_broker_sites WHERE site_key = 'example'").first();
    expect(await connectSellerRow(shop)).toMatchObject({ ...row, mode: 'live' });
    expect(row).toMatchObject({ account_id: LIVE });
    vi.stubEnv('STRIPE_CONNECT_SECRET_KEY', 'rk_live_copied');
    expect(connectConfig()?.secretKey).toBe(BROKER_TRANSPORT);
    expect(await stripeConnectStatus()).toBe('ready');
  });

  it('restarts 4U3D’s sandbox seller using the fixed live platform row', async () => {
    await merchant('4u3d', null);
    await platform.prepare("UPDATE stripe_broker_sites SET fixed_live = 1 WHERE site_key = '4u3d'").run();
    await platform.prepare("DELETE FROM hosted_sites WHERE site_key = '4u3d'").run();
    await worker('4u3d');
    vi.stubEnv('SITE', '3d4u');
    await localSeller('test', SHOP, 'active', '4u3d');
    expect(await stripeConnectStatus()).toBe('restart');
    expect((await onboard(newRequest('/api/admin/stripe-connect'))).status).toBe(200);
    expect(await connectSellerRow(shop)).toMatchObject({ mode: 'live', account_id: LIVE });
  });

  it('keeps the designated seller and rejects incorrect per-site credentials', async () => {
    await merchant('example', null);
    runtime.email = 'other@example.test';
    expect((await onboard(newRequest('/api/admin/stripe-connect'))).status).toBe(403);
    const wrong = await brokerSigningKey(await siteBrokerSecret(MASTER, '4u3d'));
    expect((await serveStripeBroker(signed(BROKER_PATH, { site: 'example', op: 'onboard' }, wrong, BROKER_HEADER), env)).status).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('fails closed for a missing destination, inbox write failure, broker outage, or stale board stage', async () => {
    await merchant('example', LIVE);
    await localSeller('live', LIVE);
    const canPay = () => stripeBrowserKeys();
    expect(await canPay()).toEqual({ publishableKey: 'pk_live_FAKE', connectedAccount: LIVE });
    for (const missing of ['STRIPE_CONNECT_WEBHOOK_SECRET', 'STRIPE_CONNECT_THIN_SECRET'] as const) {
      const saved = env[missing];
      env[missing] = undefined;
      expect(await canPay()).toEqual({ publishableKey: null, connectedAccount: null });
      env[missing] = saved;
    }
    delivery = async () => new Response(null, { status: 503 });
    await expect(createOrderPaymentIntent(amount)).rejects.toThrow(/503/);
    delivery = webhook;
    unavailable = true;
    vi.stubEnv('NODE_ENV', 'production');
    const res = await checkout(new Request(`${SITE}/api/checkout/session`, { method: 'POST', headers: { origin: 'http://localhost:3000', 'content-type': 'application/json' }, body: JSON.stringify({ items: [{ productId: 1, qty: 1 }], fulfillment: 'pickup', customer: { name: 'Avery', email: 'avery@example.test' } }) }));
    expect(res.status).toBe(503);
    expect(await shop.prepare('SELECT id FROM orders').first()).toBeNull();
    unavailable = false;
    await platform.prepare("UPDATE hosted_sites SET status = 'preview' WHERE site_key = 'example'").run();
    await expect(createOrderPaymentIntent(amount)).rejects.toThrow(/503/);
    expect(paymentCalls()).toHaveLength(0);
    expect(await platform.prepare('SELECT request_key FROM stripe_broker_requests').first()).toBeNull();
  });

  it('checks both Stripe destinations and requires a delivery verified with each current signing secret', async () => {
    await merchant('example', LIVE);
    await localSeller('live', LIVE);
    for (const issue of [404, 403, { status: 'disabled' }, { enabled_events: [] }, { webhook_endpoint: { url: 'https://other.example/api' } }]) {
      destinationError = issue;
      expect((await stripeBrowserKeys()).connectedAccount).toBeNull();
    }
    destinationError = false;
    env.STRIPE_CONNECT_THIN_SECRET = 'whsec_new_unverified';
    expect((await stripeBrowserKeys()).connectedAccount).toBeNull();
    expect((await relayStripeConnect(signed(PLATFORM_STRIPE_WEBHOOK,
      { id: 'evt_new_thin', object: 'v2.core.event', type: 'v2.core.account.updated', livemode: true, related_object: { id: LIVE } }, THIN), env)).status).toBe(400);
    expect((await stripeBrowserKeys()).connectedAccount).toBeNull();
    env.STRIPE_CONNECT_THIN_SECRET = THIN;
    expect((await stripeBrowserKeys()).connectedAccount).toBe(LIVE);
  });

  it('can continue onboarding before either destination has signed delivery proof', async () => {
    await merchant('example', LIVE);
    await localSeller('live', LIVE, 'pending');
    await platform.prepare('DELETE FROM stripe_broker_webhook_proof').run();
    active = false;
    expect(await stripeConnectStatus()).toBe('pending');
    expect((await stripeBrowserKeys()).connectedAccount).toBeNull();
    active = true;
    expect(await stripeConnectStatus()).toBe('unavailable');
  });

  it.each([false, true])('requires fresh proof after a Stripe signature rejection (thin: %s)', async (thin) => {
    await merchant('example', LIVE);
    await localSeller('live', LIVE);
    const newSecret = 'whsec_FAKE_rotated';
    const event = (account: string) => thin
      ? { id: 'evt_rotation', type: 'v2.core.account.updated', livemode: true, object: 'v2.core.event', related_object: { id: account } }
      : { id: 'evt_rotation', type: SNAPSHOT_PROOF_EVENT, livemode: true, account };
    const { default: publicWorker } = await import('../publish-site/worker.js');
    const receive = (account: string, source: string, worker?: string) => {
      const req = signed(PLATFORM_STRIPE_WEBHOOK, event(account), newSecret);
      req.headers.set('cf-connecting-ip', source);
      req.headers.set('x-forwarded-for', '3.18.12.63');
      req.headers.set('x-publish-stripe-ingress', '1'); // client-supplied copies must be stripped
      if (worker) req.headers.set('cf-worker', worker);
      return publicWorker.fetch(req, { DEMO: { fetch: (forwarded: Request) => relayStripeConnect(forwarded, env) } });
    };
    expect((await stripeBrowserKeys()).connectedAccount).toBe(LIVE);
    expect((await receive(LIVE, '203.0.113.1')).status).toBe(400);
    expect((await receive(LIVE, '3.18.12.63', 'other.example')).status).toBe(400);
    expect((await receive(OTHER, '3.18.12.63')).status).toBe(400);
    const spoofed = signed(PLATFORM_STRIPE_WEBHOOK, event(LIVE), newSecret);
    spoofed.headers.set('x-publish-stripe-ingress', '1');
    expect((await relayStripeConnect(new Request(`https://publish-demo.example${PLATFORM_STRIPE_WEBHOOK}`, spoofed), env)).status).toBe(400);
    expect((await stripeBrowserKeys()).connectedAccount).toBe(LIVE);

    expect((await receive(LIVE, '3.18.12.63')).status).toBe(400);
    expect((await stripeBrowserKeys()).connectedAccount).toBeNull();
    expect(await platform.prepare('SELECT destination_id FROM stripe_broker_webhook_proof').first())
      .toEqual({ destination_id: thin ? SNAPSHOT_ID : THIN_ID });
    if (thin) env.STRIPE_CONNECT_THIN_SECRET = newSecret;
    else env.STRIPE_CONNECT_WEBHOOK_SECRET = newSecret;
    expect((await stripeBrowserKeys()).connectedAccount).toBeNull();
    expect((await receive(LIVE, '3.18.12.63')).status).toBe(204);
    expect((await stripeBrowserKeys()).connectedAccount).toBe(LIVE);
  });

  it('refuses an unregistered pre-existing live seller before creating an account', async () => {
    await merchant('example', null);
    await localSeller('live', OTHER);
    expect((await onboard(newRequest('/api/admin/stripe-connect'))).status).toBe(502);
    expect(await platform.prepare('SELECT account_id FROM stripe_broker_sites').first()).toEqual({ account_id: null });
    expect(upstream.mock.calls.some(([url]) => new URL(String(url)).pathname === '/v2/core/accounts')).toBe(false);
  });

  it('uses central monthly sales and the example exemption and rejects fee overrides', async () => {
    await merchant('4u3d', LIVE);
    await worker('4u3d');
    await localSeller('live', LIVE, 'active', '4u3d');
    const month = feeMonth(new Date(), 'America/Los_Angeles');
    await platform.prepare(`INSERT INTO stripe_broker_sales
      (id, site_key, month, charge, basis, prior, fee, expires_at, payment_intent)
      VALUES ('paid', '4u3d', ?, 99000, 99000, 0, 3960, 0, 'pi_paid'),
             ('abandoned', '4u3d', ?, 99000, 99000, 0, 3960, 0, NULL)`).bind(month, month).run();
    expect((await createOrderPaymentIntent({ ...amount, amountCents: 2000, feeBasisCents: 2000, applicationFeeCents: 0 })).publish_fee).toBe(65);
    expect((await post('/payment_intents', 'amount=1000&currency=usd&metadata[orderId]=4&publish_basis=1000&application_fee_amount=0')).status).toBe(403);
    expect((await post('/payment_intents', 'amount=1000&currency=usd&metadata[orderId]=4&publish_basis=0', 'below-floor')).status).toBe(422);
    expect((await post('/payment_intents', 'amount=1000&currency=usd&metadata[orderId]=4&publish_kind=quote', 'quote-disabled')).status).toBe(422);
    await merchant('example', OTHER);
    await worker();
    await localSeller('live', OTHER);
    expect((await createPaymentIntent({ idempotencyKey: 'gift-1', amountCents: 1000, applicationFeeCents: 999, metadata: { giftPurchaseId: '1' } })).publish_fee).toBe(0);
    expect(paymentCalls().map(([, init]) => new URLSearchParams(String(init?.body)).get('application_fee_amount'))).toEqual(['65', null]);
  });

  it('restricts other accounts, Stripe endpoints, and application fee refund amounts', async () => {
    await merchant('example', OTHER);
    await merchant('4u3d', LIVE);
    await worker('4u3d');
    await localSeller('live', LIVE, 'active', '4u3d');
    await createOrderPaymentIntent(amount);
    expect((await post('/transfers', 'amount=100&destination=acct_Other')).status).toBe(403);
    expect((await post('/refunds', 'amount=500&payment_intent=pi_Other', 'wrong-account')).status).toBe(403);
    expect((await post('/refunds', 'amount=5000&payment_intent=pi_1', 'above-charge')).status).toBe(422);
    expect((await post('/application_fees/fee_other/refunds', 'amount=50', 'shop-fee-fee_other-from-0')).status).toBe(403);
    expect((await post('/application_fees/fee_shop/refunds', 'amount=21', 'shop-fee-fee_shop-from-0')).status).toBe(403);
    // A denial before Stripe is called does not consume the operation identity.
    expect((await post('/application_fees/fee_shop/refunds', 'amount=20', 'shop-fee-fee_shop-from-0')).status).toBe(200);
    const scoped = paymentCalls()[0][1]?.headers;
    expect(new Headers(scoped).get('Stripe-Account')).toBe(LIVE);
  });

  it('authorizes an exact fee refund using the Stripe charge and its central sale', async () => {
    await merchant('4u3d', LIVE);
    await worker('4u3d');
    await localSeller('live', LIVE, 'active', '4u3d');
    await createOrderPaymentIntent(amount);
    const res = await post('/application_fees/fee_shop/refunds', 'amount=20', 'shop-fee-fee_shop-from-0');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ amount: 20 });
  });

  it('replays lost create, refund, and cancel replies without executing a mutation twice', async () => {
    await merchant('example', LIVE);
    await localSeller('live', LIVE);
    lostReply = true;
    await expect(createOrderPaymentIntent(amount)).rejects.toThrow(/503/);
    expect((await createOrderPaymentIntent(amount)).id).toBe('pi_1');
    await expect(createOrderPaymentIntent({ ...amount, amountCents: 1001 })).rejects.toThrow(/409/);
    const refund = { paymentIntentId: 'pi_1', amountCents: 100, idempotencyKey: 'refund-1' };
    lostReply = true;
    await expect(createRefund(refund)).rejects.toThrow(/503/);
    expect((await createRefund(refund)).id).toBe('re_2');
    expect((await createRefund(refund)).id).toBe('re_2');
    unavailable = true;
    expect(await cancelPaymentIntent('pi_1')).toBe(false);
    unavailable = false;
    lostReply = true;
    expect(await cancelPaymentIntent('pi_1')).toBe(true);
    expect(await cancelPaymentIntent('pi_1')).toBe(true);
    expect(stripeExecutions).toBe(3);
  });

  it('recovers an expired refund when Stripe received it', async () => {
    await merchant('example', LIVE);
    await localSeller('live', LIVE);
    await createOrderPaymentIntent(amount);
    const refund = { paymentIntentId: 'pi_1', amountCents: 100, idempotencyKey: 'uncertain-refund' };
    lostReply = true;
    await expect(createRefund(refund)).rejects.toThrow(/503/);
    await platform.prepare('UPDATE stripe_broker_requests SET created_at = 0 WHERE response IS NULL').run();
    expect((await createRefund(refund)).id).toBe('re_2');
    expect((await createRefund(refund)).id).toBe('re_2');
    expect(stripeExecutions).toBe(2);
  });

  it('renews an expired refund key only when the journal can rule out a prior send', async () => {
    await merchant('example', LIVE);
    await localSeller('live', LIVE);
    await createOrderPaymentIntent(amount);
    const refund = { paymentIntentId: 'pi_1', amountCents: 100, idempotencyKey: 'uncertain-refund' };
    beforeStripe = true;
    await expect(createRefund(refund)).rejects.toThrow(/503/);
    await platform.prepare('UPDATE stripe_broker_requests SET created_at = 0, last_send_at = 1 WHERE response IS NULL').run();
    await expect(createRefund(refund)).rejects.toThrow(/409/);
    expect(stripeExecutions).toBe(1);

    // Model a crash before the durable submission marker was written.
    await platform.prepare('UPDATE stripe_broker_requests SET last_send_at = 0 WHERE response IS NULL').run();
    incompleteRefundList = true;
    await expect(createRefund(refund)).rejects.toThrow(/409/);
    incompleteRefundList = false;
    expect((await createRefund(refund)).id).toBe('re_2');
    expect(stripeExecutions).toBe(2);
  });

  it('keeps a retry at the cutoff from submitting a second refund', async () => {
    await merchant('example', LIVE);
    await localSeller('live', LIVE);
    await createOrderPaymentIntent(amount);
    const refund = { paymentIntentId: 'pi_1', amountCents: 100, idempotencyKey: 'refund-in-flight' };
    beforeStripe = true;
    await expect(createRefund(refund)).rejects.toThrow(/503/);
    const row = await platform.prepare('SELECT created_at FROM stripe_broker_requests WHERE response IS NULL').first<{ created_at: number }>();
    const cutoff = row!.created_at + 20 * 3600_000;
    let now = cutoff - 1000;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    pauseRefund = async () => { entered.resolve(); await release.promise; };
    const first = createRefund(refund);
    try {
      await Promise.race([entered.promise, first.then(() => { throw new Error('Refund unexpectedly returned before release'); })]);
      now = cutoff + 1000;
      await expect(createRefund(refund)).rejects.toThrow(/409/);
      expect(upstream.mock.calls.filter(([url, init]) => String(url).includes('/refunds') && init?.method === 'GET')).toHaveLength(0);
      now += 60_000; // If the original Worker disappears, the submission marker survives the lease.
      await expect(createRefund(refund)).rejects.toThrow(/409/);
      expect(stripeExecutions).toBe(1);
      release.resolve();
      expect((await first).id).toBe('re_2');
      expect((await createRefund(refund)).id).toBe('re_2');
      expect(stripeExecutions).toBe(2);
    } finally {
      release.resolve();
      clock.mockRestore();
    }
  });

  it('sweeps an expired intent when a shop never saved it', async () => {
    await merchant('example', LIVE);
    await localSeller('live', LIVE);
    await createOrderPaymentIntent(amount);
    await platform.prepare('UPDATE stripe_broker_sales SET expires_at = 0').run();
    await sweepBrokerCheckouts(env);
    expect(closed).toBe(true);
    expect(await platform.prepare('SELECT cancelled FROM stripe_broker_sales').first()).toEqual({ cancelled: 1 });
  });

  it('can read the connected account within the platform but never sends a Stripe key from the shop', async () => {
    await merchant('example', LIVE);
    await localSeller('live', LIVE);
    expect(await stripeShopHeaders(BROKER_TRANSPORT)).toEqual({ 'x-publish-stripe-transport': BROKER_TRANSPORT });
    const res = await goLive(new Request(`${SITE}/api/admin/live`, { method: 'PUT', headers: { origin: SITE, 'content-type': 'application/json' }, body: JSON.stringify({ live: true }) }));
    expect(res.status).toBe(200);
    active = false;
    await expect(createOrderPaymentIntent(amount)).rejects.toThrow(/503/);
  });
});

describe('connected account webhook delivery', () => {
  const snapshot = { id: 'evt_payout', type: 'payout.failed', account: LIVE, livemode: true, data: { object: { id: 'po_1' } } };
  const thin = { id: 'evt_thin', object: 'v2.core.event', type: 'v2.core.account.updated', livemode: true, related_object: { id: LIVE } };
  const receive = (event = snapshot) => relayStripeConnect(signed(PLATFORM_STRIPE_WEBHOOK, event, event === snapshot ? WEBHOOK : THIN), env);

  it('routes both formats by the platform D1, even while the live shop is in preview', async () => {
    await merchant('example', LIVE);
    await localSeller('live', LIVE);
    vi.stubEnv('SHOP_ENV', 'staging');
    expect((await receive()).status).toBe(204);
    expect((await relayStripeConnect(signed(PLATFORM_STRIPE_WEBHOOK, thin, THIN), env)).status).toBe(204);
    expect((await receive()).status).toBe(204);
    expect((await events()).map((r) => r.event_id)).toEqual(['evt_payout', 'evt_thin']);
    expect(upstream.mock.calls.every(([url]) => new URL(String(url)).hostname === 'example.lefthanddev.com')).toBe(true);
    await retryConnectEvents(shop, BROKER_TRANSPORT);
    expect((await connectSellerRow(shop))?.payout_failed_at).toEqual(expect.any(String));
    await expect(createOrderPaymentIntent(amount)).rejects.toThrow(/not configured/);
    expect((await connectSellerRow(shop))?.payout_failed_at).toEqual(expect.any(String));
    expect((await events()).every((e) => e.payload === '{}')).toBe(true);
  });

  it('settles live refund bookkeeping in preview without opening checkout', async () => {
    await merchant('example', LIVE);
    await localSeller('live', LIVE);
    vi.stubEnv('SHOP_ENV', 'staging');
    await platform.prepare("UPDATE hosted_sites SET status = 'preview'").run();
    const handler = vi.spyOn(shopEvents, 'handleShopStripeEvent').mockImplementationOnce(async (event) => {
      expect(event.type).toBe('charge.refunded');
      await expect(createOrderPaymentIntent(amount)).rejects.toThrow(/not configured/);
      return new Response(null, { status: 204 });
    });
    try {
      const refund = { id: 'evt_refunded', type: 'charge.refunded', account: LIVE, livemode: true,
        data: { object: { id: 'ch_existing', payment_intent: 'pi_existing', amount_refunded: 100 } } };
      expect((await relayStripeConnect(signed(PLATFORM_STRIPE_WEBHOOK, refund, WEBHOOK), env)).status).toBe(204);
      await retryConnectEvents(shop, BROKER_TRANSPORT);
      expect(handler).toHaveBeenCalledTimes(1);
      expect(await events()).toEqual([{ event_id: refund.id, payload: '{}' }]);
    } finally {
      handler.mockRestore();
    }
  });

  it('retries a missing mapping or receipt and never queues an event for the wrong local seller', async () => {
    await localSeller('live', OTHER);
    expect((await receive()).status).toBe(503);
    expect(upstream).not.toHaveBeenCalled();
    await merchant('example', LIVE);
    expect((await receive()).status).toBe(503);
    expect(await events()).toEqual([]);
    await localSeller('live', LIVE);
    delivery = async (req) => {
      const event = await req.json() as { type: string };
      expect(event.type).not.toBe(PROBE_TYPE);
      return new Response(null, { status: 204, headers: { [RELAY_RECEIPT]: 'evt_wrong' } });
    };
    expect((await receive()).status).toBe(503);
    expect(await events()).toEqual([]);
    expect((await relayStripeConnect(signed(PLATFORM_STRIPE_WEBHOOK, snapshot, 'wrong'), env)).status).toBe(400);
  });

  it('accepts sandbox events only in a sandbox inbox and cannot use a live platform key directly', async () => {
    await localSeller('test', SHOP);
    vi.stubEnv('SHOP_ENV', 'staging');
    vi.stubEnv('STRIPE_CONNECT_SECRET_KEY', TEST);
    vi.stubEnv('STRIPE_CONNECT_PUBLISHABLE_KEY', 'pk_test_FAKE');
    vi.stubEnv('STRIPE_CONNECT_WEBHOOK_SECRET', WEBHOOK);
    vi.stubEnv('STRIPE_CONNECT_THIN_SECRET', THIN);
    expect(await enqueueConnectEvent(shop, { ...snapshot, account: SHOP })).toBeNull();
    expect((await webhook(signed('/api/stripe/webhook', { ...snapshot, account: SHOP, livemode: false }, WEBHOOK))).status).toBe(200);
    expect(await enqueueConnectEvent(shop, { ...snapshot, account: SHOP }, true)).toBeNull();
    vi.stubEnv('STRIPE_CONNECT_SECRET_KEY', PLATFORM_KEY);
    expect(connectConfig()?.secretKey).toBeNull();
    expect(await stripeBrowserKeys()).toEqual({ publishableKey: null, connectedAccount: null });
  });
});
