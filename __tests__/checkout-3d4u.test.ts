// 4U3D checkout: line pricing, shipping rules, and the session route end to end against the
// real migrations (Stripe mocked; no network).
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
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
  cancelPaymentIntent: vi.fn(async () => {}),
}));

vi.mock('@/lib/db', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
const authState = vi.hoisted(() => ({ session: null as null | { user: { role: string } } }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => authState.session }));
vi.mock('@/lib/email/send', () => ({ sendOrderConfirmation: vi.fn(), sendAdminOrderAlert: vi.fn() }));
vi.mock('@/lib/stripe', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/stripe')>()),
  hasStripeKeys: () => true,
  createOrderPaymentIntent: stripe.createOrderPaymentIntent,
  retrievePaymentIntent: stripe.retrievePaymentIntent,
  cancelPaymentIntent: stripe.cancelPaymentIntent,
}));

import { POST } from '@/app/api/checkout/session/route';
import { priceLine, shippingFor } from '@/lib/checkout/pricing';
import { saveMenu, savePiece, getPieceById } from '@/lib/catalog';
import { syncOrderPayment } from '@/lib/payments';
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
const call = (body: unknown) =>
  POST(new Request('http://localhost/api/checkout/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', origin: 'http://localhost', 'cf-connecting-ip': `198.51.100.${Math.floor(Math.random() * 200)}` },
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
