import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import { fulfillShopOrder, marketCart, marketSaleFee, monthlyMarketFee, ownedMarketShop, ownedShopOrder, publicMarketShop, reserveShopCartOrder, reserveShopOrder, saveMarketShop, shopDisputeUpdate, shopOrder, shopOrderLines, shopOrders, shopOrderStatus, shopSales } from '@/lib/market-shop';
import { cartMatchesQuote, cartQuote, readShopCart, shopCartCookie } from '@/lib/market-shop-cart';
import { beginShopCheckout, canRefundShopOrder, refundShopOrder, shopCheckoutConfig, shopOrderStripeConfig,
  syncShopCheckout, syncShopCheckoutStatus, syncShopDisputes, syncShopOrderDispute, syncShopRefund } from '@/lib/market-shop-checkout';
import { createShopOnboarding, marketShopConnectKey, refreshShopCardStatus } from '@/lib/market-shop-connect';
import { marketShopEnabled, MARKET_SHOP_POSTS, shopMessageReturn } from '@/lib/market-shop-pilot';
import { addShopPhoto, browseShopListings, ownedShopListing, publicShopListing, readShopPhoto, removeShopPhoto, saveShopListing } from '@/lib/market-shop-catalog';
import { replyToShopThread, shopMessages, shopThread, startShopThread } from '@/lib/market-shop-messages';
import { showcaseAllows, showcaseSitemap, withJoinHeaders } from '@/lib/showcase';

const stage = { NODE_ENV: 'test' as const, SHOP_ENV: 'staging', PUBLISH_MARKET_SHOP_PILOT: '1', PUBLISH_MARKET_SHOP_TEST_SLUG: 'oak-shop',
  PUBLISH_MARKET_SHOP_STRIPE_KEY: 'sk_test_example', PUBLISH_MARKET_SHOP_STRIPE_ACCOUNT: 'acct_123' };
const origin = 'https://publish-makers-shop-staging.example.test';
const email = 'oak@example.test';
const legacyShop = { slug: 'oak-shop', stripe_account: null, stripe_card_status: null };
let sqlite: DatabaseSync;
let db: D1Database;

beforeEach(() => {
  sqlite = openMemoryDb();
  sqlite.exec(readFileSync('migrations/0125_market_shop_pilot.sql', 'utf8'));
  sqlite.exec("INSERT INTO market_shops (slug,email,name,item_name,description,price_cents,photo,published) VALUES ('oak-shop','oak@example.test','Oak Shop','Drawer pull','Oak handle',2500,'/sample.webp',1)");
  sqlite.exec(readFileSync('migrations/0126_market_shop_catalog.sql', 'utf8'));
  sqlite.exec(readFileSync('migrations/0127_market_shop_cart.sql', 'utf8'));
  sqlite.exec(readFileSync('migrations/0128_market_shop_refunds.sql', 'utf8'));
  sqlite.exec(readFileSync('migrations/0129_market_shop_stripe_connect.sql', 'utf8'));
  sqlite.exec(readFileSync('migrations/0130_market_shop_disputes.sql', 'utf8'));
  db = d1(sqlite);
});
afterEach(() => {
  sqlite.close();
  vi.unstubAllGlobals();
});

function draft(action: string, price = '25') {
  const form = new FormData();
  for (const [key, value] of Object.entries({ action, name: 'Oak Shop', item: 'Drawer pull', description: 'A small oak handle.', price })) form.set(key, value);
  return form;
}

function listingForm(name: string, action = 'publish') {
  const form = new FormData();
  for (const [key, value] of Object.entries({ name, action, description: 'Made of polished oak.', price: '16.50' })) form.set(key, value);
  return form;
}

describe('the shop-only staging pilot', () => {
  it('keeps drafts private and lets the verified email edit the same storefront', async () => {
    expect(await saveMarketShop(db, email, draft('draft', '.25'))).toBe(false);
    expect(await saveMarketShop(db, email, draft('draft'))).toBe(true);
    const shop = (await ownedMarketShop(db, email))!;
    expect(await publicMarketShop(db, shop.slug)).toBeNull();
    expect(await ownedMarketShop(db, 'elsewhere@example.test')).toBeNull();
    expect(await saveMarketShop(db, email, draft('publish', '34.50'))).toBe(true);
    expect(await publicMarketShop(db, shop.slug)).toMatchObject({ item_name: 'Drawer pull', price_cents: 3450 });
    expect(await saveMarketShop(db, email, draft('draft'))).toBe(true);
    expect(await publicMarketShop(db, shop.slug)).toBeNull();
  });

  it('migrates the first listing and lets a maker publish more items with photos', async () => {
    expect(await publicShopListing(db, 'oak-shop', 'first')).toMatchObject({ name: 'Drawer pull', sample_photo: '/sample.webp' });
    const listing = (await saveShopListing(db, email, '', listingForm('Key tray', 'draft')))!;
    expect(await saveShopListing(db, 'other@example.test', listing.id, listingForm('Someone else’s edit'))).toBeNull();
    const owned = (await ownedShopListing(db, email, listing.id))!;
    const photo = (await addShopPhoto(db, email, owned, 'photo-1', 'shops/photo.webp', 'Top of the tray'))!;
    expect(await publicShopListing(db, 'oak-shop', listing.id)).toBeNull();
    expect(await readShopPhoto(db, photo.id, null)).toBeNull();
    expect(await readShopPhoto(db, photo.id, email)).toEqual({ object_key: 'shops/photo.webp' });
    expect(await removeShopPhoto(db, 'other@example.test', listing.id, photo.id)).toBeNull();
    await saveShopListing(db, email, listing.id, listingForm('Key tray'));
    expect(await browseShopListings(db, 'trAy')).toMatchObject([{ id: listing.id, photo_id: photo.id }]);
    expect(await browseShopListings(db, '%')).toEqual([]);
    expect(await readShopPhoto(db, photo.id, null)).toEqual({ object_key: 'shops/photo.webp' });
    expect(await reserveShopOrder(db, 'oak-shop', 'acct_123', listing.id)).toMatchObject({ listing_id: listing.id, item_name: 'Key tray', amount_cents: 1650 });
    expect(await saveMarketShop(db, email, draft('draft'))).toBe(true);
    expect(await readShopPhoto(db, photo.id, null)).toBeNull();
  });

  it('keeps buyer and seller conversations private and sends replies on the same thread', async () => {
    const buyer = 'buyer@example.test';
    const stranger = 'someone@example.test';
    const id = (await startShopThread(db, buyer, 'oak-shop', 'first', 'Is this in stock?'))!;
    expect(await startShopThread(db, buyer, 'oak-shop', 'first', 'Can I pick it up?')).toBe(id);
    expect(await startShopThread(db, email, 'oak-shop', 'first', 'A seller cannot message themselves')).toBeNull();
    expect(await shopThread(db, stranger, id)).toBeNull();
    expect(await shopMessages(db, stranger, id)).toEqual([]);
    expect(await replyToShopThread(db, stranger, id, 'This is private')).toBeNull();
    expect(await replyToShopThread(db, email, id, 'Yes, it is available.')).toBe(id);
    expect(await shopMessages(db, buyer, id)).toMatchObject([
      { from_seller: 0, body: 'Is this in stock?' },
      { from_seller: 0, body: 'Can I pick it up?' },
      { from_seller: 1, body: 'Yes, it is available.' },
    ]);
    expect(shopMessageReturn('/makers/shop/messages?shop=oak-shop&item=first')).toBe('/makers/shop/messages?shop=oak-shop&item=first');
    expect(shopMessageReturn('//outside.test')).toBe('');
    expect(shopMessageReturn('/makers/shop/messages?shop=oak-shop&item=first&redirect=outside.test')).toBe('');
  });

  it('uses marginal tiers and rejects checkout keys or routes outside this pilot', () => {
    expect(monthlyMarketFee(600_000)).toBe(15_500);
    expect(marketSaleFee(99_900, 200)).toBe(7);
    expect(marketSaleFee(499_900, 200)).toBe(4);
    expect(marketShopEnabled({ ...stage, SHOP_ENV: 'production' })).toBe(false);
    expect(shopCheckoutConfig(legacyShop, { ...stage, PUBLISH_MARKET_SHOP_STRIPE_KEY: 'sk_live_example' })).toBeNull();
    expect(shopCheckoutConfig({ ...legacyShop, slug: 'another-shop' }, stage)).toBeNull();
    expect(shopCheckoutConfig(legacyShop, { ...stage, PUBLISH_MARKET_SHOP_STRIPE_ACCOUNT: '' })).toBeNull();
    expect(MARKET_SHOP_POSTS.has('/api/makers/shop/checkout')).toBe(true);
    expect(showcaseAllows('/makers/shop/oak-shop/receipt')).toBe(true);
    expect(showcaseSitemap([])).not.toContain('/makers/shop');
    const headersFor = (path: string) => withJoinHeaders(new Request(origin + path), new Response(null, {
      headers: { 'content-security-policy': "form-action 'self'" },
    })).headers;
    const cart = headersFor('/makers/shop/cart');
    expect(cart.get('content-security-policy')).toBe("form-action 'self' https://checkout.stripe.com");
    expect(cart.get('cache-control')).toBe('private, no-store');
    expect(headersFor('/makers/shop/oak-shop').get('content-security-policy')).toBe("form-action 'self'");
    expect(MARKET_SHOP_POSTS.has('/api/makers/shop/connect')).toBe(true);
    expect(headersFor('/makers/shop').get('content-security-policy'))
      .toBe("form-action 'self' https://accounts.stripe.com https://connect.stripe.com");
  });

  it('creates and resumes a dedicated Stripe account and opens checkout only once card payments are active', async () => {
    const secondEmail = 'cedar@example.test';
    await saveMarketShop(db, secondEmail, draft('publish'));
    const shop = (await ownedMarketShop(db, secondEmail))!;
    const account = { id: 'acct_second', livemode: false };
    const link = { account: account.id, livemode: false, url: 'https://connect.stripe.com/setup/example' };
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(account))
      .mockResolvedValueOnce(Response.json(link))
      .mockResolvedValueOnce(Response.json(link))
      .mockResolvedValueOnce(Response.json({
        ...account, configuration: { merchant: { capabilities: { card_payments: { status: 'active' } } } },
      }));
    vi.stubGlobal('fetch', fetcher);
    const key = marketShopConnectKey(stage)!;
    expect(await createShopOnboarding(db, shop, secondEmail, origin, key)).toBe(link.url);
    expect(new Headers(fetcher.mock.calls[0][1]?.headers).get('idempotency-key')).toBe(`makers-shop:${shop.slug}:account`);
    const body = JSON.parse(fetcher.mock.calls[1][1]?.body as string);
    expect(body).toMatchObject({
      account: account.id,
      use_case: { account_onboarding: { return_url: origin + '/makers/shop?stripe=return' } },
    });
    const pending = (await ownedMarketShop(db, secondEmail))!;
    expect(pending.stripe_account).toBe(account.id);
    expect(shopCheckoutConfig(pending, stage)).toBeNull();
    expect(await createShopOnboarding(db, pending, secondEmail, origin, key)).toBe(link.url);
    expect(fetcher.mock.calls[2][0]).toBe('https://api.stripe.com/v2/core/account_links');
    expect(await refreshShopCardStatus(db, pending, key)).toBe('active');
    expect(new URL(String(fetcher.mock.calls[3][0])).searchParams.get('include')).toBe('configuration.merchant');
    const active = (await publicMarketShop(db, shop.slug))!;
    expect(shopCheckoutConfig(active, stage)).toEqual({ account: account.id, key });
    const order = (await reserveShopOrder(db, shop.slug, account.id))!;
    expect(shopOrderStripeConfig(order, stage)).toEqual({ account: account.id, key });
    expect(shopCheckoutConfig(legacyShop, stage)?.account).toBe('acct_123');
  });

  it('locks the price and tier when opening a checkout, then records a paid sale once', async () => {
    const order = (await reserveShopOrder(db, 'oak-shop', 'acct_123'))!;
    expect(await reserveShopOrder(db, 'oak-shop', 'acct_123')).toBeNull();
    await saveMarketShop(db, email, draft('publish', '50'));
    const checkout = { id: 'cs_test_example', livemode: false, amount_total: 2500, currency: 'usd',
      client_reference_id: order.id, url: 'https://checkout.stripe.com/c/pay/example', status: 'open', payment_status: 'unpaid' };
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(checkout));
    vi.stubGlobal('fetch', fetcher);
    const config = shopCheckoutConfig(legacyShop, stage)!;
    expect(await beginShopCheckout(db, order, config, origin)).toBe(checkout.url);
    expect(fetcher.mock.calls[0][1]?.redirect).toBe('manual');
    expect(new Headers(fetcher.mock.calls[0][1]?.headers).get('stripe-account')).toBe('acct_123');
    const body = fetcher.mock.calls[0][1]?.body as URLSearchParams;
    expect(body.get('payment_intent_data[application_fee_amount]')).toBe('100');
    expect(body.get('line_items[0][price_data][unit_amount]')).toBe('2500');
    const stored = { ...order, stripe_session: checkout.id };
    fetcher.mockImplementation(async () => Response.json({ ...checkout, status: 'complete', payment_status: 'paid' }));
    expect(await syncShopCheckout(db, stored, config)).toBe('paid');
    expect(await syncShopCheckout(db, stored, config)).toBe('paid');
    expect(await shopSales(db, order.shop_slug, order.month)).toEqual({ orders: 1, cents: 2500, fees: 100 });
    expect(await shopOrders(db, 'oak-shop', 'open')).toMatchObject([{ id: order.id }]);
    expect(await shopOrders(db, 'oak-shop', 'fulfilled')).toEqual([]);
    expect(await ownedShopOrder(db, email, order.id)).toMatchObject({ id: order.id });
    expect(await ownedShopOrder(db, 'other@example.test', order.id)).toBeNull();
    expect(await fulfillShopOrder(db, 'other@example.test', order.id)).toBeNull();
    expect(await fulfillShopOrder(db, email, order.id)).toEqual({ id: order.id });
    expect(await shopOrders(db, 'oak-shop', 'open')).toEqual([]);
    expect(await shopOrders(db, 'oak-shop', 'fulfilled')).toMatchObject([{ fulfilled_at: expect.any(Number), item_name: 'Drawer pull' }]);
    expect(await reserveShopOrder(db, 'oak-shop', 'acct_123')).toMatchObject({ amount_cents: 5000, prior_cents: 2500 });
  });

  it('reserves a full cart at the reviewed prices and snapshots every Stripe line', async () => {
    const tray = (await saveShopListing(db, email, '', listingForm('Key tray')))!;
    const cart = { id: crypto.randomUUID(), shop: 'oak-shop', items: [{ id: 'first', quantity: 2 }, { id: tray.id, quantity: 1 }] };
    const cookie = shopCartCookie(cart).split(';')[0];
    const quote = cart.items.map((item, index) => ({ ...item, price_cents: index === 0 ? 2500 : 1650 }));
    expect(readShopCart(cookie)).toEqual(cart);
    expect(cartQuote(JSON.stringify(quote))).toEqual(quote);
    expect(cartMatchesQuote(cart, [{ ...quote[0], quantity: 3 }, quote[1]])).toBe(false);
    expect(cartQuote(JSON.stringify([quote[0], quote[0]]))).toBeNull();
    expect(await reserveShopCartOrder(db, cart, 'acct_123', [quote[0], { ...quote[1], price_cents: 50 }])).toBeNull();
    await saveShopListing(db, email, tray.id, listingForm('Key tray', 'draft'));
    expect(await reserveShopCartOrder(db, cart, 'acct_123', quote)).toBeNull();
    await saveShopListing(db, email, tray.id, listingForm('Key tray'));
    const order = (await reserveShopCartOrder(db, cart, 'acct_123', quote))!;
    expect(order).toMatchObject({ amount_cents: 6650, item_name: '3 items', cart_id: cart.id });
    expect(await reserveShopCartOrder(db, cart, 'acct_123', quote)).toBeNull();
    expect(await marketCart(db, cookie)).toMatchObject({ order: { id: order.id } });
    await saveShopListing(db, email, tray.id, listingForm('Renamed tray', 'draft'));
    expect(await shopOrderLines(db, order)).toEqual([
      { listing_id: 'first', item_name: 'Drawer pull', unit_cents: 2500, quantity: 2 },
      { listing_id: tray.id, item_name: 'Key tray', unit_cents: 1650, quantity: 1 },
    ]);
    const config = shopCheckoutConfig(legacyShop, stage)!;
    const session = { id: 'cs_test_cart', livemode: false, amount_total: 6650, currency: 'usd',
      client_reference_id: order.id, url: 'https://checkout.stripe.com/c/pay/cart', status: 'open', payment_status: 'unpaid' };
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(session));
    vi.stubGlobal('fetch', fetcher);
    await beginShopCheckout(db, order, config, origin);
    const body = fetcher.mock.calls[0][1]?.body as URLSearchParams;
    expect(body.get('line_items[0][quantity]')).toBe('2');
    expect(body.get('line_items[1][price_data][unit_amount]')).toBe('1650');
    const stored = (await shopOrder(db, order.id))!;
    fetcher.mockImplementation(async () => Response.json({ ...session, status: 'complete', payment_status: 'paid' }));
    expect(await syncShopCheckout(db, stored, config)).toBe('paid');
    expect(await marketCart(db, cookie)).toBeNull();
    expect(await reserveShopCartOrder(db, cart, 'acct_123', [quote[0]])).toBeNull();
    expect(await shopSales(db, order.shop_slug, order.month)).toEqual({ orders: 1, cents: 6650, fees: 266 });
  });

  it('flags an existing disputed order and blocks fulfillment and refunds until Stripe clears the dispute', async () => {
    const reserved = (await reserveShopOrder(db, 'oak-shop', 'acct_123'))!;
    await db.prepare("UPDATE market_shop_orders SET stripe_session = 'cs_test_disputed', state = 'paid' WHERE id = ?")
      .bind(reserved.id).run();
    const order = (await shopOrder(db, reserved.id))!;
    const config = shopCheckoutConfig(legacyShop, stage)!;
    const payment = 'pi_disputed';
    const dispute = { id: 'du_example', livemode: false, status: 'needs_response', payment_intent: payment };
    const checkout = { id: order.stripe_session, livemode: false, amount_total: 2500, currency: 'usd',
      client_reference_id: order.id, status: 'complete', payment_status: 'paid', payment_intent: payment };
    vi.stubEnv('SHOP_ENV', stage.SHOP_ENV);
    vi.stubEnv('PUBLISH_MARKET_SHOP_PILOT', stage.PUBLISH_MARKET_SHOP_PILOT);
    vi.stubEnv('PUBLISH_MARKET_SHOP_STRIPE_KEY', stage.PUBLISH_MARKET_SHOP_STRIPE_KEY);
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ data: [dispute], has_more: false }))
      .mockResolvedValueOnce(Response.json({ id: payment, livemode: false, metadata: { market_shop_order: order.id } }))
      .mockResolvedValueOnce(Response.json(checkout))
      .mockResolvedValueOnce(Response.json({ data: [dispute], has_more: false }))
      .mockResolvedValueOnce(Response.json(checkout))
      .mockResolvedValueOnce(Response.json({ data: [{ ...dispute, status: 'won' }], has_more: false }));
    vi.stubGlobal('fetch', fetcher);

    try {
      await syncShopDisputes(db, order.shop_slug);
      const flagged = (await shopOrder(db, order.id))!;
      expect(shopOrderStatus(flagged)).toBe('Disputed');
      expect(await shopOrders(db, order.shop_slug, 'open')).toEqual([]);
      expect(await shopOrders(db, order.shop_slug, 'disputed')).toMatchObject([{ id: order.id }]);
      expect(await fulfillShopOrder(db, email, order.id)).toBeNull();
      expect(canRefundShopOrder(flagged, config)).toBe(false);
      await shopDisputeUpdate(db, flagged, null, 0).run();
      expect((await shopOrder(db, order.id))?.dispute_status).toBe('open');
      expect(await syncShopOrderDispute(db, order, config)).toBe('open');
      expect(new URL(String(fetcher.mock.calls[3][0])).searchParams.get('payment_intent')).toBe(payment);
      expect(new Headers(fetcher.mock.calls[3][1]?.headers).get('stripe-account')).toBe(config.account);

      expect(await syncShopOrderDispute(db, flagged, config)).toBeNull();
      expect(await shopOrders(db, order.shop_slug, 'disputed')).toEqual([]);
      expect(await fulfillShopOrder(db, email, order.id)).toEqual({ id: order.id });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('checks for a dispute on the original payment before sending a refund', async () => {
    const reserved = (await reserveShopOrder(db, 'oak-shop', 'acct_123'))!;
    await db.prepare("UPDATE market_shop_orders SET stripe_session = 'cs_test_disputed', state = 'paid' WHERE id = ?")
      .bind(reserved.id).run();
    const order = (await shopOrder(db, reserved.id))!;
    const config = shopCheckoutConfig(legacyShop, stage)!;
    const payment = 'pi_disputed';
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ id: order.stripe_session, livemode: false, amount_total: 2500,
        currency: 'usd', client_reference_id: order.id, status: 'complete', payment_status: 'paid', payment_intent: payment }))
      .mockResolvedValueOnce(Response.json({ has_more: false,
        data: [{ id: 'du_active', livemode: false, status: 'under_review', payment_intent: payment }] }));
    vi.stubGlobal('fetch', fetcher);

    expect(await refundShopOrder(db, order, config)).toBeNull();
    expect((await shopOrder(db, order.id))?.dispute_status).toBe('open');
    expect(fetcher.mock.calls).toHaveLength(2);
    expect(fetcher.mock.calls.every(([, init]) => init?.method === 'GET')).toBe(true);
  });

  it('refunds the original connected test payment and platform fee, then closes the order once confirmed', async () => {
    const reserved = (await reserveShopOrder(db, 'oak-shop', 'acct_123'))!;
    await db.prepare("UPDATE market_shop_orders SET stripe_session = 'cs_test_refundable', fee_cents = 100, state = 'paid' WHERE id = ?")
      .bind(reserved.id).run();
    const order = (await shopOrder(db, reserved.id))!;
    const config = shopCheckoutConfig(legacyShop, stage)!;
    const checkout = { id: order.stripe_session, livemode: false, amount_total: 2500, currency: 'usd',
      client_reference_id: order.id, status: 'complete', payment_status: 'paid', payment_intent: 'pi_refundable' };
    const refund = { id: 're_refundable', amount: 2500, currency: 'usd', payment_intent: 'pi_refundable',
      metadata: { market_shop_order: order.id }, status: 'pending' };
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(checkout))
      .mockResolvedValueOnce(Response.json({ data: [], has_more: false }))
      .mockResolvedValueOnce(Response.json(refund))
      .mockResolvedValueOnce(Response.json({ ...refund, status: 'succeeded' }));
    vi.stubGlobal('fetch', fetcher);

    expect(canRefundShopOrder(order, { ...config, account: 'acct_other' })).toBe(false);
    expect(canRefundShopOrder({ ...order, state: 'open' }, config)).toBe(false);
    expect(await refundShopOrder(db, order, config)).toBe('pending');
    const [url, request] = fetcher.mock.calls[2];
    expect(url).toBe('https://api.stripe.com/v1/refunds');
    expect(new Headers(request?.headers).get('stripe-account')).toBe(config.account);
    expect(new Headers(request?.headers).get('idempotency-key')).toBe(`makers-shop:${order.id}:refund:first`);
    expect(Object.fromEntries(request?.body as URLSearchParams)).toEqual({
      payment_intent: 'pi_refundable', amount: '2500', refund_application_fee: 'true',
      'metadata[market_shop_order]': order.id,
    });
    const pending = (await shopOrder(db, order.id))!;
    expect(canRefundShopOrder(pending, config)).toBe(false);
    expect(await fulfillShopOrder(db, email, order.id)).toBeNull();
    expect(await shopOrders(db, order.shop_slug, 'open')).toEqual([]);
    expect(await shopSales(db, order.shop_slug, order.month)).toMatchObject({ cents: 2500, fees: 100 });

    expect(await syncShopRefund(db, pending, config)).toBe('succeeded');
    const refunded = (await shopOrder(db, order.id))!;
    expect(shopOrderStatus(refunded)).toBe('Refunded');
    expect(await refundShopOrder(db, refunded, config)).toBe('succeeded');
    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(await shopOrders(db, order.shop_slug, 'closed')).toMatchObject([{ id: order.id }]);
    expect(await shopSales(db, order.shop_slug, order.month)).toEqual({ orders: 0, cents: 0, fees: 0 });
    expect(await reserveShopOrder(db, order.shop_slug, config.account)).toMatchObject({ prior_cents: 0 });
  });

  it('keeps a cancelled cart and can re-check out the same selection', async () => {
    const cart = { id: crypto.randomUUID(), shop: 'oak-shop', items: [{ id: 'first', quantity: 2 }] };
    const quote = [{ ...cart.items[0], price_cents: 2500 }];
    const order = (await reserveShopCartOrder(db, cart, 'acct_123', quote))!;
    await db.prepare("UPDATE market_shop_orders SET state = 'expired' WHERE id = ?").bind(order.id).run();
    expect(await marketCart(db, shopCartCookie(cart))).toEqual({ cart, order: null });
    expect(await reserveShopCartOrder(db, cart, 'acct_123', quote)).toMatchObject({ amount_cents: 5000, cart_id: cart.id });
  });

  it('resumes only a verified open Stripe checkout', async () => {
    const order = (await reserveShopOrder(db, 'oak-shop', 'acct_123'))!;
    const config = shopCheckoutConfig(legacyShop, stage)!;
    const checkout = { id: 'cs_test_resume', livemode: false, amount_total: order.amount_cents, currency: 'usd',
      client_reference_id: order.id, url: 'https://checkout.stripe.com/c/pay/resume', status: 'open', payment_status: 'unpaid' };
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(checkout))
      .mockResolvedValueOnce(Response.json(checkout))
      .mockResolvedValueOnce(Response.json({ ...checkout, url: 'https://checkout.stripe.com.example.test/c/pay/resume' }))
      .mockResolvedValueOnce(Response.json({ ...checkout, url: 'blob:https://checkout.stripe.com/resume' }))
      .mockResolvedValueOnce(Response.json({ ...checkout, status: 'expired' }));
    vi.stubGlobal('fetch', fetcher);
    await beginShopCheckout(db, order, config, origin);
    const stored = (await shopOrder(db, order.id))!;
    expect(await syncShopCheckoutStatus(db, stored, config)).toEqual({ state: 'open', url: checkout.url });
    expect(await syncShopCheckoutStatus(db, stored, config)).toEqual({ state: 'open', url: null });
    expect(await syncShopCheckoutStatus(db, stored, config)).toEqual({ state: 'open', url: null });
    expect(await syncShopCheckoutStatus(db, stored, config)).toEqual({ state: 'expired', url: null });
    expect(await shopOrder(db, order.id)).toMatchObject({ state: 'expired' });
  });
});
