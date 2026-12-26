// Discount codes (decided 2026-12-09): the maths, the rules a code must pass, the owner's form, and the
// checkout end to end against the real migrations (Stripe and Stripe Tax mocked; no network).
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
const stripe = vi.hoisted(() => ({
  createOrderPaymentIntent: vi.fn(async (p: { orderId: number; amountCents: number }) => ({ id: `pi_${p.orderId}`, client_secret: `pi_${p.orderId}_secret`, amount: p.amountCents, currency: 'usd', status: 'requires_payment_method', metadata: {} })),
}));
const tax = vi.hoisted(() => ({ on: false, calls: [] as { lines: { amountCents: number }[]; shipping: number }[] }));

vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { role: 'admin' } }) }));
vi.mock('@/lib/email/send', () => ({ sendOrderConfirmation: vi.fn(), sendAdminOrderAlert: vi.fn() }));
vi.mock('@/lib/stripe', async (orig) => ({ ...(await orig<typeof import('@/lib/stripe')>()), hasStripeKeys: () => true, createOrderPaymentIntent: stripe.createOrderPaymentIntent }));
vi.mock('@/lib/tax', async (orig) => ({
  ...(await orig<typeof import('@/lib/tax')>()),
  getTaxSettings: async () => ({ enabled: tax.on, pickupAddress: { line1: '1 Shop St', line2: null, city: 'Chico', state: 'CA', postal_code: '95926', country: 'US' } }),
  calculateTax: async (lines: { amountCents: number }[], shipping: number) => {
    tax.calls.push({ lines, shipping });
    const taxed = lines.reduce((s, l) => s + l.amountCents, 0) + shipping;
    return { taxCents: Math.round(taxed * 0.1), calculationId: 'taxcalc_1' };
  },
}));

const { normalizeCode, discountOff, spreadDiscount, describeDiscount } = await import('@/lib/checkout/discount');
const { orderSums } = await import('@/lib/checkout/pricing');
const { evaluateCode, cleanCode, createCode, setActive, deleteUnusedCode, listCodes } = await import('@/lib/discounts');
const { POST: checkout } = await import('@/app/api/checkout/session/route');
const { POST: codeRoute } = await import('@/app/api/checkout/code/route');
const { POST: taxRoute } = await import('@/app/api/checkout/tax/route');
const { saveMenu, savePiece } = await import('@/lib/catalog');

const TZ = 'America/Los_Angeles';
const settings = { shippingFlat: 8, freeShippingOver: 100, pickupEnabled: true, pickupNote: '', makerEmail: null, pickupDetails: '', salesCountMin: 10 };

describe('the maths', () => {
  it('reads codes in any case, and refuses odd ones', () => {
    expect(normalizeCode(' spring15 ')).toBe('SPRING15');
    expect(normalizeCode('a')).toBeNull();
    expect(normalizeCode('NO SPACES')).toBeNull();
    expect(normalizeCode(42)).toBeNull();
  });

  it('takes a percent or an amount off the pieces, never more than they cost', () => {
    expect(discountOff('percent', 15, 4000)).toBe(600);
    expect(discountOff('percent', 15, 3333)).toBe(500); // 499.95 rounds to the cent
    expect(discountOff('amount', 1000, 4000)).toBe(1000);
    expect(discountOff('amount', 5000, 4000)).toBe(4000);
    expect(discountOff('shipping', 0, 4000)).toBe(0);
    expect(describeDiscount('amount', 1050)).toBe('$10.50 off');
    expect(describeDiscount('amount', 1000)).toBe('$10 off');
  });

  it('spreads a discount over the lines so their shares add up exactly', () => {
    const shares = spreadDiscount([1000, 2000, 333], 500);
    expect(shares.reduce((s, c) => s + c, 0)).toBe(500);
    expect(shares).toEqual([150, 300, 50]);
    expect(spreadDiscount([100, 100, 100], 100).reduce((s, c) => s + c, 0)).toBe(100);
    expect(spreadDiscount([500], 900)).toEqual([500]);
  });

  it('looks at the pieces after the discount for the free-shipping threshold', () => {
    // $110 of pieces, $20 off: $90, under $100, so shipping is charged.
    expect(orderSums([11000], 'ship', settings, { discountCents: 2000, freeShipping: false })).toEqual({ subtotalCents: 11000, discountCents: 2000, taxableLines: [9000], shippingCents: 800 });
    expect(orderSums([5000], 'ship', settings, { discountCents: 0, freeShipping: true }).shippingCents).toBe(0);
    expect(orderSums([5000], 'ship', settings, null).shippingCents).toBe(800);
  });
});

// ── With the database ──────────────────────────────────────────────────────────────────────

let mugId: number;
let pinId: number;

beforeEach(async () => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  sqlite.exec('UPDATE shop_settings SET live = 1, shipping_flat = 8, free_shipping_over = 100');
  const db = d1(sqlite);
  const menu = await saveMenu(db, { title: 'Winter', slug: '', served: '', status: 'current', accent: '#6F9180', note: '', cover: null, courses: [] });
  const common = { menuId: menu, course: '', short: '', story: '', material: '', care: '', images: [], finishes: [], sizes: [], personalization: null, visible: true, stock: { kind: 'made-to-order' as const, leadDays: 7 } };
  mugId = await savePiece(db, { ...common, name: 'Mug', price: 40 });
  pinId = await savePiece(db, { ...common, name: 'Pin', price: 1 });
  stripe.createOrderPaymentIntent.mockClear();
  tax.on = false;
  tax.calls = [];
});

const make = async (body: Record<string, unknown>) => {
  const c = cleanCode({ kind: 'percent', value: '15', ...body }, TZ);
  if (!c.ok) throw new Error(c.error);
  expect(await createCode(d1(sqlite), c.value)).toBe(true);
};
const req = (url: string, body: unknown) =>
  new Request(`http://localhost${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json', origin: 'http://localhost', 'cf-connecting-ip': `198.51.100.${Math.floor(Math.random() * 200)}` }, body: JSON.stringify(body) });
const order = (code: string | undefined, email = 'ann@example.com', items = [{ productId: mugId, qty: 1 }]) =>
  checkout(req('/api/checkout/session', { items, fulfillment: 'pickup', customer: { name: 'Ann', email }, ...(code ? { discountCode: code } : {}) }));
const paid = (id: number) => sqlite.exec(`UPDATE orders SET status = 'pending' WHERE id = ${id}`);

describe('the rules', () => {
  it('works between its first and last day on the site’s clock; the last day counts in full', async () => {
    await make({ code: 'WEEKEND', startDay: '2027-03-06', endDay: '2027-03-07' });
    const at = (iso: string) => evaluateCode(d1(sqlite), 'weekend', { subtotalCents: 4000, now: new Date(iso) });
    expect(await at('2027-03-06T07:59:00Z')).toMatchObject({ ok: false, error: /not active yet/ }); // 11:59 pm on the 5th in California
    expect(await at('2027-03-06T08:00:00Z')).toMatchObject({ ok: true });
    expect(await at('2027-03-08T07:59:00Z')).toMatchObject({ ok: true }); // 11:59 pm on the 7th
    expect(await at('2027-03-08T08:00:00Z')).toMatchObject({ ok: false, error: /ended/ });
  });

  it('needs its minimum order, and stops when switched off', async () => {
    await make({ code: 'BIG', minOrder: '50' });
    expect(await evaluateCode(d1(sqlite), 'BIG', { subtotalCents: 4000 })).toMatchObject({ ok: false, error: /\$50 or more/ });
    expect(await evaluateCode(d1(sqlite), 'BIG', { subtotalCents: 5000 })).toMatchObject({ ok: true, applied: { discountCents: 750, label: '15% off' } });
    const id = (await listCodes(d1(sqlite)))[0].id;
    await setActive(d1(sqlite), id, false);
    expect(await evaluateCode(d1(sqlite), 'BIG', { subtotalCents: 5000 })).toMatchObject({ ok: false, error: /not active/ });
  });

  it('counts only paid orders as uses (a refund still counts), and once per customer by email', async () => {
    await make({ code: 'TWO', maxUses: '2', oncePerCustomer: true });
    const first = (await (await order('TWO', 'ann@example.com')).json()) as { data: { orderId: number } };
    // Not paid yet: uses nothing up.
    expect((await listCodes(d1(sqlite)))[0].uses).toBe(0);
    paid(first.data.orderId);
    expect((await listCodes(d1(sqlite)))[0].uses).toBe(1);
    // The same buyer, in another case: refused.
    expect((await order('TWO', 'ANN@example.com')).status).toBe(422);
    const second = (await (await order('TWO', 'bo@example.com')).json()) as { data: { orderId: number } };
    sqlite.exec(`UPDATE orders SET status = 'refunded' WHERE id = ${second.data.orderId}`);
    const third = await order('TWO', 'cy@example.com');
    expect(third.status).toBe(422);
    expect(((await third.json()) as { error: string }).error).toMatch(/used up/);
  });

  it('turns away an unknown code without saying whether it exists', async () => {
    expect(await evaluateCode(d1(sqlite), 'NOPE', { subtotalCents: 4000 })).toEqual({ ok: false, error: 'That code does not work. Check the spelling.' });
  });
});

describe('checkout with a code', () => {
  it('takes the discount off the pieces, stores it on the order and charges the rest', async () => {
    await make({ code: 'SPRING15' });
    const res = await order('spring15');
    const json = (await res.json()) as { data: { orderId: number; amountCents: number } };
    expect(json.data.amountCents).toBe(3400);
    expect(stripe.createOrderPaymentIntent).toHaveBeenCalledWith(expect.objectContaining({ amountCents: 3400, discountCode: 'SPRING15' }));
    expect(sqlite.prepare('SELECT total_amount, discount_code, discount_amount FROM orders').all()).toEqual([{ total_amount: 34, discount_code: 'SPRING15', discount_amount: 6 }]);
  });

  it('taxes the discounted pieces, and a free-shipping code makes shipping 0', async () => {
    tax.on = true;
    await make({ code: 'SHIPFREE', kind: 'shipping' });
    await make({ code: 'TEN', kind: 'amount', value: '10' });
    const ship = { name: 'Ann', address: { line1: '1 Main St', city: 'Chico', state: 'CA', postal_code: '95926', country: 'US' } };
    const two = [{ productId: mugId, qty: 1 }, { productId: mugId, qty: 1 }];
    const a = (await (await checkout(req('/api/checkout/session', { items: two, fulfillment: 'ship', customer: { name: 'Ann', email: 'a@x.co' }, shipping: ship, discountCode: 'TEN' }))).json()) as { data: { amountCents: number } };
    // $80 - $10 = $70 (under $100: shipping $8); tax 10% of 70 + 8.
    expect(tax.calls.at(-1)).toEqual({ lines: [{ amountCents: 3500, reference: `piece-${mugId}` }, { amountCents: 3500, reference: `piece-${mugId}` }], shipping: 800 });
    expect(a.data.amountCents).toBe(7000 + 800 + 780);
    const b = (await (await checkout(req('/api/checkout/session', { items: [{ productId: mugId, qty: 1 }], fulfillment: 'ship', customer: { name: 'Ann', email: 'b@x.co' }, shipping: ship, discountCode: 'SHIPFREE' }))).json()) as { data: { amountCents: number } };
    expect(tax.calls.at(-1)!.shipping).toBe(0);
    expect(b.data.amountCents).toBe(4000 + 400);
    // The preview says the same, given the code check's pass for the code (lib/checkout/code-token.ts; never the code).
    vi.stubEnv('AUTH_SECRET', `test-secret-${'x'.repeat(40)}`);
    const checked = (await (await codeRoute(req('/api/checkout/code', { code: 'TEN', items: two }))).json()) as { data: { pass: string } };
    const preview = (await (await taxRoute(req('/api/checkout/tax', { items: two, fulfillment: 'ship', address: ship.address, codePass: checked.data.pass }))).json()) as { data: { taxCents: number } };
    expect(preview.data.taxCents).toBe(780);
    vi.unstubAllEnvs();
  });

  it('refuses a code that would bring the order under $0.50', async () => {
    await make({ code: 'ALLOFF', kind: 'percent', value: '100' });
    const res = await order('ALLOFF', 'a@x.co', [{ productId: pinId, qty: 1 }]);
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: string }).error).toMatch(/\$0\.50/);
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM orders').all()).toEqual([{ n: 0 }]);
  });

  it('the code box asks the server, which prices the cart itself', async () => {
    await make({ code: 'SPRING15' });
    vi.stubEnv('AUTH_SECRET', '');
    const r = await codeRoute(req('/api/checkout/code', { code: 'Spring15', items: [{ productId: mugId, qty: 2 }] }));
    // With a pass for the previews (null here: this test site has no AUTH_SECRET; lib/checkout/code-token.ts).
    expect(((await r.json()) as { data: unknown }).data).toEqual({ code: 'SPRING15', kind: 'percent', discountCents: 1200, freeShipping: false, label: '15% off', pass: null });
    expect((await codeRoute(req('/api/checkout/code', { code: 'NOPE', items: [{ productId: mugId, qty: 1 }] }))).status).toBe(422);
  });
});

describe('the owner’s form', () => {
  it('checks every field', () => {
    expect(cleanCode({ code: 'x', kind: 'percent', value: '10' }, TZ)).toMatchObject({ ok: false });
    expect(cleanCode({ code: 'OK1', kind: 'percent', value: '120' }, TZ)).toMatchObject({ ok: false });
    expect(cleanCode({ code: 'OK1', kind: 'amount', value: '0' }, TZ)).toMatchObject({ ok: false });
    expect(cleanCode({ code: 'OK1', kind: 'percent', value: '10', startDay: '2027-03-08', endDay: '2027-03-07' }, TZ)).toMatchObject({ ok: false, error: /before the first/ });
    expect(cleanCode({ code: 'OK1', kind: 'shipping', maxUses: '1.5' }, TZ)).toMatchObject({ ok: false });
    expect(cleanCode({ code: 'ok1', kind: 'amount', value: '12.5', minOrder: '30' }, TZ)).toMatchObject({ ok: true, value: { code: 'OK1', value: 1250, minOrderCents: 3000 } });
  });

  it('keeps a code that orders used; deletes one nobody used', async () => {
    await make({ code: 'USED' });
    await make({ code: 'FRESH' });
    await order('USED');
    const ids = Object.fromEntries((await listCodes(d1(sqlite))).map((c) => [c.code, c.id]));
    expect(await deleteUnusedCode(d1(sqlite), ids.USED)).toBe('used');
    expect(await deleteUnusedCode(d1(sqlite), ids.FRESH)).toBe('deleted');
    expect(await createCode(d1(sqlite), (cleanCode({ code: 'USED', kind: 'shipping' }, TZ) as { ok: true; value: Parameters<typeof createCode>[1] }).value)).toBe(false);
  });
});
