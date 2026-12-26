// Sales tax through Stripe Tax: what we send Stripe, recording and reversing transactions, and that
// checkout adds the tax to the order only when it's turned on (and refuses if Stripe can't price it).
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => null }));
vi.mock('@/lib/email/send', () => ({ sendOrderConfirmation: vi.fn(), sendAdminOrderAlert: vi.fn() }));
const pi = vi.hoisted(() => ({ create: vi.fn(async () => ({ id: 'pi_1', client_secret: 'cs_1' })) }));
vi.mock('@/lib/stripe', async (orig) => ({
  ...(await orig<typeof import('@/lib/stripe')>()),
  hasStripeKeys: () => true,
  createOrderPaymentIntent: pi.create,
}));

const { calculateTax, recordTaxTransaction, reverseTaxForRefund, saveTaxSettings, SHIPPING_TAX_CODE } = await import('@/lib/tax');
const { POST: checkout } = await import('@/app/api/checkout/session/route');
const { saveMenu, savePiece } = await import('@/lib/catalog');

let fetchMock: ReturnType<typeof vi.fn>;
const sent = () => fetchMock.mock.calls.map(([url, init]) => ({ url: String(url), body: new URLSearchParams(String(init?.body ?? '')), headers: init?.headers }));
const stripeReply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

let pieceId: number;
beforeEach(async () => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  sqlite.exec('UPDATE shop_settings SET live = 1');
  const db = d1(sqlite);
  const menu = await saveMenu(db, { title: 'Winter', slug: '', served: '', status: 'current', accent: '#6F9180', note: '', cover: null, courses: [] });
  pieceId = await savePiece(db, { menuId: menu, course: '', short: '', story: '', material: '', care: '', images: [], finishes: [], sizes: [], personalization: null, visible: true, name: 'Lantern', price: 100, stock: { kind: 'made-to-order', leadDays: 7 } });
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_x');
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  pi.create.mockClear();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const chico = { line1: '1 Main St', city: 'Chico', state: 'CA', postal_code: '95926', country: 'US' };
const order = (fulfillment: 'ship' | 'pickup') =>
  checkout(new Request('http://localhost/api/checkout/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', origin: 'http://localhost', 'cf-connecting-ip': `198.51.100.${Math.floor(Math.random() * 200)}` },
    body: JSON.stringify({
      items: [{ productId: pieceId, qty: 2 }], fulfillment, customer: { name: 'A', email: 'a@x.co' },
      ...(fulfillment === 'ship' ? { shipping: { name: 'A', address: { ...chico, line1: '9 Oak St' } } } : {}),
    }),
  }));
const rows = (sql: string) => sqlite.prepare(sql).all();

describe('Stripe Tax calls', () => {
  it('prices lines and shipping separately, tax exclusive, at the given address', async () => {
    fetchMock.mockResolvedValueOnce(stripeReply({ id: 'taxcalc_1', tax_amount_exclusive: 1850 }));
    const q = await calculateTax([{ amountCents: 20000, reference: 'piece-1' }], 800, chico);
    expect(q).toEqual({ taxCents: 1850, calculationId: 'taxcalc_1', shippingTaxCents: 0 });
    // The shipping's own tax, when Stripe reports it (the first-order refund gives back the pieces' tax only).
    fetchMock.mockResolvedValueOnce(stripeReply({ id: 'taxcalc_2', tax_amount_exclusive: 1930, shipping_cost: { amount: 1000, amount_tax: 80 } }));
    expect(await calculateTax([{ amountCents: 20000, reference: 'piece-1' }], 1000, { line1: '1 Main St', line2: null, city: 'Chico', state: 'CA', postal_code: '95926', country: 'US' })).toEqual({ taxCents: 1930, calculationId: 'taxcalc_2', shippingTaxCents: 80 });
    const [{ url, body }] = sent();
    expect(url).toBe('https://api.stripe.com/v1/tax/calculations');
    expect(body.get('line_items[0][amount]')).toBe('20000');
    expect(body.get('line_items[0][tax_behavior]')).toBe('exclusive');
    expect(body.get('shipping_cost[amount]')).toBe('800');
    expect(body.get('shipping_cost[tax_code]')).toBe(SHIPPING_TAX_CODE);
    expect(body.get('customer_details[address][postal_code]')).toBe('95926');
    expect(body.get('customer_details[address_source]')).toBe('shipping');
  });

  it('records a transaction once per order (idempotency key) and reverses refunds as partial amounts', async () => {
    fetchMock.mockResolvedValueOnce(stripeReply({ id: 'tax_tx_1' }));
    expect(await recordTaxTransaction('taxcalc_1', 7)).toBe('tax_tx_1');
    expect(sent()[0].body.get('reference')).toBe('3d4u-order-7');
    expect((sent()[0].headers as Record<string, string>)['Idempotency-Key']).toBe('tax-tx-7');

    sqlite.exec(`INSERT INTO orders (id, customer_id, status, total_amount, tax_transaction_id) VALUES (7, NULL, 'pending', 218.5, 'tax_tx_1')`);
    fetchMock.mockResolvedValueOnce(stripeReply({ id: 'tax_rev_1' }));
    await reverseTaxForRefund(d1(sqlite), 7, 5000, 5000);
    const rev = sent()[1].body;
    expect(rev.get('mode')).toBe('partial');
    expect(rev.get('flat_amount')).toBe('-5000');
    expect(rev.get('reference')).toBe('3d4u-order-7-refund-5000');
    // No transaction (tax was off): nothing is sent.
    sqlite.exec(`INSERT INTO orders (id, customer_id, status, total_amount) VALUES (8, NULL, 'pending', 10)`);
    await reverseTaxForRefund(d1(sqlite), 8, 1000, 1000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('a failed reversal is logged, never thrown (the refund already happened)', async () => {
    sqlite.exec(`INSERT INTO orders (id, customer_id, status, total_amount, tax_transaction_id) VALUES (9, NULL, 'pending', 10, 'tax_tx_9')`);
    fetchMock.mockResolvedValueOnce(stripeReply({ error: { message: 'nope' } }, 400));
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(reverseTaxForRefund(d1(sqlite), 9, 500, 500)).resolves.toBeUndefined();
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
});

describe('checkout with sales tax', () => {
  // Two $100 pieces: over the free-shipping threshold, so shipping is $0.
  it('off (the default): no Stripe Tax call and no tax on the order', async () => {
    const res = await order('ship');
    expect(res.status).toBe(200);
    // No Stripe Tax call (the payment's own Stripe account is read once: lib/stripe.ts stripeAccount).
    expect(fetchMock.mock.calls.map((c) => String(c[0])).filter((u) => !u.endsWith('/v1/account'))).toEqual([]);
    expect(rows('SELECT total_amount, tax_amount, tax_calculation_id FROM orders')).toEqual([{ total_amount: 200, tax_amount: 0, tax_calculation_id: null }]);
  });

  it('on: the tax is added to the order and the PaymentIntent; shipped orders use the delivery address', async () => {
    await saveTaxSettings(d1(sqlite), { enabled: true, pickupAddress: chico });
    fetchMock.mockResolvedValueOnce(stripeReply({ id: 'taxcalc_9', tax_amount_exclusive: 1850 }));
    const res = await order('ship');
    expect(res.status).toBe(200);
    expect(sent()[0].body.get('customer_details[address][line1]')).toBe('9 Oak St');
    expect(rows('SELECT total_amount, tax_amount, tax_calculation_id FROM orders')).toEqual([{ total_amount: 218.5, tax_amount: 18.5, tax_calculation_id: 'taxcalc_9' }]);
    expect(pi.create).toHaveBeenCalledWith(expect.objectContaining({ amountCents: 21850 }));
  });

  it('on: pickup orders are taxed at the pickup address', async () => {
    await saveTaxSettings(d1(sqlite), { enabled: true, pickupAddress: chico });
    fetchMock.mockResolvedValueOnce(stripeReply({ id: 'taxcalc_p', tax_amount_exclusive: 1850 }));
    expect((await order('pickup')).status).toBe(200);
    expect(sent()[0].body.get('customer_details[address][line1]')).toBe('1 Main St');
    expect(sent()[0].body.get('shipping_cost[amount]')).toBe('0');
  });

  it('on: if Stripe cannot price the tax, the order is refused (never taken without tax)', async () => {
    await saveTaxSettings(d1(sqlite), { enabled: true, pickupAddress: chico });
    fetchMock.mockResolvedValueOnce(stripeReply({ error: { message: 'down' } }, 500));
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await order('ship')).status).toBe(503);
    expect(rows('SELECT COUNT(*) AS n FROM orders')).toEqual([{ n: 0 }]);
    err.mockRestore();
  });
});
