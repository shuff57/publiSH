// Automatic discounts (customer tools 8, owner 2026-12-13): rules that apply at checkout without a code. One discount per
// order, the one that leaves the lowest total before tax (no discount, each rule, or a typed code; a tie goes to the code);
// before tax, a free piece's price on its own line; private listings left out; never under the smallest charge; the
// order keeps the rule's words as they were. Stripe, Stripe Tax and email are mocked; made-up shop data only.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import { TEST_SITES } from './helpers/test-sites';
import { SITES, type SiteConfig } from '@/lib/sites';

// Every made-up site takes orders by message or sells nothing, so a made-up shop with its own checkout, for this file only.
const testpottery: SiteConfig = { ...TEST_SITES.testcandles, key: 'testpottery', name: 'Test Pottery', orderBy: undefined, classes: undefined, previousHosts: [], legal: { ...TEST_SITES.testcandles.legal, siteUrl: 'https://testpottery.lefthanddev.com' } };
if (!('testpottery' in SITES)) (SITES as Record<string, SiteConfig>).testpottery = testpottery;

let sqlite: DatabaseSync;
let session: unknown = { user: { role: 'admin' } };
const stripe = vi.hoisted(() => ({
  refunds: [] as { paymentIntentId: string; amountCents: number }[],
  createOrderPaymentIntent: vi.fn(async (p: { orderId: number; amountCents: number; discountCode?: string | null }) => ({ id: `pi_${p.orderId}`, client_secret: `pi_${p.orderId}_secret`, amount: p.amountCents, currency: 'usd', status: 'requires_payment_method', metadata: {} })),
}));
const tax = vi.hoisted(() => ({ on: false, calls: [] as { lines: { amountCents: number }[]; shipping: number }[] }));

vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));
vi.mock('@/lib/email/send', () => ({ sendOrderConfirmation: vi.fn(), sendAdminOrderAlert: vi.fn() }));
vi.mock('@/lib/stripe', async (orig) => ({
  ...(await orig<typeof import('@/lib/stripe')>()),
  hasStripeKeys: () => true,
  createOrderPaymentIntent: stripe.createOrderPaymentIntent,
  createRefund: async (p: { paymentIntentId: string; amountCents: number }) => (stripe.refunds.push(p), { id: 're_1', status: 'succeeded', amount: p.amountCents }),
}));
vi.mock('@/lib/tax', async (orig) => ({
  ...(await orig<typeof import('@/lib/tax')>()),
  getTaxSettings: async () => ({ enabled: tax.on, pickupAddress: { line1: '1 Shop St', line2: null, city: 'Chico', state: 'CA', postal_code: '95926', country: 'US' } }),
  calculateTax: async (lines: { amountCents: number }[], shipping: number) => {
    tax.calls.push({ lines, shipping });
    const taxed = lines.reduce((s, l) => s + l.amountCents, 0) + shipping;
    return { taxCents: Math.round(taxed * 0.1), calculationId: 'taxcalc_1' };
  },
}));

const engine = await import('@/lib/checkout/auto-discount');
const { orderSums } = await import('@/lib/checkout/pricing');
const store = await import('@/lib/auto-discounts');
const { cleanCode, createCode } = await import('@/lib/discounts');
const { POST: checkout } = await import('@/app/api/checkout/session/route');
const { POST: preview } = await import('@/app/api/checkout/discount/route');
const { POST: taxRoute } = await import('@/app/api/checkout/tax/route');
const { POST: codeRoute } = await import('@/app/api/checkout/code/route');
const passes = await import('@/lib/checkout/code-token');
const adminNew = await import('@/app/api/admin/auto-discounts/route');
const adminOne = await import('@/app/api/admin/auto-discounts/[id]/route');
const { saveMenu, savePiece } = await import('@/lib/catalog');

const TZ = 'America/Los_Angeles';
const settings = { shippingFlat: 8, freeShippingOver: 50, pickupEnabled: true, pickupNote: '', makerEmail: null, pickupDetails: '', salesCountMin: 10 };
type Line = import('@/lib/checkout/auto-discount').DiscountLine;
const line = (unitCents: number, qty = 1, menuId: number | null = 1, priv = false): Line => ({ cents: unitCents * qty, unitCents, qty, menuId, private: priv });
const rule = (r: Partial<import('@/lib/checkout/auto-discount').AutoRule>) => ({ id: 1, kind: 'spend_percent' as const, value: 10, minOrderCents: null, buyQty: null, menuId: null, ...r });

describe('the rules', () => {
  it('say what they do', () => {
    expect(engine.describeAuto(rule({ minOrderCents: 5000 }))).toBe('10% off orders of $50 or more');
    expect(engine.describeAuto(rule({}))).toBe('10% off every order');
    expect(engine.describeAuto(rule({ kind: 'spend_amount', value: 550, minOrderCents: 4000 }))).toBe('$5.50 off orders of $40 or more');
    expect(engine.describeAuto(rule({ kind: 'buy_get', buyQty: 2, menuTitle: 'Winter' }))).toBe('Buy 2, get 1 free on Winter (the cheapest pieces are free)');
    expect(engine.describeAuto(rule({ kind: 'buy_get', buyQty: 1 }))).toBe('Buy 1, get 1 free (the cheapest pieces are free)');
    expect(engine.describeAuto(rule({ kind: 'first_order', value: 10 }))).toBe('10% back on a first order, after paying');
    expect(engine.describeAuto(rule({ kind: 'first_order', value: 10, minOrderCents: 5000 }))).toBe('10% back on a first order of $50 or more, after paying');
  });

  it('over a spend: only past the minimum, spread over the lines, private listings neither counted nor discounted', () => {
    const r = rule({ minOrderCents: 5000 });
    expect(engine.ruleShares(r, [line(4000)])).toBeNull();
    expect(engine.ruleShares(r, [line(4000), line(2000, 1, null, true)])).toBeNull(); // the private $20 doesn't count
    const shares = engine.ruleShares(r, [line(4000), line(2000), line(9000, 1, null, true)])!;
    expect(shares).toEqual([400, 200, 0]);
    expect(engine.ruleShares(rule({ kind: 'spend_amount', value: 500, minOrderCents: 4000 }), [line(3000), line(1000)])).toEqual([375, 125]);
  });

  it('buy X get 1: the cart’s cheapest pieces are free (one for every X+1), each on its own line, only on the rule’s menu', () => {
    const r = rule({ kind: 'buy_get', buyQty: 2, value: 0 });
    // $30 ×2 and $10 ×1: the $10 is free, its whole line.
    expect(engine.ruleShares(r, [line(3000, 2), line(1000)])).toEqual([0, 1000]);
    // Six at $12: two groups of three, two free.
    expect(engine.ruleShares(r, [line(1200, 6)])).toEqual([2400]);
    // Five at $12: one full group only.
    expect(engine.ruleShares(r, [line(1200, 5)])).toEqual([1200]);
    expect(engine.ruleShares(r, [line(1200, 2)])).toBeNull();
    // On menu 2 only: the menu-1 pieces don't count.
    expect(engine.ruleShares({ ...r, menuId: 2 }, [line(3000, 2, 1), line(1000, 1, 2)])).toBeNull();
    expect(engine.ruleShares({ ...r, menuId: 2 }, [line(3000, 2, 2), line(1000, 1, 2), line(500, 3, 1)])).toEqual([0, 1000, 0]);
    // A private listing is never free.
    expect(engine.ruleShares(r, [line(3000, 2), line(1000, 1, null, true)])).toBeNull();
  });

  it('buy X get 1 frees the cheapest overall, not the cheaper of each pair from the top (owner, 2026-12-13)', () => {
    const one = rule({ kind: 'buy_get', buyQty: 1, value: 0 });
    // $10, $9, $2, $1 with buy 1 get 1: two free, the $2 and the $1 (never the $9).
    expect(engine.ruleShares(one, [line(1000), line(900), line(200), line(100)])).toEqual([0, 0, 200, 100]);
    // Mixed lines and quantities, buy 2 get 1: 7 pieces, two free, the two cheapest units ($3 and $3, from the 3-pack).
    expect(engine.ruleShares(rule({ kind: 'buy_get', buyQty: 2, value: 0 }), [line(2500, 2), line(300, 3), line(1200, 2)])).toEqual([0, 600, 0]);
    // Buy 1 get 1 on 5 pieces: two free, the two cheapest (both from the cheaper line).
    expect(engine.ruleShares(one, [line(800, 3), line(450, 2)])).toEqual([0, 900]);
    // Never every piece: one paid piece for every free one at least.
    const all = engine.ruleShares(one, [line(500, 9)])!;
    expect(all).toEqual([2000]);
  });

  it('a line made free goes to $0 and the order still adds up', () => {
    const shares = engine.ruleShares(rule({ kind: 'buy_get', buyQty: 1, value: 0 }), [line(2000), line(500)])!;
    const sums = orderSums([2000, 500], 'pickup', settings, { discountCents: 500, freeShipping: false, shares });
    expect(sums.taxableLines).toEqual([2000, 0]);
    expect(sums.discountCents).toBe(500);
    // Shares that don't fit the lines are not trusted: spread instead.
    expect(orderSums([2000, 500], 'pickup', settings, { discountCents: 500, freeShipping: false, shares: [600, -100] }).taxableLines).toEqual([1600, 400]);
    expect(orderSums([2000, 500], 'pickup', settings, { discountCents: 500, freeShipping: false, shares: [0, 900] }).taxableLines).toEqual([1600, 400]);
  });
});

describe('choosing the one discount', () => {
  const code = (cents: number, freeShipping = false) => ({ code: 'TEN', kind: freeShipping ? ('shipping' as const) : ('amount' as const), discountCents: cents, freeShipping, label: freeShipping ? 'Free shipping' : '$10 off' });

  it('the lowest total before tax wins: a discount that would lose free shipping is not used', () => {
    // Free shipping from $50 (after the discount), $8 shipping. $52 of pieces with 10% off would be $46.80 + $8 = $54.80;
    // without it, $52 and free shipping. No discount wins.
    const c = engine.chooseDiscount([line(5200)], [rule({})], null, 'ship', settings);
    expect(c.chosen.source).toBe('none');
    expect(c.chosen.subtotalCents - c.chosen.discountCents + c.chosen.shippingCents).toBe(5200);
    // $70 of pieces: 10% off is $63 with free shipping still: the rule wins.
    const d = engine.chooseDiscount([line(7000)], [rule({})], null, 'ship', settings);
    expect(d.chosen).toMatchObject({ source: 'auto', ruleId: 1, discountCents: 700, shippingCents: 0, label: '10% off every order' });
  });

  it('the code or the rule, whichever saves more; never both; a tie goes to the code', () => {
    const lines = [line(10000)];
    const better = engine.chooseDiscount(lines, [rule({})], code(1500), 'pickup', settings);
    expect(better.chosen).toMatchObject({ source: 'code', code: 'TEN', discountCents: 1500 });
    expect(better.codeLost).toBe(false);
    const worse = engine.chooseDiscount(lines, [rule({})], code(500), 'pickup', settings);
    expect(worse.chosen).toMatchObject({ source: 'auto', discountCents: 1000 });
    expect(worse.codeLost).toBe(true);
    const tie = engine.chooseDiscount(lines, [rule({})], code(1000), 'pickup', settings);
    expect(tie.chosen.source).toBe('code');
    // A code that saves exactly what it costs in lost free shipping ties no discount: the code (the buyer typed it).
    const even = engine.chooseDiscount([line(5000)], [], code(800), 'ship', settings);
    expect(even.chosen.source).toBe('code');
    expect(even.codeLost).toBe(false);
    // A free-shipping code is worth the shipping it saves.
    const ship = engine.chooseDiscount([line(3000)], [rule({ value: 5 })], code(0, true), 'ship', settings);
    expect(ship.chosen.source).toBe('code'); // $8 saved beats $1.50
  });

  it('several rules: only the best; a tie keeps the rule made first', () => {
    const rules = [rule({ id: 7, value: 10 }), rule({ id: 3, kind: 'spend_amount', value: 1000, minOrderCents: 5000 })];
    const c = engine.chooseDiscount([line(10000)], rules, null, 'pickup', settings);
    expect(c.chosen).toMatchObject({ ruleId: 3, discountCents: 1000 }); // $10 both ways: id 3 is older
    const d = engine.chooseDiscount([line(20000)], rules, null, 'pickup', settings);
    expect(d.chosen).toMatchObject({ ruleId: 7, discountCents: 2000 });
  });

  it('never under the smallest charge, never everything free, never first order at checkout', () => {
    // 90% off a 50-cent order would be 5 cents: skipped.
    expect(engine.chooseDiscount([line(50)], [rule({ value: 90 })], null, 'pickup', settings).chosen.source).toBe('none');
    // $5 off $5 of pieces would make every piece free: skipped.
    expect(engine.chooseDiscount([line(500)], [rule({ kind: 'spend_amount', value: 500 })], null, 'ship', settings).chosen.source).toBe('none');
    expect(engine.chooseDiscount([line(10000)], [rule({ kind: 'first_order', value: 50 })], null, 'pickup', settings).chosen.source).toBe('none');
    // A code under the smallest charge is flagged (the route refuses it unless a rule applies instead).
    const small = engine.chooseDiscount([line(100)], [], { code: 'BIG', kind: 'amount', discountCents: 90, freeShipping: false, label: '$0.90 off' }, 'pickup', settings);
    expect(small.codeTooSmall).toBe(true);
    expect(small.chosen.source).toBe('none');
  });
});

// ── With the database ──────────────────────────────────────────────────────────────────────

let mugId: number;
let pinId: number;
let winter: number;
beforeEach(async () => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  sqlite.exec('UPDATE shop_settings SET live = 1, shipping_flat = 8, free_shipping_over = 50');
  const db = d1(sqlite);
  winter = await saveMenu(db, { title: 'Winter', slug: '', served: '', status: 'current', accent: '#6F9180', note: '', cover: null, courses: [] });
  const common = { menuId: winter, course: '', short: '', story: '', material: '', care: '', images: [], finishes: [], sizes: [], personalization: null, visible: true, stock: { kind: 'made-to-order' as const, leadDays: 7 } };
  mugId = await savePiece(db, { ...common, name: 'Mug', price: 30 });
  pinId = await savePiece(db, { ...common, name: 'Pin', price: 10 });
  stripe.createOrderPaymentIntent.mockClear();
  tax.on = false;
  tax.calls = [];
  session = { user: { role: 'admin' } };
  vi.unstubAllEnvs();
  vi.stubEnv('SITE', 'testpottery');
});

const req = (url: string, body: unknown, origin = 'http://localhost') =>
  new Request(`http://localhost${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json', origin, 'cf-connecting-ip': `198.51.100.${Math.floor(Math.random() * 200)}` }, body: JSON.stringify(body) });
const makeRule = async (body: Record<string, unknown>) => {
  const c = store.cleanRule(body, TZ);
  if (!c.ok) throw new Error(c.error);
  const r = await store.createRule(d1(sqlite), c.value);
  if (!r.ok) throw new Error(r.error);
  return r.id;
};
const pay = async (items: { productId: number; qty: number }[], extra: Record<string, unknown> = {}) =>
  (await (await checkout(req('/api/checkout/session', { items, fulfillment: 'pickup', customer: { name: 'Ann', email: 'ann@example.com' }, ...extra }))).json()) as { success: boolean; error?: string; data: { orderId: number; amountCents: number } };
const orderRow = (id: number) => sqlite.prepare('SELECT * FROM orders WHERE id = ?').all(id)[0] as Record<string, unknown>;

describe('at checkout', () => {
  it('the charge, the order and Stripe follow the rule; the order keeps the rule’s words', async () => {
    const id = await makeRule({ kind: 'spend_percent', value: '10', minOrder: '50' });
    const r = await pay([{ productId: mugId, qty: 2 }]);
    expect(r.data.amountCents).toBe(5400); // $60 less 10%
    const o = orderRow(r.data.orderId);
    expect(o).toMatchObject({ discount_code: null, discount_amount: 6, auto_discount_id: id, auto_discount_label: '10% off orders of $50 or more' });
    expect(stripe.createOrderPaymentIntent.mock.calls[0][0]).toMatchObject({ amountCents: 5400, discountCode: null });
    // Edited or deleted later: the order's words stay.
    sqlite.exec(`UPDATE auto_discounts SET value = 25, min_order_cents = 1000 WHERE id = ${id}`);
    await store.deleteRule(d1(sqlite), id);
    expect(orderRow(r.data.orderId).auto_discount_label).toBe('10% off orders of $50 or more');
  });

  it('a code that saves less is not used, nor counted as used, nor sent to Stripe', async () => {
    await makeRule({ kind: 'spend_percent', value: '20' });
    const c = cleanCode({ code: 'FIVE', kind: 'amount', value: '5', maxUses: '1' }, TZ);
    if (!c.ok) throw new Error(c.error);
    await createCode(d1(sqlite), c.value);
    const r = await pay([{ productId: mugId, qty: 2 }], { discountCode: 'FIVE' });
    expect(r.data.amountCents).toBe(4800);
    expect(orderRow(r.data.orderId)).toMatchObject({ discount_code: null, auto_discount_label: '20% off every order' });
    expect(stripe.createOrderPaymentIntent.mock.calls[0][0].discountCode).toBeNull();
    // The code's one use is still there.
    sqlite.exec(`UPDATE orders SET status = 'processing'`);
    const again = await pay([{ productId: pinId, qty: 1 }], { discountCode: 'FIVE' });
    expect(again.success).toBe(true);
    expect(orderRow(again.data.orderId).discount_code).toBe('FIVE');
  });

  it('buy 2 get 1: the free piece’s line carries its whole price; tax sees it at $0 and Stripe Tax is never sent it', async () => {
    tax.on = true;
    await makeRule({ kind: 'buy_get', buyQty: '2' });
    const r = await pay([{ productId: mugId, qty: 2 }, { productId: pinId, qty: 1 }]);
    expect(r.data.amountCents).toBe(6000 + 600); // $60 of mugs, the $10 pin free, 10% tax on $60
    expect(tax.calls[0].lines.map((l) => l.amountCents)).toEqual([6000, 0]);
    const items = sqlite.prepare('SELECT product_id, discount_amount FROM order_items WHERE order_id = ? ORDER BY id').all(r.data.orderId);
    expect(items).toEqual([{ product_id: mugId, discount_amount: null }, { product_id: pinId, discount_amount: 10 }]);
  });

  it('Stripe Tax gets only lines with something to tax', async () => {
    const { calculateTax } = await vi.importActual<typeof import('@/lib/tax')>('@/lib/tax');
    const sent: string[] = [];
    vi.stubGlobal('fetch', async (_u: string, init: RequestInit) => {
      sent.push(String(init.body));
      return new Response(JSON.stringify({ id: 'taxcalc_x', tax_amount_exclusive: 50 }), { status: 200 });
    });
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_x');
    try {
      await calculateTax([{ amountCents: 6000, reference: 'piece-1' }, { amountCents: 0, reference: 'piece-2' }], 0, { line1: '1 Main', line2: null, city: 'Chico', state: 'CA', postal_code: '95926', country: 'US' });
      const params = new URLSearchParams(sent[0]);
      expect(params.get('line_items[0][amount]')).toBe('6000');
      expect(params.has('line_items[1][amount]')).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('free shipping counts the pieces after the discount (and the page says so)', async () => {
    await makeRule({ kind: 'spend_percent', value: '10' });
    const ship = { name: 'Ann', address: { line1: '1 Main St', city: 'Chico', state: 'CA', postal_code: '95926', country: 'US' } };
    // $60 of mugs: 10% off is $54, still free shipping.
    const a = (await (await checkout(req('/api/checkout/session', { items: [{ productId: mugId, qty: 2 }], fulfillment: 'ship', customer: { name: 'Ann', email: 'a@x.co' }, shipping: ship }))).json()) as { data: { amountCents: number } };
    expect(a.data.amountCents).toBe(5400);
    const src = readFileSync(path.join(process.cwd(), 'app/checkout/CheckoutClient.tsx'), 'utf8');
    expect(src).toContain('counts your order after its discount');
  });

  it('private listings are left out', async () => {
    await makeRule({ kind: 'spend_percent', value: '10' });
    sqlite.exec(`INSERT INTO products (id, slug, name, price, images, visible, private_token, stock_kind, stock_qty) VALUES (900, 'custom-1', 'Custom', 80, '[]', 1, 'tok-${'a'.repeat(30)}', 'limited', 1)`);
    const r = await pay([{ productId: 900, qty: 1, token: `tok-${'a'.repeat(30)}` } as never]);
    expect(r.success, r.error).toBe(true);
    expect(r.data.amountCents).toBe(8000);
    expect(orderRow(r.data.orderId).auto_discount_id).toBeNull();
  });
});

describe('the previews', () => {
  it('the checkout page’s preview answers the same discount the charge uses, and never takes an email', async () => {
    await makeRule({ kind: 'spend_percent', value: '10', minOrder: '50' });
    const ask = async (body: Record<string, unknown>) => (await (await preview(req('/api/checkout/discount', body))).json()) as { data: Record<string, unknown> };
    const a = await ask({ items: [{ productId: mugId, qty: 2 }], fulfillment: 'pickup' });
    expect(a.data).toMatchObject({ source: 'auto', label: '10% off orders of $50 or more', discountCents: 600, codeLost: false });
    const b = await ask({ items: [{ productId: mugId, qty: 2 }], fulfillment: 'pickup', email: 'someone@example.com', customer: { email: 'x@y.z' } });
    expect(b.data).toEqual(a.data);
    expect((await ask({ items: [{ productId: mugId, qty: 1 }], fulfillment: 'pickup' })).data).toMatchObject({ source: 'none', discountCents: 0 });
    expect((await preview(req('/api/checkout/discount', { items: [] }, 'https://evil.example'))).status).toBe(403);
    // A private listing is left out of the preview too.
    sqlite.exec(`INSERT INTO products (id, slug, name, price, images, visible, private_token, stock_kind, stock_qty) VALUES (900, 'custom-1', 'Custom', 80, '[]', 1, 'tok-${'a'.repeat(30)}', 'limited', 1)`);
    expect((await ask({ items: [{ productId: 900, qty: 1, token: `tok-${'a'.repeat(30)}` }], fulfillment: 'pickup' })).data).toMatchObject({ source: 'none', discountCents: 0 });
  });

  it('has its own roomy rate limit, apart from the code check’s 20 an hour', async () => {
    const { RATE_POLICIES } = await import('@/lib/rate-policies');
    expect(RATE_POLICIES.discountPreview.limit).toBeGreaterThanOrEqual(100);
    const src = readFileSync(path.join(process.cwd(), 'app/api/checkout/discount/route.ts'), 'utf8');
    expect(src).toContain("limitByIp(req, 'discountPreview')");
  });

  it('the tax preview taxes the discounted lines', async () => {
    tax.on = true;
    await makeRule({ kind: 'buy_get', buyQty: '2' });
    const res = await taxRoute(req('/api/checkout/tax', { items: [{ productId: mugId, qty: 2 }, { productId: pinId, qty: 1 }], fulfillment: 'pickup' }));
    expect(res.status).toBe(200);
    expect(tax.calls[0].lines.map((l) => l.amountCents)).toEqual([6000, 0]);
  });
});

describe('Admin → Discounts → Automatic', () => {
  it('checks the form: kinds offered now, sensible numbers, an amount off needs a minimum above it', () => {
    const bad = (b: Record<string, unknown>) => (store.cleanRule(b, TZ) as { error?: string }).error;
    expect(bad({ kind: 'nothing', value: '10' })).toMatch(/Pick what/);
    expect(bad({ kind: 'first_order', value: '10' })).toBeUndefined();
    expect(bad({ kind: 'first_order', value: '95' })).toMatch(/1 to 90/);
    expect(bad({ kind: 'spend_percent', value: '95' })).toMatch(/1 to 90/);
    expect(bad({ kind: 'spend_percent', value: '0' })).toMatch(/1 to 90/);
    expect(bad({ kind: 'spend_amount', value: '5' })).toMatch(/minimum order above/);
    expect(bad({ kind: 'spend_amount', value: '5', minOrder: '5' })).toMatch(/minimum order above/);
    expect(bad({ kind: 'buy_get', buyQty: '0' })).toMatch(/1 to 9/);
    expect(bad({ kind: 'buy_get', buyQty: '10' })).toMatch(/1 to 9/);
    expect(bad({ kind: 'spend_percent', value: '10', startDay: '2027-02-02', endDay: '2027-02-01' })).toMatch(/before the first/);
    expect(store.cleanRule({ kind: 'spend_amount', value: '5', minOrder: '40' }, TZ)).toMatchObject({ ok: true, value: { value: 500, minOrderCents: 4000 } });
  });

  it('one of each kind on at a time; a used rule is switched off rather than deleted', async () => {
    const a = await makeRule({ kind: 'spend_percent', value: '10' });
    await expect(makeRule({ kind: 'spend_percent', value: '20' })).rejects.toThrow(/one of each kind/);
    const b = await makeRule({ kind: 'buy_get', buyQty: '2' });
    await store.setRuleActive(d1(sqlite), a, false);
    const c = await makeRule({ kind: 'spend_percent', value: '20' });
    expect(await store.setRuleActive(d1(sqlite), a, true)).toBe('one_on');
    sqlite.exec(`INSERT INTO orders (status, total_amount, auto_discount_id) VALUES ('processing', 10, ${b})`);
    expect(await store.deleteRule(d1(sqlite), b)).toBe('switched_off');
    expect(await store.deleteRule(d1(sqlite), c)).toBe('deleted');
    expect((await store.listRules(d1(sqlite))).map((r) => [r.id, r.active, r.uses])).toEqual(expect.arrayContaining([[b, false, 1]]));
  });

  it('a rule stops at its use limit and outside its days', async () => {
    const id = await makeRule({ kind: 'spend_percent', value: '10', maxUses: '1' });
    expect((await store.activeRules(d1(sqlite))).map((r) => r.id)).toEqual([id]);
    sqlite.exec(`INSERT INTO orders (status, total_amount, auto_discount_id) VALUES ('pending_payment', 10, ${id})`);
    expect(await store.activeRules(d1(sqlite))).toHaveLength(1); // unpaid: not a use
    sqlite.exec(`UPDATE orders SET status = 'refunded'`);
    expect(await store.activeRules(d1(sqlite))).toHaveLength(0); // a refunded order still used it
    sqlite.exec(`DELETE FROM orders; UPDATE auto_discounts SET starts_at = '2099-01-01 00:00:00'`);
    expect(await store.activeRules(d1(sqlite))).toHaveLength(0);
    sqlite.exec(`UPDATE auto_discounts SET starts_at = NULL, ends_at = '2000-01-01 00:00:00'`);
    expect(await store.activeRules(d1(sqlite))).toHaveLength(0);
  });

  it('only an admin from the site itself can make or change one', async () => {
    const body = { kind: 'spend_percent', value: '10' };
    expect((await adminNew.POST(req('/api/admin/auto-discounts', body, 'https://evil.example'))).status).toBe(403);
    session = null;
    expect((await adminNew.POST(req('/api/admin/auto-discounts', body))).status).toBe(401);
    session = { user: { role: 'admin' } };
    const made = (await (await adminNew.POST(req('/api/admin/auto-discounts', body))).json()) as { data: { id: number } };
    const patch = (b: unknown, origin = 'http://localhost') =>
      adminOne.PATCH(new Request('http://localhost/x', { method: 'PATCH', headers: { 'Content-Type': 'application/json', origin }, body: JSON.stringify(b) }), { params: Promise.resolve({ id: String(made.data.id) }) });
    expect((await patch({ active: false }, 'https://evil.example')).status).toBe(403);
    expect((await patch({ active: 'no' })).status).toBe(400);
    expect((await patch({ active: false })).status).toBe(200);
    expect((await store.listRules(d1(sqlite)))[0].active).toBe(false);
  });

  it('the site export carries the rules, like the codes', async () => {
    const { CONTENT_TABLES } = await import('@/lib/site-export');
    expect(CONTENT_TABLES).toContain('auto_discounts');
  });
});

describe('codes, passes and Pay (review round 1)', () => {
  const SECRET = `test-secret-${'x'.repeat(40)}`;
  beforeEach(async () => {
    vi.stubEnv('AUTH_SECRET', SECRET);
    const c = cleanCode({ code: 'FIVE', kind: 'amount', value: '5' }, TZ);
    if (!c.ok) throw new Error(c.error);
    await createCode(d1(sqlite), c.value);
  });
  const cart = () => [{ productId: mugId, qty: 2 }];
  const ask = async (body: Record<string, unknown>) => (await (await preview(req('/api/checkout/discount', body))).json()) as { data: { source: string; discountCents: number } };

  it('the previews count a code only through the code check’s pass, never typed: no roomier way to try codes', async () => {
    const checked = (await (await codeRoute(req('/api/checkout/code', { code: 'FIVE', items: cart() }))).json()) as { data: { pass: string } };
    expect(checked.data.pass).toMatch(/^FIVE\.\d+\.[0-9a-f]{32}$/);
    expect((await ask({ items: cart(), fulfillment: 'pickup', code: 'FIVE' })).data).toMatchObject({ source: 'none', discountCents: 0 });
    expect((await ask({ items: cart(), fulfillment: 'pickup', codePass: checked.data.pass })).data).toMatchObject({ source: 'code', discountCents: 500 });
    // A pass for another code, changed, expired, or made with another site's secret: no code.
    const [, exp, mac] = checked.data.pass.split('.');
    for (const bad of [`NINETY.${exp}.${mac}`, `FIVE.${Number(exp) + 1}.${mac}`, 'FIVE', `FIVE.${exp}.${'0'.repeat(32)}`]) {
      expect((await ask({ items: cart(), fulfillment: 'pickup', codePass: bad })).data.source, bad).toBe('none');
    }
    // It ends on the hour, two to three hours on, and not before.
    expect(Number(exp) % 3600).toBe(0);
    expect(Number(exp) * 1000 - Date.now()).toBeGreaterThanOrEqual(passes.CODE_PASS_TTL_SEC * 1000 - 5000);
    expect(Number(exp) * 1000 - Date.now()).toBeLessThanOrEqual((passes.CODE_PASS_TTL_SEC + 3600) * 1000);
    expect(await passes.codeFromPass(checked.data.pass, Number(exp) * 1000 - 1000)).toBe('FIVE');
    expect(await passes.codeFromPass(checked.data.pass, Number(exp) * 1000 + 1000)).toBeNull();
    expect(await passes.codeFromPass(await passes.codePass('FIVE', Date.now(), `other-${'y'.repeat(40)}`))).toBeNull();
    // No usable secret: no pass is made (the route that charges still checks the code itself).
    expect(await passes.codePass('FIVE', Date.now(), 'short')).toBeNull();
    // The tax preview too: a typed code is not counted; a pass is.
    tax.on = true;
    tax.calls = [];
    await taxRoute(req('/api/checkout/tax', { items: cart(), fulfillment: 'pickup', code: 'FIVE' }));
    await taxRoute(req('/api/checkout/tax', { items: cart(), fulfillment: 'pickup', codePass: checked.data.pass }));
    expect(tax.calls.map((c) => c.lines.reduce((s, l) => s + l.amountCents, 0))).toEqual([6000, 5500]);
  });

  it('the pass for a code is the same string all hour, so a cart change doesn’t run the previews again', async () => {
    const secret = `pass-${'z'.repeat(40)}`;
    const hour = Math.floor(Date.now() / 3_600_000) * 3_600_000;
    const first = await passes.codePass('FIVE', hour + 1000, secret);
    expect(first).not.toBeNull();
    expect(await passes.codePass('FIVE', hour + 3_599_000, secret)).toBe(first);
    expect(await passes.codePass('FIVE', hour + 3_601_000, secret)).not.toBe(first);
    expect(await passes.codePass('TEN', hour + 1000, secret)).not.toBe(first);
  });

  it('Pay counts every typed code against the code check’s limit; past it, working and failing codes look the same', async () => {
    const ip = '203.0.113.9';
    const atIp = (body: Record<string, unknown>) =>
      new Request('http://localhost/api/checkout/session', { method: 'POST', headers: { 'Content-Type': 'application/json', origin: 'http://localhost', 'cf-connecting-ip': ip }, body: JSON.stringify(body) });
    type Answer = { success: boolean; error?: string; data: { amountCents: number; breakdown: { source: string; codeError: string | null } } };
    const payAt = async (code: string) => {
      const res = await checkout(atIp({ items: cart(), fulfillment: 'pickup', customer: { name: 'Ann', email: 'ann@example.com' }, discountCode: code }));
      return { status: res.status, json: (await res.json()) as Answer };
    };
    const tries = () => (sqlite.prepare('SELECT count FROM rate_limits WHERE key = ?').all(`discountCode:${ip}`)[0] as { count: number } | undefined)?.count ?? 0;
    // Under the limit: a working code applies and costs one try; a failing one costs one too.
    expect((await payAt('FIVE')).json.data.breakdown).toMatchObject({ source: 'code', codeError: null });
    expect(tries()).toBe(1);
    expect((await payAt('NOPE')).status).toBe(422);
    expect(tries()).toBe(2);
    // At the limit: neither is looked at, both answer alike (no 429, no code), with no rule and with one.
    sqlite.prepare('UPDATE rate_limits SET count = 20 WHERE key = ?').run(`discountCode:${ip}`);
    const works = await payAt('FIVE');
    const fails = await payAt('NOPE');
    for (const r of [works, fails]) {
      expect(r.status).toBe(200);
      expect(r.json.data.breakdown).toMatchObject({ source: 'none', codeError: expect.stringMatching(/Too many/) });
      expect(r.json.data.amountCents).toBe(6000);
    }
    await makeRule({ kind: 'spend_percent', value: '20' });
    expect((await payAt('FIVE')).json.data.breakdown).toMatchObject({ source: 'auto', codeError: expect.stringMatching(/Too many/) });
  });

  it('with the code check’s pass for the same code, checking it again costs no try, at Pay or in the code check', async () => {
    const ip = '203.0.113.10';
    const at = (url: string, body: Record<string, unknown>) =>
      new Request(`http://localhost${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json', origin: 'http://localhost', 'cf-connecting-ip': ip }, body: JSON.stringify(body) });
    const tries = () => (sqlite.prepare('SELECT count FROM rate_limits WHERE key = ?').all(`discountCode:${ip}`)[0] as { count: number } | undefined)?.count ?? 0;
    const check = async (body: Record<string, unknown>) => {
      const res = await codeRoute(at('/api/checkout/code', { items: cart(), ...body }));
      return { status: res.status, json: (await res.json()) as { success: boolean; data?: { pass: string } } };
    };
    const payAt = async (body: Record<string, unknown>) =>
      (await (await checkout(at('/api/checkout/session', { items: cart(), fulfillment: 'pickup', customer: { name: 'Ann', email: 'ann@example.com' }, ...body }))).json()) as { success: boolean; data: { amountCents: number; breakdown: { source: string; codeError: string | null } } };
    const first = await check({ code: 'FIVE' });
    const pass = first.json.data!.pass;
    expect(tries()).toBe(1);
    // The cart changed: checked again with the pass, no code try; it counts against the roomier re-check limit instead.
    const rechecks = () => (sqlite.prepare('SELECT count FROM rate_limits WHERE key = ?').all(`discountRecheck:${ip}`)[0] as { count: number } | undefined)?.count ?? 0;
    expect((await check({ code: 'five', pass })).json.success).toBe(true);
    expect(tries()).toBe(1);
    expect(rechecks()).toBe(1);
    // Past that limit the re-check is refused too: a pass never means no limit at all.
    sqlite.prepare('UPDATE rate_limits SET count = 120 WHERE key = ?').run(`discountRecheck:${ip}`);
    expect((await check({ code: 'FIVE', pass })).status).toBe(429);
    sqlite.prepare('UPDATE rate_limits SET count = 1 WHERE key = ?').run(`discountRecheck:${ip}`);
    // At the limit: the code this page holds still works, at the check and at Pay, and still costs nothing.
    sqlite.prepare('UPDATE rate_limits SET count = 20 WHERE key = ?').run(`discountCode:${ip}`);
    expect((await check({ code: 'FIVE', pass })).status).toBe(200);
    const paid = await payAt({ discountCode: 'FIVE', codePass: pass });
    expect(paid.data.breakdown).toMatchObject({ source: 'code', codeError: null });
    expect(paid.data.amountCents).toBe(5500);
    expect(tries()).toBe(20);
    // Anything else is a guess and counts: no pass, a pass for another code, a changed pass, or asking with an email.
    const [, exp] = pass.split('.');
    expect((await check({ code: 'NINETY', pass })).status).toBe(429);
    expect((await check({ code: 'FIVE', pass: `FIVE.${exp}.${'0'.repeat(32)}` })).status).toBe(429);
    expect((await check({ code: 'FIVE', pass, email: 'b@x.co' })).status).toBe(429);
    expect((await check({ code: 'FIVE' })).status).toBe(429);
    expect((await payAt({ discountCode: 'FIVE' })).data.breakdown).toMatchObject({ source: 'none', codeError: expect.stringMatching(/Too many/) });
    expect((await payAt({ discountCode: 'NINETY', codePass: pass })).data.breakdown).toMatchObject({ source: 'none', codeError: expect.stringMatching(/Too many/) });
  });

  it('a code that doesn’t work doesn’t stop an order a rule wins anyway; with no rule it still does', async () => {
    sqlite.exec(`UPDATE discount_codes SET max_uses = 1`);
    sqlite.exec(`INSERT INTO orders (status, total_amount, discount_code) VALUES ('processing', 10, 'FIVE')`);
    const id = await makeRule({ kind: 'spend_percent', value: '20' });
    const ok = await pay(cart(), { discountCode: 'FIVE' });
    expect(ok.success, ok.error).toBe(true);
    expect(orderRow(ok.data.orderId)).toMatchObject({ discount_code: null, auto_discount_id: id });
    // Pay says why, so the page can show it beside the code box.
    expect((ok.data as unknown as { breakdown: Record<string, unknown> }).breakdown).toMatchObject({ source: 'auto', label: '20% off every order', codeError: expect.stringMatching(/used up/) });
    await store.setRuleActive(d1(sqlite), id, false);
    const refused = await pay(cart(), { discountCode: 'FIVE' });
    expect(refused.success).toBe(false);
    expect(refused.error).toMatch(/used up/);
  });

  it('Pay answers its own breakdown, so the page can show it and the next press goes ahead', async () => {
    tax.on = true;
    await makeRule({ kind: 'spend_percent', value: '10' });
    const r = (await pay(cart())) as unknown as { data: { amountCents: number; breakdown: Record<string, unknown> } };
    expect(r.data.breakdown).toEqual({ subtotalCents: 6000, source: 'auto', label: '10% off every order', codeError: null, discountCents: 600, shippingCents: 0, taxCents: 540 });
    const b = r.data.breakdown as { subtotalCents: number; discountCents: number; shippingCents: number; taxCents: number };
    expect(b.subtotalCents - b.discountCents + b.shippingCents + b.taxCents).toBe(r.data.amountCents);
    // A shipped order with a code: the code's name, and the shipping charged.
    tax.on = false;
    sqlite.exec('UPDATE auto_discounts SET active = 0');
    const ship = { name: 'Ann', address: { line1: '1 Main St', city: 'Chico', state: 'CA', postal_code: '95926', country: 'US' } };
    const shipped = (await (await checkout(req('/api/checkout/session', { items: [{ productId: mugId, qty: 1 }], fulfillment: 'ship', customer: { name: 'Ann', email: 'b@x.co' }, shipping: ship, discountCode: 'FIVE' }))).json()) as { data: { amountCents: number; breakdown: Record<string, unknown> } };
    expect(shipped.data.breakdown).toEqual({ subtotalCents: 3000, source: 'code', label: 'FIVE', codeError: null, discountCents: 500, shippingCents: 800, taxCents: 0 });
    expect(shipped.data.amountCents).toBe(3300);
    const src = readFileSync(path.join(process.cwd(), 'app/checkout/CheckoutClient.tsx'), 'utf8');
    expect(src).toContain('onServerTotals?.(session.breakdown)');
    expect(src).not.toContain("setError('The sales tax changed slightly.");
    expect(src).toContain('if (b?.codeError === CODE_TRIES_MESSAGE) dropCode(b.codeError);');
    expect(src).toContain("discountCode: code, ...(codePassValue ? { codePass: codePassValue } : {})");
    expect(src).toContain("(taxOn && tax.status === 'error')");
  });

  it('one of each kind on, even for two saves at the same moment', async () => {
    sqlite.exec(`INSERT INTO auto_discounts (kind, value) VALUES ('spend_percent', 10)`);
    expect(() => sqlite.exec(`INSERT INTO auto_discounts (kind, value) VALUES ('spend_percent', 20)`)).toThrow(/UNIQUE/);
    sqlite.exec(`INSERT INTO auto_discounts (kind, value, active) VALUES ('spend_percent', 20, 0)`); // off: fine
    // The check before saving can miss a save made at the same moment; the index refuses it, and the owner reads why.
    const real = d1(sqlite);
    const racy = new Proxy(real, {
      get(t, k) {
        if (k !== 'prepare') return (t as unknown as Record<string | symbol, unknown>)[k];
        return (sql: string) => (sql.startsWith('SELECT 1 FROM auto_discounts WHERE kind') ? { bind: () => ({ first: async () => null }) } : real.prepare(sql));
      },
    }) as D1Database;
    const c = store.cleanRule({ kind: 'spend_percent', value: '30' }, TZ);
    if (!c.ok) throw new Error(c.error);
    expect(await store.createRule(racy, c.value)).toEqual({ ok: false, error: store.ONE_ON_MESSAGE });
    const off = (sqlite.prepare(`SELECT id FROM auto_discounts WHERE active = 0`).all()[0] as { id: number }).id;
    expect(await store.setRuleActive(racy, off, true)).toBe('one_on');
  });
});

// With gift cards (#127): one discount (a code or a rule, chooseDiscount) applies first; the gift card pays from the total
// after the discount, shipping and tax; Stripe Tax sees the discounted lines only (a gift card is a payment, never a
// discount); a refund goes back the way it was paid.
describe('a gift card, an automatic discount and sales tax on one order', () => {
  it('the amounts, the tax base, what Stripe takes, and the refund split', async () => {
    tax.on = true;
    stripe.refunds.length = 0;
    await makeRule({ kind: 'spend_percent', value: '10' });
    const gc = await import('@/lib/gift-cards');
    const code = gc.newCode();
    const cardId = Number((sqlite.prepare(`INSERT INTO gift_cards (code_hash, last4, kind) VALUES (?, ?, 'purchased') RETURNING id`).all(await gc.codeHash(code, 'testpottery'), code.slice(-4))[0] as { id: number }).id);
    sqlite.exec(`INSERT INTO gift_card_moves (card_id, kind, cents) VALUES (${cardId}, 'issue', 2000)`);
    // Two $30 mugs: 10% off ($6), tax 10% of $54 ($5.40), total $59.40; the card pays $20, the bank card $39.40.
    const r = (await pay([{ productId: mugId, qty: 2 }], { giftCode: gc.formatCode(code) })) as unknown as {
      success: boolean;
      error?: string;
      data: { orderId: number; amountCents: number; giftCents: number; breakdown: Record<string, unknown> };
    };
    expect(r.success, r.error).toBe(true);
    expect(r.data.amountCents).toBe(5940);
    expect(r.data.giftCents).toBe(2000);
    expect(r.data.breakdown).toEqual({ subtotalCents: 6000, source: 'auto', label: '10% off every order', codeError: null, discountCents: 600, shippingCents: 0, taxCents: 540, giftCents: 2000 });
    // Stripe Tax got the discounted lines, not less the gift card; Stripe is asked for the rest only.
    expect(tax.calls.at(-1)!.lines.reduce((t, l) => t + l.amountCents, 0)).toBe(5400);
    expect(stripe.createOrderPaymentIntent).toHaveBeenLastCalledWith(expect.objectContaining({ amountCents: 3940 }));
    // The order keeps the full total and the rule; each line its share of the discount.
    expect(orderRow(r.data.orderId)).toMatchObject({ total_amount: 59.4, discount_amount: 6, auto_discount_label: '10% off every order', tax_amount: 5.4 });
    const shares = sqlite.prepare('SELECT discount_amount AS d FROM order_items WHERE order_id = ?').all(r.data.orderId) as { d: number }[];
    expect(Math.round(shares.reduce((t, x) => t + x.d, 0) * 100)).toBe(600);
    // Paid, then refunded in full: $20 back to the card, $39.40 through Stripe.
    const { markOrderPaid } = await import('@/lib/payments');
    expect(await markOrderPaid(d1(sqlite), r.data.orderId)).toBe(true);
    const { refundOrder } = await import('@/lib/admin-orders');
    expect(await refundOrder(d1(sqlite), r.data.orderId, {})).toMatchObject({ ok: true, fullyRefunded: true, refundedAmount: 59.4 });
    expect(stripe.refunds).toEqual([expect.objectContaining({ paymentIntentId: `pi_${r.data.orderId}`, amountCents: 3940 })]);
    expect(await gc.cardBalance(d1(sqlite), cardId)).toBe(2000);
    expect(orderRow(r.data.orderId)).toMatchObject({ refunded_amount: 39.4, card_refunded_amount: 20, status: 'refunded' });
  });
});
