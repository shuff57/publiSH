// 4U3D checkout: line pricing, shipping rules, and the session route end to end against the
// real migrations (Stripe mocked; no network).
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
const stripe = vi.hoisted(() => ({
  createOrderPaymentIntent: vi.fn(async (p: { orderId: number; amountCents: number }) => ({
    id: `pi_test_${p.orderId}`,
    client_secret: `pi_test_${p.orderId}_secret_x`,
    amount: p.amountCents,
    currency: 'usd',
    status: 'requires_payment_method',
    metadata: { orderId: String(p.orderId) },
  })),
  retrievePaymentIntent: vi.fn(async () => null as null | { status: string; metadata: Record<string, string> }),
  cancelPaymentIntent: vi.fn(async () => true),
}));

vi.mock('@/lib/db', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
const authState = vi.hoisted(() => ({ session: null as null | { user: { role: string; customerId?: number; email?: string } } }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => authState.session }));
vi.mock('@/lib/email/send', () => ({ sendOrderConfirmation: vi.fn(), sendAdminOrderAlert: vi.fn() }));
vi.mock('@/lib/stripe', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/stripe')>()),
  hasStripeKeys: () => true,
  createOrderPaymentIntent: stripe.createOrderPaymentIntent,
  retrievePaymentIntent: stripe.retrievePaymentIntent,
  cancelPaymentIntent: stripe.cancelPaymentIntent,
}));

const tax = vi.hoisted(() => ({ calculateTax: vi.fn<typeof import('@/lib/tax')['calculateTax']>().mockResolvedValue({
  taxCents: 401, calculationId: 'taxcalc_pick',
}) }));
vi.mock('@/lib/tax', async (original) => ({ ...(await original<typeof import('@/lib/tax')>()), ...tax }));

import { POST } from '@/app/api/checkout/session/route';
import CollectionShelf from '@/app/account/collection/page';
import ArtistPickPage from '@/app/menus/[slug]/artist-pick/page';
import { POST as quoteTax } from '@/app/api/checkout/tax/route';
import { priceLine, shippingFor } from '@/lib/checkout/pricing';
import { saveMenu, savePiece, getPieceById } from '@/lib/catalog';
import { cancelPendingOrder, syncOrderPayment } from '@/lib/payments';
import { chooseArtistPick, customerCollectionOrders, revealArtistPick } from '@/lib/artist-picks';
import { getOrderWithDetails } from '@/lib/orders';
import { updateOrderFulfilment } from '@/lib/admin-orders';
import type { Piece } from '@/lib/catalog-types';

const settings = { shippingFlat: 8, freeShippingOver: 100, pickupEnabled: true, pickupNote: '', makerEmail: null, pickupDetails: '', salesCountMin: 10 };

const basePiece: Piece = {
  id: 1, slug: 'bauble', name: 'Named Bauble', menuId: 1, course: '', short: '', story: '', material: '', care: '',
  price: 32, images: [], visible: true, position: 0,
  finishes: [{ name: 'Garnet', hex: '#7A2632' }],
  sizes: [{ label: 'Small', priceDelta: 0 }, { label: 'Large', note: '11 cm', priceDelta: 10 }],
  optionNames: { first: '', second: '' },
  personalization: { label: 'Name on the band', maxLength: 12, price: 4, required: true },
  stock: { kind: 'made-to-order', leadDays: 7 },
};

describe('priceLine', () => {
  it('adds the size and personalization to the base price and writes a readable summary', () => {
    expect(priceLine(basePiece, { finish: 'Garnet', size: 'Large', text: ' Avery ' })).toEqual({
      ok: true, unitPrice: 46, label: 'Garnet, Large (11 cm), “Avery”', text: 'Avery',
    });
  });
  it('refuses missing or unknown choices and over-long or missing required text', () => {
    expect(priceLine(basePiece, { size: 'Large', text: 'A' })).toMatchObject({ ok: false });
    expect(priceLine(basePiece, { finish: 'Gold', size: 'Large', text: 'A' })).toMatchObject({ ok: false });
    expect(priceLine(basePiece, { finish: 'Garnet', size: 'Huge', text: 'A' })).toMatchObject({ ok: false });
    expect(priceLine(basePiece, { finish: 'Garnet', size: 'Small', text: 'x'.repeat(13) })).toMatchObject({ ok: false });
    expect(priceLine(basePiece, { finish: 'Garnet', size: 'Small' })).toMatchObject({ ok: false });
  });
  it('refuses text on a piece that cannot be personalized', () => {
    expect(priceLine({ ...basePiece, personalization: null }, { finish: 'Garnet', size: 'Small', text: 'Hi' })).toMatchObject({ ok: false });
  });
});

describe('shippingFor', () => {
  it('charges the flat rate below the threshold, nothing at or above it, nothing for pickup', () => {
    expect(shippingFor(99.99, 'ship', settings)).toBe(8);
    expect(shippingFor(100, 'ship', settings)).toBe(0);
    expect(shippingFor(20, 'pickup', settings)).toBe(0);
    expect(shippingFor(500, 'ship', { ...settings, freeShippingOver: null })).toBe(8);
  });
});

// ── Route ────────────────────────────────────────────────────────────────

let limitedId: number;
let madeId: number;

beforeEach(async () => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  sqlite.exec('UPDATE shop_settings SET live = 1');
  authState.session = null;
  const db = d1(sqlite);
  const menu = await saveMenu(db, { title: 'Winter', slug: '', served: '', status: 'current', accent: '#6F9180', note: '', cover: null, courses: [] });
  const common = { menuId: menu, course: '', short: '', story: '', material: '', care: '', images: [], finishes: [], sizes: [], personalization: null, visible: true };
  limitedId = await savePiece(db, { ...common, name: 'Lantern', price: 95, stock: { kind: 'limited', total: 12, remaining: 2 } });
  madeId = await savePiece(db, { ...common, name: 'Ornament', price: 28, stock: { kind: 'made-to-order', leadDays: 7 } });
  stripe.createOrderPaymentIntent.mockClear();
});

const ship = { name: 'Avery', address: { line1: '1 Main St', city: 'Chico', state: 'CA', postal_code: '95926', country: 'US' } };
const call = (body: unknown, origin = 'http://localhost') =>
  POST(new Request('http://localhost/api/checkout/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', origin, 'cf-connecting-ip': `198.51.100.${Math.floor(Math.random() * 200)}` },
    body: JSON.stringify(body),
  }));
const rows = (sql: string, ...a: unknown[]) => sqlite.prepare(sql).all(...a);

describe('POST /api/checkout/session', () => {
  it('prices from the database, adds shipping, holds limited stock only, and opens a PaymentIntent for the total', async () => {
    const res = await call({
      items: [{ productId: limitedId, qty: 1 }, { productId: madeId, qty: 3 }],
      fulfillment: 'ship',
      customer: { name: 'Avery', email: 'Avery@Example.com' },
      shipping: ship,
    });
    const json = (await res.json()) as { success: boolean; data: { orderId: number; amountCents: number; clientSecret: string } };
    expect(json.success).toBe(true);
    // 95 + 3 x 28 = 179, over the $100 threshold, so shipping is free.
    expect(json.data.amountCents).toBe(17900);
    expect(stripe.createOrderPaymentIntent).toHaveBeenCalledWith(expect.objectContaining({ amountCents: 17900, email: 'avery@example.com' }));
    expect(rows('SELECT status, fulfillment, shipping_amount, total_amount FROM orders')).toEqual([
      { status: 'pending_payment', fulfillment: 'ship', shipping_amount: 0, total_amount: 179 },
    ]);
    expect((await getPieceById(d1(sqlite), limitedId))?.stock).toEqual({ kind: 'limited', total: 12, remaining: 1 });
    expect(rows('SELECT COUNT(*) AS n FROM stock_movements WHERE product_id = ?', madeId)).toEqual([{ n: 0 }]);
  });

  it('charges the flat rate under the threshold, and nothing for pickup', async () => {
    const a = (await (await call({ items: [{ productId: madeId, qty: 1 }], fulfillment: 'ship', customer: { name: 'A', email: 'a@x.co' }, shipping: ship })).json()) as { data: { amountCents: number } };
    expect(a.data.amountCents).toBe(2800 + 800);
    const b = (await (await call({ items: [{ productId: madeId, qty: 1 }], fulfillment: 'pickup', customer: { name: 'B', email: 'b@x.co' } })).json()) as { data: { amountCents: number } };
    expect(b.data.amountCents).toBe(2800);
  });

  it('refuses more than a limited run has left, and a missing address when shipping', async () => {
    expect((await call({ items: [{ productId: limitedId, qty: 3 }], fulfillment: 'pickup', customer: { name: 'A', email: 'a@x.co' } })).status).toBe(409);
    expect((await call({ items: [{ productId: madeId, qty: 1 }], fulfillment: 'ship', customer: { name: 'A', email: 'a@x.co' } })).status).toBe(400);
    expect(rows('SELECT COUNT(*) AS n FROM orders')).toEqual([{ n: 0 }]);
  });

  it('while the shop is offline, refuses orders except from a signed-in admin', async () => {
    sqlite.exec('UPDATE shop_settings SET live = 0');
    const order = { items: [{ productId: madeId, qty: 1 }], fulfillment: 'pickup', customer: { name: 'A', email: 'a@x.co' } };
    const res = await call(order);
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: string }).error).toMatch(/offline/);
    expect(rows('SELECT COUNT(*) AS n FROM orders')).toEqual([{ n: 0 }]);
    authState.session = { user: { role: 'customer' } };
    expect((await call(order)).status).toBe(503);
    authState.session = { user: { role: 'admin' } };
    expect((await call(order)).status).toBe(200);
  });

  describe('from the site’s public domain (made-up addresses)', () => {
    const SIGN_IN = 'https://testpilot.lefthanddev.com';
    const PUBLIC = 'https://testpilot.example';
    beforeEach(() => {
      process.env.AUTH_URL = SIGN_IN;
      process.env.NEXT_PUBLIC_SITE_URL = PUBLIC;
    });
    afterEach(() => {
      delete process.env.AUTH_URL;
      delete process.env.NEXT_PUBLIC_SITE_URL;
    });

    it('a visitor checks out there, but a signed-in admin’s offline test only from the sign-in address', async () => {
      const order = { items: [{ productId: madeId, qty: 1 }], fulfillment: 'pickup', customer: { name: 'A', email: 'a@x.co' } };
      expect((await call(order, PUBLIC)).status).toBe(200);
      sqlite.exec('UPDATE shop_settings SET live = 0');
      authState.session = { user: { role: 'admin' } };
      expect((await call(order, PUBLIC)).status).toBe(503);
      expect((await call(order, SIGN_IN)).status).toBe(200);
    });

    it('a signed-in customer’s profile changes only from the sign-in address', async () => {
      const order = (name: string) => ({ items: [{ productId: madeId, qty: 1 }], fulfillment: 'pickup', customer: { name, email: 'pat@x.co' } });
      expect((await call(order('Pat'), PUBLIC)).status).toBe(200);
      const id = (rows('SELECT id FROM customers WHERE email = ?', 'pat@x.co')[0] as { id: number }).id;
      authState.session = { user: { role: 'customer', customerId: id } };
      expect((await call(order('Mallory'), PUBLIC)).status).toBe(200);
      expect(rows('SELECT name FROM customers WHERE id = ?', id)).toEqual([{ name: 'Pat' }]);
      expect((await call(order('Pat Lee'), SIGN_IN)).status).toBe(200);
      expect(rows('SELECT name FROM customers WHERE id = ?', id)).toEqual([{ name: 'Pat Lee' }]);
    });
  });

  it('takes a private listing only with its link token, and only once', async () => {
    const { saveListing, getListing } = await import('@/lib/private-listings');
    const db = d1(sqlite);
    const id = await saveListing(db, { name: 'Custom vase', story: '', price: 120, images: [], forNote: '', expiresOn: null });
    const token = (await getListing(db, id))!.token;
    const order = (t?: string) => call({ items: [{ productId: id, qty: 1, ...(t ? { token: t } : {}) }], fulfillment: 'pickup', customer: { name: 'A', email: 'a@x.co' } });
    expect((await order()).status).toBe(410);
    expect((await order('not-the-token-at-all')).status).toBe(410);
    expect((await order(token)).status).toBe(200);
    expect(rows('SELECT stock_qty FROM products WHERE id = ?', id)).toEqual([{ stock_qty: 0 }]);
    expect((await order(token)).status).toBe(409); // the run of one is held by the first order
  });

  it('refuses pieces on a menu that is no longer current', async () => {
    sqlite.exec(`UPDATE menus SET status = 'past'`);
    expect((await call({ items: [{ productId: madeId, qty: 1 }], fulfillment: 'pickup', customer: { name: 'A', email: 'a@x.co' } })).status).toBe(410);
  });

  it('a replaced attempt is cancelled and gives its stock back', async () => {
    const first = (await (await call({ items: [{ productId: limitedId, qty: 2 }], fulfillment: 'pickup', customer: { name: 'A', email: 'a@x.co' } })).json()) as { data: { orderId: number; viewToken: string } };
    // All of the run is held; a second attempt only works because it replaces the first.
    const second = await call({
      items: [{ productId: limitedId, qty: 2 }], fulfillment: 'pickup', customer: { name: 'A', email: 'a@x.co' },
      replaces: { orderId: first.data.orderId, viewToken: first.data.viewToken },
    });
    expect(second.status).toBe(200);
    expect(rows('SELECT id, status FROM orders ORDER BY id')).toEqual([
      { id: first.data.orderId, status: 'cancelled' },
      { id: first.data.orderId + 1, status: 'pending_payment' },
    ]);
  });

  it('the confirmation page marks an order paid once Stripe says it succeeded', async () => {
    const r = (await (await call({ items: [{ productId: madeId, qty: 1 }], fulfillment: 'pickup', customer: { name: 'A', email: 'a@x.co' } })).json()) as { data: { orderId: number } };
    sqlite.prepare('UPDATE orders SET stripe_payment_intent_id = ? WHERE id = ?').run('pi_x', r.data.orderId);
    stripe.retrievePaymentIntent.mockResolvedValueOnce({ status: 'succeeded', metadata: { orderId: String(r.data.orderId) } });
    expect(await syncOrderPayment(d1(sqlite), r.data.orderId)).toBe('pending');
    expect(rows('SELECT status, paid_at IS NOT NULL AS paid FROM orders')).toEqual([{ status: 'pending', paid: 1 }]);
  });
});

describe('Artist’s Pick checkout', () => {
  let menuId: number;
  let otherId: number;
  const mystery = (extraCents = 725, baseCents = 5800) => ({
    items: [],
    artistPick: { menuId, extraCents, baseCents },
    fulfillment: 'pickup',
    customer: { name: 'Avery', email: 'avery@example.com' },
    notes: 'I love darker glazes.',
  });

  beforeEach(() => {
    menuId = rows("SELECT id FROM menus WHERE status = 'current'")[0].id as number;
    otherId = madeId;
    sqlite.exec(`
      UPDATE products SET stock_kind = 'in-stock', stock_qty = 2 WHERE id = ${otherId};
      INSERT INTO customers (id, name, email) VALUES (30, 'Avery', 'avery@example.com');
      INSERT INTO artist_pick_collections (menu_id, price_cents, enabled) VALUES (${menuId}, 5800, 1);
      INSERT INTO artist_pick_members (menu_id, product_id) VALUES (${menuId}, ${limitedId}), (${menuId}, ${otherId});
    `);
    authState.session = { user: { role: 'customer', customerId: 30, email: 'avery@example.com' } };
  });

  it('prices the fixed pick and optional extra on the server and rejects invalid requests', async () => {
    expect((await call(mystery(-1))).status).toBe(400);
    expect((await call(mystery(0, 5700))).status).toBe(409);
    expect((await call({ ...mystery(), items: [{ productId: limitedId, qty: 1 }] })).status).toBe(400);
    expect((await call({ ...mystery(), customer: { name: 'Other', email: 'other@example.com' } })).status).toBe(403);

    const res = await call(mystery());
    expect(res.status).toBe(200);
    const { data } = await res.json() as { data: { orderId: number; amountCents: number } };
    expect(data.amountCents).toBe(6525);
    expect(stripe.createOrderPaymentIntent).toHaveBeenCalledWith(expect.objectContaining({ amountCents: 6525 }));
    expect(rows('SELECT unit_price FROM order_items WHERE order_id = ?', data.orderId)).toEqual([{ unit_price: 58 }]);
    expect(rows('SELECT notes, artist_pick_extra_cents FROM orders WHERE id = ?', data.orderId)).toEqual([
      { notes: 'I love darker glazes.', artist_pick_extra_cents: 725 },
    ]);
    expect((await call(mystery())).status).toBe(409);
    expect(await cancelPendingOrder(d1(sqlite), data.orderId)).toBe(true);
    expect(await cancelPendingOrder(d1(sqlite), data.orderId)).toBe(false);
    expect(rows('SELECT stock_qty FROM products WHERE id = ?', limitedId)).toEqual([{ stock_qty: 2 }]);
  });

  it('lets buyers shop a named piece or go directly to the collection checkout', async () => {
    const view = renderToStaticMarkup(await ArtistPickPage({ params: Promise.resolve({ slug: 'winter' }) }));
    expect(view).toContain('href="/checkout?pick=winter"');
    expect(view).toContain('href="/piece/lantern"');
    expect(view).toContain('$58');
  });

  it('uses the same price and Proud to Pay amount for the tax preview and payment', async () => {
    sqlite.exec(`UPDATE shop_settings SET tax_enabled = 1, tax_pickup_line1 = '1 Main St',
      tax_pickup_city = 'Chico', tax_pickup_postal = '95926'`);
    tax.calculateTax.mockClear();
    const request = mystery();
    const quote = await quoteTax(new Request('http://localhost/api/checkout/tax', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', origin: 'http://localhost', 'cf-connecting-ip': '198.51.100.249' },
      body: JSON.stringify(request),
    }));
    expect(quote.status).toBe(200);
    expect(await quote.json()).toMatchObject({ data: { taxCents: 401 } });
    const payment = await call(request);
    expect(payment.status).toBe(200);
    expect(await payment.json()).toMatchObject({ data: { amountCents: 6926 } });
    expect(tax.calculateTax).toHaveBeenCalledTimes(2);
    expect(tax.calculateTax).toHaveBeenNthCalledWith(1, [
      { reference: `artist-pick-${menuId}`, amountCents: 6525 },
    ], 0, expect.objectContaining({ postal_code: '95926' }));
    expect(tax.calculateTax).toHaveBeenNthCalledWith(2, ...tax.calculateTax.mock.calls[0]);
  });

  it('keeps the pick hidden, lets the artist swap, and reveals it only to the buyer after delivery', async () => {
    const res = await call(mystery(0));
    expect(res.status).toBe(200);
    const { data } = await res.json() as { data: { orderId: number } };
    const id = data.orderId;
    const db = d1(sqlite);
    sqlite.prepare("UPDATE orders SET status = 'pending' WHERE id = ?").run(id);

    expect(await updateOrderFulfilment(db, id, { status: 'ready_for_pickup' })).toMatchObject({ ok: false, status: 409 });
    expect((await getOrderWithDetails(id))?.items[0]).toMatchObject({ productName: 'Artist’s Pick · Winter', productSlug: '', productId: 0 });
    expect(await chooseArtistPick(db, id, otherId, 'I picked this for its darker finish.')).toBe(true);
    expect(rows('SELECT id, stock_qty FROM products WHERE id IN (?, ?) ORDER BY id', limitedId, otherId))
      .toEqual([{ id: limitedId, stock_qty: 2 }, { id: otherId, stock_qty: 1 }]);
    expect((await getOrderWithDetails(id, { showArtistPiece: true }))?.items[0].productId).toBe(otherId);

    expect(await revealArtistPick(db, id, 30)).toBe(false);
    expect(await updateOrderFulfilment(db, id, { status: 'delivered' })).toMatchObject({ ok: true });
    expect((await customerCollectionOrders(db, 30))[0]).toMatchObject({ product_id: null, artist_note: null, can_reveal: 1 });
    const coveredShelf = renderToStaticMarkup(await CollectionShelf());
    expect(coveredShelf).toContain('Reveal my piece');
    expect(coveredShelf).not.toContain('Ornament');

    expect(await revealArtistPick(db, id, 31)).toBe(false);
    expect(await revealArtistPick(db, id, 30)).toBe(true);
    expect((await customerCollectionOrders(db, 30))[0]).toMatchObject({ product_id: otherId, artist_note: 'I picked this for its darker finish.' });
    const openShelf = renderToStaticMarkup(await CollectionShelf());
    expect(openShelf).toContain('Ornament');
    expect(openShelf).toContain('I picked this for its darker finish.');
    expect(openShelf).toContain('Pick my next piece');


    const next = await call(mystery(0));
    expect(next.status).toBe(200);
    const nextOrder = await next.json() as { data: { orderId: number } };
    expect(rows('SELECT product_id FROM artist_pick_orders WHERE order_id = ?', nextOrder.data.orderId))
      .toEqual([{ product_id: limitedId }]);
    const directDuplicate = await call({ ...mystery(), artistPick: undefined, items: [{ productId: limitedId, qty: 1 }] });
    expect(directDuplicate.status).toBe(409);
    expect(await cancelPendingOrder(db, nextOrder.data.orderId)).toBe(true);

    sqlite.prepare("INSERT INTO orders (id, customer_id, status) VALUES (5999, 30, 'delivered')").run();
    sqlite.prepare('INSERT INTO order_items (order_id, product_id, quantity, unit_price) VALUES (5999, ?, 1, 58)').run(limitedId);
    expect((await call(mystery(0))).status).toBe(409);
  });
});
