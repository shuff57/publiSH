import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb } from './helpers/sqlite-d1';

const runtime = vi.hoisted(() => ({ db: undefined as D1Database | undefined }));
vi.mock('@/lib/db', async (load) => ({
  ...await load<typeof import('@/lib/db')>(),
  getD1: () => runtime.db,
}));
vi.mock('next/server', async (load) => ({ ...await load<typeof import('next/server')>(), after: vi.fn() }));

import { POST as webhook } from '@/app/api/stripe/webhook/route';
import { stripeOnboardingResponse } from '@/app/api/admin/stripe-connect/redirect';
import { connectConfig, getOrCreateConnectSeller, stripeOnboardingLink } from '@/lib/stripe-connect';
import { processConnectEvent } from '@/lib/stripe-connect-events';
import { createOrderPaymentIntent, createRefund, getStripeEnv, lookupPaymentIntent, stripeAccount } from '@/lib/stripe';

const SHOP = 'acct_4U3DTest';
const OTHER = 'acct_OtherShop';
const KEY = 'rk_test_platform';
const WEBHOOK = 'whsec_connect';
const THIN = 'whsec_thin';
const SITE = 'https://shop.example.com';
const amount = { amountCents: 1000, orderId: 3, customerId: 4, description: 'Test', shipping: null, idempotencyKey: 'order-3' };
let db: D1Database;

beforeEach(async () => {
  vi.stubEnv('SHOP_ENV', 'staging');
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_legacy');
  vi.stubEnv('STRIPE_CONNECT_SECRET_KEY', KEY);
  vi.stubEnv('STRIPE_CONNECT_PUBLISHABLE_KEY', 'pk_test_platform');
  vi.stubEnv('STRIPE_CONNECT_WEBHOOK_SECRET', WEBHOOK);
  vi.stubEnv('STRIPE_CONNECT_THIN_SECRET', THIN);
  vi.stubEnv('STRIPE_CONNECT_SELLER_EMAIL', 'seller@example.test');
  vi.stubEnv('STRIPE_CONNECT_SELLER_COUNTRY', 'us');
  vi.stubEnv('STRIPE_CONNECT_SELLER_WEBSITE', SITE);
  const sql = openMemoryDb();
  sql.exec("CREATE TABLE admin_users(id INTEGER PRIMARY KEY); INSERT INTO admin_users VALUES (1); CREATE TABLE orders(id INTEGER PRIMARY KEY, stripe_payment_intent_id TEXT);");
  sql.exec(readFileSync('migrations/0131_stripe_connect.sql', 'utf8'));
  sql.exec(readFileSync('migrations/0136_stripe_connect_mode.sql', 'utf8'));
  db = d1(sql);
  runtime.db = db;
  await db.prepare(`INSERT INTO stripe_connect_seller
    (id, admin_id, provision_key, contact_email, country, website, display_name, account_id)
    VALUES (1, 1, 'seller-key', 'seller@example.test', 'us', ?, 'Test shop', ?)`).bind(SITE, SHOP).run();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function mockStripe(status = 'active') {
  const send = vi.fn<typeof fetch>().mockImplementation(async (input) => {
    const url = new URL(String(input));
    if (url.pathname.startsWith('/v2/core/accounts/')) return Response.json({
      id: SHOP, livemode: false, configuration: { merchant: { capabilities: { card_payments: { status } } } },
    });
    return Response.json({ id: 'pi_shop' });
  });
  vi.stubGlobal('fetch', send);
  return send;
}

describe('Stripe Connect direct charges', () => {
  it('checks v2 capability and scopes checkout, lookups and explicit-key refunds', async () => {
    const send = mockStripe();
    await createOrderPaymentIntent(amount);
    await lookupPaymentIntent('pi_shop', KEY);
    await createRefund({ paymentIntentId: 'pi_shop', amountCents: 1000, idempotencyKey: 'test-refund', secretKey: KEY });
    expect(await stripeAccount()).toBe(`${SHOP}:test`);

    const calls = send.mock.calls.map(([url, init]) => ({ path: new URL(String(url)).pathname, body: init?.body, headers: new Headers(init?.headers) }));
    expect(calls.map(c => [c.path, c.headers.get('Stripe-Account')])).toEqual([
      [`/v2/core/accounts/${SHOP}`, null], ['/v1/payment_intents', SHOP], ['/v1/payment_intents/pi_shop', SHOP], ['/v1/refunds', SHOP],
    ]);
    expect(new URLSearchParams(String(calls[1].body)).get('application_fee_amount')).toBe('0');
    expect(new URLSearchParams(String(calls[1].body)).get('metadata[publish_connect_seller]')).toBe('seller-key');
    expect(calls[1].headers.get('Idempotency-Key')).toBe('order-3');
  });

  it('refuses an inactive capability even if the browser returned from onboarding', async () => {
    const send = mockStripe('pending');
    await expect(createOrderPaymentIntent(amount)).rejects.toThrow(/complete Stripe onboarding/);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('rejects a live or partial Connect configuration and never falls back to legacy keys', () => {
    vi.stubEnv('STRIPE_CONNECT_SECRET_KEY', 'rk_live_platform');
    expect(getStripeEnv()).toMatchObject({ secretKey: null, connectConfigured: true });
    vi.stubEnv('STRIPE_CONNECT_SECRET_KEY', KEY);
    vi.stubEnv('SHOP_ENV', 'production');
    expect(getStripeEnv()).toMatchObject({ secretKey: null, publishableKey: null, webhookSecret: null, connectConfigured: true });
    expect(connectConfig()?.thinSecret).toBeNull();
  });
});

describe('Stripe Connect onboarding', () => {
  it('creates exactly one merchant and customer account for the stored seller and uses a durable idempotency key', async () => {
    await db.prepare('DELETE FROM stripe_connect_seller').run();
    const send = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({ id: SHOP, livemode: false }));
    vi.stubGlobal('fetch', send);
    const seller = { adminId: 1, email: 'seller@example.test', name: 'Test shop' };
    expect((await getOrCreateConnectSeller(db, seller)).account_id).toBe(SHOP);
    expect((await getOrCreateConnectSeller(db, seller)).account_id).toBe(SHOP);
    expect(send).toHaveBeenCalledTimes(1);
    const [url, init] = send.mock.calls[0];
    expect(new URL(String(url)).pathname).toBe('/v2/core/accounts');
    expect(new Headers(init?.headers).get('Idempotency-Key')).toBeTruthy();
    expect(JSON.parse(String(init?.body))).toMatchObject({
      dashboard: 'full',
      contact_email: seller.email,
      identity: { country: 'us' },
      configuration: { customer: {}, merchant: { capabilities: { card_payments: { requested: true } } } },
      defaults: { responsibilities: { fees_collector: 'stripe', losses_collector: 'stripe' }, profile: { business_url: SITE + '/' } },
    });
  });

  it('makes a short-lived hosted link for the stored merchant with HTTPS routes', async () => {
    const send = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({
      url: 'https://connect.stripe.com/setup/test', account: SHOP, livemode: false,
    }));
    vi.stubGlobal('fetch', send);
    expect(await stripeOnboardingLink(KEY, SHOP, SITE)).toBe('https://connect.stripe.com/setup/test');
    const [url, init] = send.mock.calls[0];
    expect(new URL(String(url)).pathname).toBe('/v2/core/account_links');
    expect(new Headers(init?.headers).get('Idempotency-Key')).toBeTruthy();
    expect(JSON.parse(String(init?.body))).toEqual({
      account: SHOP,
      use_case: {
        type: 'account_onboarding',
        account_onboarding: { return_url: `${SITE}/admin/settings#stripe-connect`, refresh_url: `${SITE}/api/admin/stripe-connect/refresh` },
      },
    });
    await expect(stripeOnboardingLink(KEY, SHOP, 'http://localhost:3000')).rejects.toThrow(/HTTPS/);
  });

  it('returns a private setup link for the payment button and redirects the hosted refresh route', async () => {
    const url = 'https://connect.stripe.com/setup/test';
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ url, account: SHOP, livemode: false })));

    const setup = await stripeOnboardingResponse(KEY, SHOP, SITE, true);
    expect(setup.status).toBe(200);
    expect(setup.headers.get('cache-control')).toBe('no-store');
    await expect(setup.json()).resolves.toEqual({ url });

    const refresh = await stripeOnboardingResponse(KEY, SHOP, SITE);
    expect(refresh.status).toBe(303);
    expect(refresh.headers.get('location')).toBe(url);
  });
});

async function receive(payload: object, secret = WEBHOOK) {
  const body = JSON.stringify(payload);
  const t = Math.floor(Date.now() / 1000);
  const signature = createHmac('sha256', secret).update(`${t}.${body}`).digest('hex');
  return webhook(new Request(`${SITE}/api/stripe/webhook`, { method: 'POST', headers: { 'stripe-signature': `t=${t},v1=${signature}` }, body }));
}

it('verifies both event formats and records a delivery only once for its sandbox merchant', async () => {
  const payout = { id: 'evt_payout', type: 'payout.failed', account: SHOP, livemode: false, data: { object: { id: 'po_1' } } };
  expect(await (await receive({ ...payout, account: OTHER })).json()).toMatchObject({ ignored: true });
  expect(await (await receive({ ...payout, livemode: true })).json()).toMatchObject({ ignored: true });
  expect((await receive(payout, 'incorrect')).status).toBe(400);
  expect(await (await receive(payout)).json()).toEqual({ received: true });
  expect(await (await receive(payout)).json()).toEqual({ received: true });
  expect(await processConnectEvent(db, KEY, payout.id)).toBe(true);
  expect(await processConnectEvent(db, KEY, payout.id)).toBe(false);
  expect(await db.prepare('SELECT payout_failed_at FROM stripe_connect_seller').first()).toHaveProperty('payout_failed_at', expect.any(String));

  const thin = { object: 'v2.core.event', type: 'v2.core.account[configuration.merchant].capability_status_updated', id: 'evt_thin', livemode: false, related_object: { id: SHOP } };
  const send = mockStripe();
  expect((await receive(thin)).status).toBe(400);
  expect((await receive(thin, THIN)).status).toBe(200);
  expect(await processConnectEvent(db, KEY, thin.id)).toBe(true);
  expect(send).toHaveBeenCalledTimes(1);
  expect(await db.prepare('SELECT card_status FROM stripe_connect_seller').first()).toEqual({ card_status: 'active' });
});
