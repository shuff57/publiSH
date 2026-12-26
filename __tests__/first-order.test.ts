// Automatic discounts PR C (owner 2026-12-13): the first-order discount, refunded right after paying, topped up to the
// better (the percent of the pieces less what a code or rule already saved), for the address's first order ever paid
// (refunded ones count), shown before paying as one line that is the same for everyone. Never decided before payment, so
// the charge never tells who has bought. Stripe, Stripe Tax and email are mocked; made-up shop data only.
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
const stripe = vi.hoisted(() => ({
  refunds: [] as { paymentIntentId: string; amountCents: number; idempotencyKey: string; metadata?: Record<string, string> }[],
  made: [] as { id: string; status: string; amount: number; metadata: Record<string, string>; pi: string }[],
  failNext: 0,
  lists: 0,
  /** The status Stripe answers the next refund with. */
  statusNext: 'succeeded',
  createOrderPaymentIntent: vi.fn(async (p: { orderId: number; amountCents: number }) => ({ id: `pi_${p.orderId}`, client_secret: `pi_${p.orderId}_secret`, amount: p.amountCents, currency: 'usd', status: 'requires_payment_method', metadata: {} })),
}));
const tax = vi.hoisted(() => ({
  on: false,
  beforeCalculate: null as (() => Promise<void>) | null,
  reversals: [] as { orderId: number; now: number; key?: string }[],
}));
const mail = vi.hoisted(() => ({ confirmations: [] as { order: Record<string, unknown> }[], alerts: [] as { order: Record<string, unknown> }[] }));

vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => null }));
vi.mock('@/lib/email/send', () => ({
  sendOrderConfirmation: vi.fn(async (i: { order: Record<string, unknown> }) => (mail.confirmations.push(i), { success: true })),
  sendAdminOrderAlert: vi.fn(async (i: { order: Record<string, unknown> }) => (mail.alerts.push(i), { success: true })),
}));
vi.mock('@/lib/stripe', async (orig) => ({
  ...(await orig<typeof import('@/lib/stripe')>()),
  hasStripeKeys: () => true,
  createOrderPaymentIntent: stripe.createOrderPaymentIntent,
  createRefund: async (p: { paymentIntentId: string; amountCents: number; idempotencyKey: string; metadata?: Record<string, string> }) => {
    if (stripe.failNext > 0) {
      stripe.failNext--;
      throw new Error('Stripe 500: try later');
    }
    stripe.refunds.push(p);
    // Stripe's idempotency: the same key gives back the same refund.
    const same = stripe.made.find((r) => r.id === `re_${p.idempotencyKey}`);
    if (same) return same;
    const r = { id: `re_${p.idempotencyKey}`, status: stripe.statusNext, amount: p.amountCents, metadata: p.metadata ?? {}, pi: p.paymentIntentId };
    stripe.statusNext = 'succeeded';
    stripe.made.push(r);
    return r;
  },
  listRefunds: vi.fn(async (pi: string) => (stripe.lists++, stripe.made.filter((r) => r.pi === pi))),
}));
vi.mock('@/lib/tax', async (orig) => ({
  ...(await orig<typeof import('@/lib/tax')>()),
  getTaxSettings: async () => ({ enabled: tax.on, pickupAddress: { line1: '1 Shop St', line2: null, city: 'Chico', state: 'CA', postal_code: '95926', country: 'US' } }),
  calculateTax: async (lines: { amountCents: number }[], shipping: number) => {
    await tax.beforeCalculate?.();
    return {
      taxCents: Math.round(lines.reduce((s, l) => s + l.amountCents, 0) * 0.1) + Math.round(shipping * 0.1),
      calculationId: null,
      shippingTaxCents: Math.round(shipping * 0.1),
    };
  },
  reverseTaxForRefund: async (_db: unknown, orderId: number, now: number, _total: number, _key: unknown, refundKey?: string) => {
    tax.reversals.push({ orderId, now, key: refundKey });
  },
}));

const pure = await import('@/lib/checkout/first-order');
const first = await import('@/lib/first-order');
const store = await import('@/lib/auto-discounts');
const { cleanCode, createCode } = await import('@/lib/discounts');
const { POST: checkout } = await import('@/app/api/checkout/session/route');
const { markOrderPaid } = await import('@/lib/payments');
const { listRefunds } = await import('@/lib/stripe');
const { saveMenu, savePiece, getPublicPiece } = await import('@/lib/catalog');
const { loadPieceCtx } = await import('@/lib/page-context');

const TZ = 'America/Los_Angeles';
type Line = import('@/lib/checkout/auto-discount').DiscountLine;
const line = (unitCents: number, qty = 1, priv = false): Line => ({ cents: unitCents * qty, unitCents, qty, menuId: 1, private: priv });
const sums = (subtotalCents: number, discountCents = 0, shippingCents = 0) => ({ subtotalCents, discountCents, shippingCents });

describe('what a first order gets back (pure)', () => {
  const ten = { percent: 10, minOrderCents: null };
  it('the percent of the pieces, plus that part’s share of the sales tax; never more than paid', () => {
    expect(pure.firstOrderBack(ten, { lines: [line(3000, 2)], chosen: sums(6000), none: sums(6000), taxCents: 0, totalCents: 6000 })).toBe(600);
    // Tax $6 on $60 of pieces: $6 back carries $0.60 of it.
    expect(pure.firstOrderBack(ten, { lines: [line(3000, 2)], chosen: sums(6000), none: sums(6000), taxCents: 600, totalCents: 6600 })).toBe(660);
    // The tax on the shipping stays: $30 + $8 shipping, 10% tax ($3 + $0.80): $3 back carries $0.30, not $0.38.
    expect(pure.firstOrderBack(ten, { lines: [line(3000)], chosen: sums(3000, 0, 800), none: sums(3000, 0, 800), taxCents: 380, shippingTaxCents: 80, totalCents: 4180 })).toBe(330);
    // Shipping is never given back, nor counted.
    expect(pure.firstOrderBack(ten, { lines: [line(3000, 2)], chosen: sums(6000, 0, 800), none: sums(6000, 0, 800), taxCents: 0, totalCents: 6800 })).toBe(600);
    // 100% can't give back more than the pieces were paid, nor the total.
    expect(pure.firstOrderBack({ percent: 100, minOrderCents: null }, { lines: [line(3000)], chosen: sums(3000), none: sums(3000), taxCents: 300, totalCents: 3300 })).toBe(3300);
    expect(pure.firstOrderBack({ percent: 0, minOrderCents: null }, { lines: [line(3000)], chosen: sums(3000), none: sums(3000), taxCents: 0, totalCents: 3000 })).toBe(0);
    expect(pure.firstOrderBack({ percent: 7.5, minOrderCents: null }, { lines: [line(3000)], chosen: sums(3000), none: sums(3000), taxCents: 0, totalCents: 3000 })).toBe(0);
    // A $10 code that lost free shipping ($8) saved only $2: 100% back is capped at the $50 the pieces were paid.
    expect(pure.firstOrderBack({ percent: 100, minOrderCents: null }, { lines: [line(3000, 2)], chosen: sums(6000, 1000, 800), none: sums(6000, 0, 0), taxCents: 0, totalCents: 5800 })).toBe(5000);
  });

  it('topped up to the better: less what the order’s code or rule already saved, free shipping included', () => {
    // A $5 code on $60: 10% is $6, so $1 more back.
    expect(pure.firstOrderBack(ten, { lines: [line(3000, 2)], chosen: sums(6000, 500), none: sums(6000), taxCents: 0, totalCents: 5500 })).toBe(100);
    // 20% off already: nothing more.
    expect(pure.firstOrderBack(ten, { lines: [line(3000, 2)], chosen: sums(6000, 1200), none: sums(6000), taxCents: 0, totalCents: 4800 })).toBe(0);
    // A free-shipping code saved $8 of shipping on $100: 10% is $10, so $2 more back.
    expect(pure.firstOrderBack(ten, { lines: [line(5000, 2)], chosen: sums(10000, 0, 0), none: sums(10000, 0, 800), taxCents: 0, totalCents: 10000 })).toBe(200);
    // A free-shipping code saved $8 of shipping: 10% of $60 is $6, less than $8: nothing.
    expect(pure.firstOrderBack(ten, { lines: [line(3000, 2)], chosen: sums(6000, 0, 0), none: sums(6000, 0, 800), taxCents: 0, totalCents: 6000 })).toBe(0);
    // Tax share on what is given back, of the pieces actually paid ($55 after the code, $5.50 tax): $1 carries $0.10.
    expect(pure.firstOrderBack(ten, { lines: [line(3000, 2)], chosen: sums(6000, 500), none: sums(6000), taxCents: 550, totalCents: 6050 })).toBe(110);
  });

  it('private listings count for nothing; the minimum counts the rest', () => {
    expect(pure.firstOrderBack(ten, { lines: [line(3000), line(8000, 1, true)], chosen: sums(11000), none: sums(11000), taxCents: 0, totalCents: 11000 })).toBe(300);
    expect(pure.firstOrderBack({ percent: 10, minOrderCents: 5000 }, { lines: [line(3000), line(8000, 1, true)], chosen: sums(11000), none: sums(11000), taxCents: 0, totalCents: 11000 })).toBe(0);
    expect(pure.firstOrderBack({ percent: 10, minOrderCents: 5000 }, { lines: [line(3000, 2)], chosen: sums(6000), none: sums(6000), taxCents: 0, totalCents: 6000 })).toBe(600);
  });

  it('the words: before paying the same for everyone; after, what came back and where', () => {
    expect(pure.firstOrderLine({ percent: 10, minOrderCents: null })).toBe('First order? 10% back to your card after you pay, less any discount the order already gets.');
    expect(pure.firstOrderLine({ percent: 15, minOrderCents: 5000 })).toBe('First order of $50 or more? 15% back to your card after you pay, less any discount the order already gets.');
    expect(pure.firstOrderPaidLine({ cents: 600, giftCents: 0, giftLast4: null })).toBe('First order: $6 back to your card (it can take a few days).');
    expect(pure.firstOrderPaidLine({ cents: 660, giftCents: 200, giftLast4: 'K7QX' })).toBe('First order: $6.60 back: $4.60 to your card (it can take a few days) and $2 on your gift card ending K7QX.');
    expect(pure.firstOrderPaidLine({ cents: 200, giftCents: 200, giftLast4: 'K7QX' })).toBe('First order: $2 on your gift card ending K7QX.');
  });
});

// ── With the database ──────────────────────────────────────────────────────────────────────

let mugId: number;
beforeEach(async () => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  sqlite.exec('UPDATE shop_settings SET live = 1, shipping_flat = 8, free_shipping_over = 50');
  const db = d1(sqlite);
  const winter = await saveMenu(db, { title: 'Winter', slug: '', served: '', status: 'current', accent: '#6F9180', note: '', cover: null, courses: [] });
  const common = { menuId: winter, course: '', short: '', story: '', material: '', care: '', images: [], finishes: [], sizes: [], personalization: null, visible: true, stock: { kind: 'made-to-order' as const, leadDays: 7 } };
  mugId = await savePiece(db, { ...common, name: 'Mug', price: 30 });
  stripe.refunds.length = 0;
  stripe.made.length = 0;
  stripe.failNext = 0;
  stripe.lists = 0;
  stripe.statusNext = 'succeeded';
  stripe.createOrderPaymentIntent.mockClear();
  tax.on = false;
  tax.beforeCalculate = null;
  tax.reversals.length = 0;
  mail.confirmations.length = 0;
  mail.alerts.length = 0;
  vi.unstubAllEnvs();
  vi.stubEnv('SITE', 'testpottery');
  vi.stubEnv('AUTH_SECRET', `first-order-test-${'k'.repeat(40)}`);
});

const req = (body: unknown) =>
  new Request('http://localhost/api/checkout/session', { method: 'POST', headers: { 'Content-Type': 'application/json', origin: 'http://localhost', 'cf-connecting-ip': `198.51.100.${Math.floor(Math.random() * 200)}` }, body: JSON.stringify(body) });
const makeRule = async (body: Record<string, unknown>) => {
  const c = store.cleanRule(body, TZ);
  if (!c.ok) throw new Error(c.error);
  const r = await store.createRule(d1(sqlite), c.value);
  if (!r.ok) throw new Error(r.error);
  return r.id;
};
type Answer = { success: boolean; error?: string; data: { orderId: number; amountCents: number } };
const payRaw = async (email: string, extra: Record<string, unknown> = {}, qty = 2) => {
  const res = await checkout(req({ items: [{ productId: mugId, qty }], fulfillment: 'pickup', customer: { name: 'Ann', email }, ...extra }));
  const text = await res.text();
  return { text, json: JSON.parse(text) as Answer };
};
const pay = async (email = 'ann@example.com', extra: Record<string, unknown> = {}, qty = 2) => {
  const { json } = await payRaw(email, extra, qty);
  if (!json.success) throw new Error(json.error);
  return json.data;
};
const orderRow = (id: number) => sqlite.prepare('SELECT * FROM orders WHERE id = ?').all(id)[0] as Record<string, unknown>;
const claims = () => sqlite.prepare('SELECT order_id, email, refund_cents, card_cents, state, tries, last_error FROM first_order_claims ORDER BY order_id').all() as Record<string, unknown>[];

describe('a first order, paid', () => {
  it('charged as usual, then the difference goes back right after paying; the emails say so', async () => {
    const ruleId = await makeRule({ kind: 'first_order', value: '10' });
    const { text, json } = await payRaw('ann@example.com');
    // Nothing at Pay tells anyone it is a first order: the charge and the answer are as with no rule.
    expect(json.data.amountCents).toBe(6000);
    expect(stripe.createOrderPaymentIntent).toHaveBeenLastCalledWith(expect.objectContaining({ amountCents: 6000 }));
    expect(text).not.toMatch(/first/i);
    expect(orderRow(json.data.orderId)).toMatchObject({ first_order_rule_id: ruleId, first_order_offer_cents: 600, discount_amount: 0 });
    expect(await markOrderPaid(d1(sqlite), json.data.orderId)).toBe(true);
    expect(stripe.refunds).toEqual([{ paymentIntentId: `pi_${json.data.orderId}`, amountCents: 600, idempotencyKey: `first-order-${json.data.orderId}`, metadata: { first_order: String(json.data.orderId) }, secretKey: undefined }]);
    expect(claims()).toEqual([{ order_id: json.data.orderId, email: expect.stringMatching(/^fp:[0-9a-f]{64}$/), refund_cents: 600, card_cents: 0, state: 'done', tries: 1, last_error: null }]);
    // The claim keeps a keyed fingerprint of the address, never the address.
    expect(claims()[0].email).toBe(await first.claimKey(' ANN+shop@example.com'));
    expect(JSON.stringify(claims())).not.toContain('ann');
    // Per site and per secret; without a usable secret, the normalised address (and a warning in the log).
    expect(await first.claimKey('ann@example.com', `other-${'z'.repeat(40)}`)).not.toBe(claims()[0].email);
    expect(await first.claimKey(' Ann@Example.com ', 'short')).toBeNull();
    expect(orderRow(json.data.orderId)).toMatchObject({ refunded_amount: 6, status: 'pending' });
    // Under its own key, never one an admin refund's cumulative figure could take.
    expect(tax.reversals).toEqual([{ orderId: json.data.orderId, now: 600, key: 'first-order' }]);
    expect(mail.confirmations[0].order.firstOrder).toEqual({ cents: 600, giftCents: 0, giftLast4: null, pending: false });
    expect(mail.alerts[0].order.firstOrderBackCents).toBe(600);
    const { orderConfirmation } = await import('@/lib/email/templates/order-confirmation');
    const email = orderConfirmation({ ...(mail.confirmations[0] as unknown as Parameters<typeof orderConfirmation>[0]), trackingUrl: 'https://x.test/o' });
    expect(email.text).toContain('First order: $6 back to your card (it can take a few days).');
    expect(email.html).toContain('First order: $6 back to your card (it can take a few days).');
    // Uses are its refunds.
    expect((await store.listRules(d1(sqlite)))[0].uses).toBe(1);
  });

  it('only the first order ever paid: a second gets nothing; an earlier refunded order counts; the email in any case', async () => {
    await makeRule({ kind: 'first_order', value: '10' });
    const a = await pay('ann@example.com');
    await markOrderPaid(d1(sqlite), a.orderId);
    const b = await pay('  ANN@Example.com ');
    // Pay can't tell: it keeps what the rule would give, as for anyone.
    expect(orderRow(b.orderId).first_order_offer_cents).toBe(600);
    await markOrderPaid(d1(sqlite), b.orderId);
    expect(claims().map((c) => c.order_id)).toEqual([a.orderId]);
    expect(stripe.refunds).toHaveLength(1);
    expect(mail.confirmations[1].order.firstOrder).toBeNull();
    // Looked at once: the daily job doesn't pick it up again (nor the first, which is done).
    expect(orderRow(b.orderId).first_order_checked_at).not.toBeNull();
    expect(await first.settleFirstOrders(d1(sqlite))).toEqual({ tried: 0 });
    // Bob's earlier order was paid and then refunded in full: it still counts.
    const old = await pay('bob@example.com');
    sqlite.exec(`UPDATE orders SET status = 'refunded', paid_at = '2026-01-01 00:00:00' WHERE id = ${old.orderId}`);
    const next = await pay('bob@example.com');
    await markOrderPaid(d1(sqlite), next.orderId);
    expect(claims().map((c) => c.order_id)).toEqual([a.orderId]);
    // An order never paid (cancelled at checkout) doesn't.
    const gone = await pay('cy@example.com');
    sqlite.exec(`UPDATE orders SET status = 'cancelled' WHERE id = ${gone.orderId}`);
    const cy = await pay('cy@example.com');
    await markOrderPaid(d1(sqlite), cy.orderId);
    expect(claims().map((c) => c.order_id)).toEqual([a.orderId, cy.orderId]);
  });

  it('two orders paid at the same moment: one claim, the one paid first (the lower id on the same second)', async () => {
    await makeRule({ kind: 'first_order', value: '10' });
    const a = await pay('dee@example.com');
    const b = await pay('dee@example.com');
    sqlite.exec(`UPDATE orders SET status = 'pending', paid_at = '2026-12-13 10:00:00' WHERE id IN (${a.orderId}, ${b.orderId})`);
    // The later one is settled first: it still loses to the lower id.
    expect(await first.settleFirstOrder(d1(sqlite), b.orderId)).toBeNull();
    expect(await first.settleFirstOrder(d1(sqlite), a.orderId)).toMatchObject({ cents: 600 });
    // Paid a second earlier wins over a lower id.
    const c = await pay('eve@example.com');
    const d = await pay('eve@example.com');
    sqlite.exec(`UPDATE orders SET status = 'pending', paid_at = '2026-12-13 10:00:01' WHERE id = ${c.orderId}`);
    sqlite.exec(`UPDATE orders SET status = 'pending', paid_at = '2026-12-13 10:00:00' WHERE id = ${d.orderId}`);
    expect(await first.settleFirstOrder(d1(sqlite), c.orderId)).toBeNull();
    expect(await first.settleFirstOrder(d1(sqlite), d.orderId)).toMatchObject({ cents: 600 });
    expect(claims().map((x) => x.order_id)).toEqual([a.orderId, d.orderId]);
    expect(stripe.refunds).toHaveLength(2);
  });

  it('settled any number of times (the webhook and the confirmation page both): refunded once', async () => {
    await makeRule({ kind: 'first_order', value: '10' });
    const a = await pay();
    expect(await markOrderPaid(d1(sqlite), a.orderId)).toBe(true);
    expect(await markOrderPaid(d1(sqlite), a.orderId)).toBe(false);
    const asked = stripe.lists;
    for (let i = 0; i < 3; i++) await first.settleFirstOrder(d1(sqlite), a.orderId);
    await first.settleFirstOrders(d1(sqlite));
    expect(stripe.refunds).toHaveLength(1);
    expect(tax.reversals).toHaveLength(1);
    // Done: Stripe isn't even asked again.
    expect(stripe.lists).toBe(asked);
  });

  it('two tries of a waiting claim at the same moment: the tax is given back once', async () => {
    await makeRule({ kind: 'first_order', value: '10' });
    const a = await pay();
    stripe.failNext = 1;
    await markOrderPaid(d1(sqlite), a.orderId);
    // A page view minutes later doesn't ask Stripe again; the daily job does.
    const asked = stripe.lists;
    expect(await first.settleFirstOrder(d1(sqlite), a.orderId)).toMatchObject({ pending: true });
    expect(stripe.lists).toBe(asked);
    await Promise.all([first.settleFirstOrder(d1(sqlite), a.orderId, { retryNow: true }), first.settleFirstOrder(d1(sqlite), a.orderId, { retryNow: true })]);
    expect(claims()).toEqual([expect.objectContaining({ state: 'done' })]);
    expect(stripe.made).toHaveLength(1);
    expect(tax.reversals).toHaveLength(1);
  });

  it('never more than is left to refund: the owner refunded most before it was claimed', async () => {
    await makeRule({ kind: 'first_order', value: '10' });
    const a = await pay();
    sqlite.exec(`UPDATE orders SET status = 'pending', paid_at = CURRENT_TIMESTAMP, refunded_amount = 57 WHERE id = ${a.orderId}`);
    expect(await first.settleFirstOrder(d1(sqlite), a.orderId)).toMatchObject({ cents: 300 });
    expect(orderRow(a.orderId).refunded_amount).toBe(60);
  });

  it('Stripe refuses: the claim waits, and the daily job pays it with the same figures and key', async () => {
    await makeRule({ kind: 'first_order', value: '10' });
    const a = await pay();
    stripe.failNext = 1;
    await markOrderPaid(d1(sqlite), a.orderId);
    expect(claims()).toEqual([expect.objectContaining({ state: 'pending', tries: 1, last_error: 'Stripe 500: try later', refund_cents: 600 })]);
    // The email says it is on its way, not that it is back.
    expect(mail.confirmations[0].order.firstOrder).toEqual({ cents: 600, giftCents: 0, giftLast4: null, pending: true });
    expect(pure.firstOrderPaidLine({ cents: 600, giftCents: 0, giftLast4: null, pending: true })).toBe('First order: $6 on its way back to your card (it can take a few days).');
    expect(orderRow(a.orderId).refunded_amount).toBe(0);
    expect(await first.settleFirstOrders(d1(sqlite))).toEqual({ tried: 1 });
    expect(stripe.refunds).toEqual([expect.objectContaining({ amountCents: 600, idempotencyKey: `first-order-${a.orderId}` })]);
    expect(claims()).toEqual([expect.objectContaining({ state: 'done', tries: 2, last_error: null })]);
    expect(await first.settleFirstOrders(d1(sqlite))).toEqual({ tried: 0 });
  });

  it.each(['refused', null] as const)('waits to refund when Stripe refund history returns %s', async (history) => {
    await makeRule({ kind: 'first_order', value: '10' });
    const a = await pay();
    vi.mocked(listRefunds).mockResolvedValueOnce(history);
    await markOrderPaid(d1(sqlite), a.orderId);
    expect(claims()).toEqual([expect.objectContaining({ state: 'pending', last_error: expect.stringContaining('refunds') })]);
    expect(stripe.refunds).toHaveLength(0);
    expect(tax.reversals).toHaveLength(0);

    expect(await first.settleFirstOrders(d1(sqlite))).toEqual({ tried: 1 });
    expect(claims()).toEqual([expect.objectContaining({ state: 'done' })]);
    expect(stripe.refunds).toHaveLength(1);
  });

  it('a refund Stripe made but the save lost is found again, never made twice (even past the key’s 24 hours)', async () => {
    await makeRule({ kind: 'first_order', value: '10' });
    const a = await pay();
    await markOrderPaid(d1(sqlite), a.orderId);
    // As if the save after Stripe's refund had failed, and the webhook already wrote Stripe's figure.
    sqlite.exec(`UPDATE first_order_claims SET state = 'pending', stripe_refund_id = NULL`);
    stripe.refunds.length = 0;
    await first.settleFirstOrders(d1(sqlite));
    expect(stripe.refunds).toEqual([]);
    expect(claims()).toEqual([expect.objectContaining({ state: 'done' })]);
    expect(sqlite.prepare('SELECT stripe_refund_id AS r FROM first_order_claims').all()).toEqual([{ r: `re_first-order-${a.orderId}` }]);
    expect(orderRow(a.orderId).refunded_amount).toBe(6);
  });

  it('refunded by hand before a waiting claim was paid: closed, never paid past what was paid; not a use', async () => {
    const ruleId = await makeRule({ kind: 'first_order', value: '10' });
    const a = await pay();
    stripe.failNext = 1;
    await markOrderPaid(d1(sqlite), a.orderId);
    // The owner refunds $57 of the $60 through Stripe; $3 is left, less than the claim's $6.
    sqlite.exec(`UPDATE orders SET refunded_amount = 57 WHERE id = ${a.orderId}`);
    await first.settleFirstOrders(d1(sqlite));
    expect(stripe.refunds).toEqual([]);
    expect(claims()).toEqual([expect.objectContaining({ state: 'superseded', last_error: 'The order was refunded by hand before this could be paid.' })]);
    expect(await first.settleFirstOrder(d1(sqlite), a.orderId)).toBeNull();
    expect(await first.settleFirstOrders(d1(sqlite))).toEqual({ tried: 0 });
    expect((await store.listRules(d1(sqlite))).find((r) => r.id === ruleId)?.uses).toBe(0);
    // But its own refund, already made at Stripe, is never taken for the owner's.
    const b = await pay('mo@example.com');
    await markOrderPaid(d1(sqlite), b.orderId);
    sqlite.exec(`UPDATE first_order_claims SET state = 'pending' WHERE order_id = ${b.orderId}`);
    sqlite.exec(`UPDATE orders SET refunded_amount = 60 WHERE id = ${b.orderId}`);
    await first.settleFirstOrder(d1(sqlite), b.orderId, { retryNow: true });
    expect(claims().find((c) => c.order_id === b.orderId)).toMatchObject({ state: 'done' });
  });

  it('topped up: a code that saved $5 leaves $1 back; a rule that saved more leaves nothing', async () => {
    await makeRule({ kind: 'first_order', value: '10' });
    const c = cleanCode({ code: 'FIVE', kind: 'amount', value: '5' }, TZ);
    if (!c.ok) throw new Error(c.error);
    await createCode(d1(sqlite), c.value);
    const a = await pay('fay@example.com', { discountCode: 'FIVE' });
    expect(a.amountCents).toBe(5500);
    await markOrderPaid(d1(sqlite), a.orderId);
    expect(stripe.refunds).toEqual([expect.objectContaining({ amountCents: 100 })]);
    await makeRule({ kind: 'spend_percent', value: '20' });
    const b = await pay('gus@example.com');
    expect(orderRow(b.orderId).first_order_offer_cents).toBeNull();
  });

  it('with sales tax: the tax on what is given back goes back too', async () => {
    tax.on = true;
    await makeRule({ kind: 'first_order', value: '10' });
    const a = await pay();
    expect(a.amountCents).toBe(6600);
    await markOrderPaid(d1(sqlite), a.orderId);
    expect(stripe.refunds).toEqual([expect.objectContaining({ amountCents: 660 })]);
    expect(tax.reversals).toEqual([{ orderId: a.orderId, now: 660, key: 'first-order' }]);
  });

  it('the rule in force at Pay is honoured, even if switched off before the payment lands; a minimum not met gives nothing', async () => {
    const id = await makeRule({ kind: 'first_order', value: '10', minOrder: '50' });
    const small = await pay('hal@example.com', {}, 1);
    expect(orderRow(small.orderId).first_order_offer_cents).toBeNull();
    const a = await pay('ida@example.com');
    await store.setRuleActive(d1(sqlite), id, false);
    await markOrderPaid(d1(sqlite), a.orderId);
    expect(stripe.refunds).toEqual([expect.objectContaining({ amountCents: 600 })]);
  });

  it('used up: no offer at Pay once its uses (its refunds) reach the limit', async () => {
    await makeRule({ kind: 'first_order', value: '10', maxUses: '1' });
    const a = await pay('jo@example.com');
    await markOrderPaid(d1(sqlite), a.orderId);
    const b = await pay('kai@example.com');
    expect(orderRow(b.orderId).first_order_offer_cents).toBeNull();
  });

  it('one person is one mailbox: Gmail dots, +tags and googlemail.com; old orders from before the rule count', async () => {
    const mailbox = await import('@/lib/norm-email');
    // The query's mailbox is the code's, address by address.
    const samples = ['Robin@gmail.com', 'r.o.bin+shop@googlemail.com', ' ROBIN+x@GMAIL.COM ', 'a.b+c@example.com', 'a.b@Example.com', '+tag@example.com', '...@gmail.com', 'no-at-sign', '@example.com', 'x+@gmail.com'];
    for (const e of samples) {
      const row = sqlite.prepare(`SELECT ${mailbox.mailboxSql('e')} AS k FROM (SELECT ? AS e)`).all(e)[0] as { k: string };
      expect(row.k, e).toBe(mailbox.mailboxKey(e));
    }
    // An order paid before the rule existed (no offer) still counts.
    const old = await pay('R.Obin@gmail.com');
    await markOrderPaid(d1(sqlite), old.orderId);
    await makeRule({ kind: 'first_order', value: '10' });
    const again = await pay('robin+gifts@googlemail.com');
    await markOrderPaid(d1(sqlite), again.orderId);
    expect(claims()).toEqual([]);
    // A new person: claimed; the same mailbox written another way: not again.
    const pat = await pay('pat.lee@gmail.com');
    await markOrderPaid(d1(sqlite), pat.orderId);
    const pat2 = await pay('PATLEE+2@googlemail.com');
    await markOrderPaid(d1(sqlite), pat2.orderId);
    expect(claims().map((c) => c.order_id)).toEqual([pat.orderId]);
    // Outside Gmail, dots are another person; a +tag is not.
    const al = await pay('a.l@example.com');
    await markOrderPaid(d1(sqlite), al.orderId);
    const al2 = await pay('a.l+news@example.com');
    await markOrderPaid(d1(sqlite), al2.orderId);
    const al3 = await pay('al@example.com');
    await markOrderPaid(d1(sqlite), al3.orderId);
    expect(claims().map((c) => c.order_id)).toEqual([pat.orderId, al.orderId, al3.orderId]);
  });

  it('the uses limit is strict: two first orders paid after it was offered to both, only one claim', async () => {
    await makeRule({ kind: 'first_order', value: '10', maxUses: '1' });
    const a = await pay('nia@example.com');
    const b = await pay('oz@example.com');
    // Both were offered at Pay (no claim yet); only one is given back.
    expect([orderRow(a.orderId).first_order_offer_cents, orderRow(b.orderId).first_order_offer_cents]).toEqual([600, 600]);
    await markOrderPaid(d1(sqlite), a.orderId);
    await markOrderPaid(d1(sqlite), b.orderId);
    expect(claims().map((c) => c.order_id)).toEqual([a.orderId]);
    expect(orderRow(b.orderId).first_order_checked_at).not.toBeNull();
    expect(stripe.refunds).toHaveLength(1);
  });

  it('a limit with room left never lets a repeat order through; superseded claims leave room', async () => {
    // Ray bought before the rule existed: no claim of Ray's to stop a second.
    const a = await pay('ray@example.com');
    await markOrderPaid(d1(sqlite), a.orderId);
    const id = await makeRule({ kind: 'first_order', value: '10', maxUses: '1' });
    const b = await pay('ray@example.com');
    await markOrderPaid(d1(sqlite), b.orderId);
    expect(claims()).toEqual([]);
    // A claim closed as superseded is no use: the one use is still there for someone else.
    const c = await pay('sky@example.com');
    stripe.failNext = 1;
    await markOrderPaid(d1(sqlite), c.orderId);
    sqlite.exec(`UPDATE first_order_claims SET state = 'superseded' WHERE order_id = ${c.orderId}`);
    const d = await pay('tam@example.com');
    await markOrderPaid(d1(sqlite), d.orderId);
    expect(claims().map((x) => [x.order_id, x.state])).toEqual([[c.orderId, 'superseded'], [d.orderId, 'done']]);
    expect(id).toBeGreaterThan(0);
  });

  it('without a usable AUTH_SECRET nothing is claimed (never the plain address); it waits for the key', async () => {
    await makeRule({ kind: 'first_order', value: '10' });
    vi.stubEnv('AUTH_SECRET', 'short');
    const a = await pay('pia@example.com');
    await markOrderPaid(d1(sqlite), a.orderId);
    expect(claims()).toEqual([]);
    expect(orderRow(a.orderId).first_order_checked_at).toBeNull();
    vi.stubEnv('AUTH_SECRET', `first-order-test-${'k'.repeat(40)}`);
    await first.settleFirstOrders(d1(sqlite));
    expect(claims()).toEqual([expect.objectContaining({ order_id: a.orderId, state: 'done', email: expect.stringMatching(/^fp:/) })]);
  });

  it('a refund made in Stripe’s dashboard while a claim waited is counted in the order’s figure', async () => {
    await makeRule({ kind: 'first_order', value: '10' });
    const a = await pay('sol@example.com');
    stripe.failNext = 1;
    await markOrderPaid(d1(sqlite), a.orderId);
    stripe.made.push({ id: 're_dash', status: 'succeeded', amount: 500, metadata: {}, pi: `pi_${a.orderId}` });
    await first.settleFirstOrders(d1(sqlite));
    expect(orderRow(a.orderId).refunded_amount).toBe(11); // $5 from the dashboard + this $6
    // A dashboard refund that left less than the claim, not yet in the order's figure: superseded, nothing more refunded.
    const b = await pay('ted@example.com');
    stripe.failNext = 1;
    await markOrderPaid(d1(sqlite), b.orderId);
    stripe.made.push({ id: 're_dash2', status: 'succeeded', amount: 5700, metadata: {}, pi: `pi_${b.orderId}` });
    stripe.refunds.length = 0;
    await first.settleFirstOrders(d1(sqlite));
    expect(stripe.refunds).toEqual([]);
    expect(claims().find((c) => c.order_id === b.orderId)).toMatchObject({ state: 'superseded' });
  });

  it('settles a waiting first-order claim from the matching manual Stripe refund', async () => {
    await makeRule({ kind: 'first_order', value: '10' });
    const a = await pay('offer-recovery@example.com');
    stripe.failNext = 1;
    await markOrderPaid(d1(sqlite), a.orderId);
    expect(claims()).toEqual([expect.objectContaining({ state: 'pending' })]);
    stripe.refunds.length = 0;
    stripe.made.push({ id: 're_manual_offer', status: 'succeeded', amount: 600,
      metadata: { first_order: String(a.orderId) }, pi: `pi_${a.orderId}` });

    await first.settleFirstOrders(d1(sqlite));
    expect(stripe.refunds).toEqual([]);
    expect(claims()).toEqual([expect.objectContaining({ state: 'done', last_error: null })]);
    expect(sqlite.prepare('SELECT stripe_refund_id FROM first_order_claims WHERE order_id = ?').all(a.orderId)[0])
      .toEqual({ stripe_refund_id: 're_manual_offer' });
    expect(orderRow(a.orderId).refunded_amount).toBe(6);
  });

  it('deleting a first-order rule that was offered or used only switches it off: its uses and its limit stay', async () => {
    const id = await makeRule({ kind: 'first_order', value: '10', maxUses: '1' });
    const a = await pay('uma@example.com');
    const b = await pay('vic@example.com');
    await markOrderPaid(d1(sqlite), a.orderId);
    expect(await store.deleteRule(d1(sqlite), id)).toBe('switched_off');
    await markOrderPaid(d1(sqlite), b.orderId);
    expect(claims().map((c) => c.order_id)).toEqual([a.orderId]);
    // Offered at Pay, nothing claimed yet: still switched off, not deleted.
    const id2 = await makeRule({ kind: 'first_order', value: '10', maxUses: '1' });
    await pay('wes@example.com');
    expect(await store.deleteRule(d1(sqlite), id2)).toBe('switched_off');
    // Never offered: deleted.
    const id3 = await makeRule({ kind: 'first_order', value: '10' });
    expect(await store.deleteRule(d1(sqlite), id3)).toBe('deleted');
  });

  it('does not save an offer for a rule deleted while checkout is calculating tax', async () => {
    const id = await makeRule({ kind: 'first_order', value: '10', maxUses: '1' });
    tax.on = true;
    tax.beforeCalculate = async () => {
      expect(await store.deleteRule(d1(sqlite), id)).toBe('deleted');
    };
    const a = await pay();
    expect(a.amountCents).toBe(6600);
    expect(orderRow(a.orderId)).toMatchObject({ first_order_rule_id: null, first_order_offer_cents: null });
    expect(await markOrderPaid(d1(sqlite), a.orderId)).toBe(true);
    expect(claims()).toEqual([]);
    expect(stripe.refunds).toHaveLength(0);
  });

  it('a claim with no gift card part is never taken as refunded by hand on the card side', async () => {
    await makeRule({ kind: 'first_order', value: '10' });
    const gc = await import('@/lib/gift-cards');
    const code = gc.newCode();
    const cardId = Number((sqlite.prepare(`INSERT INTO gift_cards (code_hash, last4, kind) VALUES (?, ?, 'purchased') RETURNING id`).all(await gc.codeHash(code, 'testpottery'), code.slice(-4))[0] as { id: number }).id);
    sqlite.exec(`INSERT INTO gift_card_moves (card_id, kind, cents) VALUES (${cardId}, 'issue', 3)`);
    // The gift card pays 3¢ of $60: the $6 back is all bank card (its share rounds to 0).
    const a = await pay('xan@example.com', { giftCode: gc.formatCode(code) });
    stripe.failNext = 1;
    await markOrderPaid(d1(sqlite), a.orderId);
    expect(claims()).toEqual([expect.objectContaining({ state: 'pending', card_cents: 0 })]);
    const { refundOrder } = await import('@/lib/admin-orders');
    expect(await refundOrder(d1(sqlite), a.orderId, { amount: 30 })).toMatchObject({ ok: true });
    await first.settleFirstOrders(d1(sqlite));
    expect(claims()).toEqual([expect.objectContaining({ state: 'done', card_cents: 0 })]);
  });

  it('the gift card’s part counts against what Stripe has left, even when the claim has none of it', async () => {
    await makeRule({ kind: 'first_order', value: '10' });
    const gc = await import('@/lib/gift-cards');
    const code = gc.newCode();
    const cardId = Number((sqlite.prepare(`INSERT INTO gift_cards (code_hash, last4, kind) VALUES (?, ?, 'purchased') RETURNING id`).all(await gc.codeHash(code, 'testpottery'), code.slice(-4))[0] as { id: number }).id);
    sqlite.exec(`INSERT INTO gift_card_moves (card_id, kind, cents) VALUES (${cardId}, 'issue', 3)`);
    const a = await pay('yul@example.com', { giftCode: gc.formatCode(code) });
    stripe.failNext = 1;
    await markOrderPaid(d1(sqlite), a.orderId);
    // $54.02 by hand ($53.99 through Stripe, 3¢ to the card): Stripe has $5.98 left of its $59.97, under the claim's $6.
    const { refundOrder } = await import('@/lib/admin-orders');
    expect(await refundOrder(d1(sqlite), a.orderId, { amount: 54.02 })).toMatchObject({ ok: true });
    const before = stripe.refunds.length;
    await first.settleFirstOrders(d1(sqlite));
    expect(stripe.refunds).toHaveLength(before);
    expect(claims()).toEqual([expect.objectContaining({ state: 'superseded' })]);
  });

  it('a refund Stripe failed is never taken as paid: it waits, with the reason for the owner', async () => {
    await makeRule({ kind: 'first_order', value: '10' });
    // Refused when made.
    const a = await pay('yan@example.com');
    stripe.statusNext = 'failed';
    await markOrderPaid(d1(sqlite), a.orderId);
    expect(claims()).toEqual([expect.objectContaining({ state: 'pending', last_error: expect.stringMatching(/failed: refund it by hand/) })]);
    // Made, then failed later, and the save lost: a retry doesn't replay the old success.
    const b = await pay('zed@example.com');
    await markOrderPaid(d1(sqlite), b.orderId);
    stripe.made.find((r) => r.pi === `pi_${b.orderId}`)!.status = 'failed';
    sqlite.exec(`UPDATE first_order_claims SET state = 'pending' WHERE order_id = ${b.orderId}`);
    const before = stripe.refunds.length;
    await first.settleFirstOrder(d1(sqlite), b.orderId, { retryNow: true });
    expect(stripe.refunds).toHaveLength(before);
    expect(claims().find((c) => c.order_id === b.orderId)).toMatchObject({ state: 'pending', last_error: expect.stringMatching(/failed/) });
  });

  it('the owner refunded while a claim waited: the order’s refunded figures are the truth, so the rest can still be refunded', async () => {
    await makeRule({ kind: 'first_order', value: '10' });
    const gc = await import('@/lib/gift-cards');
    const code = gc.newCode();
    const cardId = Number((sqlite.prepare(`INSERT INTO gift_cards (code_hash, last4, kind) VALUES (?, ?, 'purchased') RETURNING id`).all(await gc.codeHash(code, 'testpottery'), code.slice(-4))[0] as { id: number }).id);
    sqlite.exec(`INSERT INTO gift_card_moves (card_id, kind, cents) VALUES (${cardId}, 'issue', 2000)`);
    const a = await pay('quin@example.com', { giftCode: gc.formatCode(code) });
    stripe.failNext = 1;
    await markOrderPaid(d1(sqlite), a.orderId);
    expect(claims()).toEqual([expect.objectContaining({ state: 'pending', refund_cents: 600, card_cents: 200 })]);
    // $15 by hand: $5 back on the gift card, $10 through Stripe.
    const { refundOrder } = await import('@/lib/admin-orders');
    expect(await refundOrder(d1(sqlite), a.orderId, { amount: 15 })).toMatchObject({ ok: true });
    // And $1 more put back on the card by a refund whose save failed: the ledger is ahead of the order's figure.
    sqlite.exec(`INSERT INTO gift_card_moves (card_id, order_id, kind, cents, reason) VALUES (${cardId}, ${a.orderId}, 'refund', 100, 'refund:lost-save')`);
    await first.settleFirstOrders(d1(sqlite));
    expect(claims()).toEqual([expect.objectContaining({ state: 'done' })]);
    // Stripe: $10 + $4; the gift card: $5 + $1 + $2, as its ledger says.
    expect(orderRow(a.orderId)).toMatchObject({ refunded_amount: 14, card_refunded_amount: 8 });
    expect(await gc.cardBalance(d1(sqlite), cardId)).toBe(800);
    // "Refund the rest" works: $60 - $22.
    expect(await refundOrder(d1(sqlite), a.orderId, {})).toMatchObject({ ok: true, fullyRefunded: true, refundedAmount: 60 });
  });

  it('a gift card paid part: its share goes back on the card, the rest to the bank card; held, it is charged first', async () => {
    await makeRule({ kind: 'first_order', value: '10' });
    const gc = await import('@/lib/gift-cards');
    const code = gc.newCode();
    const cardId = Number((sqlite.prepare(`INSERT INTO gift_cards (code_hash, last4, kind) VALUES (?, ?, 'purchased') RETURNING id`).all(await gc.codeHash(code, 'testpottery'), code.slice(-4))[0] as { id: number }).id);
    sqlite.exec(`INSERT INTO gift_card_moves (card_id, kind, cents) VALUES (${cardId}, 'issue', 2000)`);
    const a = await pay('lu@example.com', { giftCode: gc.formatCode(code) });
    // $60: the card pays $20, the bank card $40. $6 back: $2 to the gift card, $4 to the bank card.
    sqlite.exec(`UPDATE orders SET status = 'pending', paid_at = CURRENT_TIMESTAMP WHERE id = ${a.orderId}`);
    // Still only held: charged first, as a refund does, then claimed.
    expect(await first.settleFirstOrders(d1(sqlite))).toEqual({ tried: 1 });
    expect(claims()).toEqual([expect.objectContaining({ refund_cents: 600, card_cents: 200, state: 'done' })]);
    expect(stripe.refunds).toEqual([expect.objectContaining({ amountCents: 400 })]);
    expect(await gc.cardBalance(d1(sqlite), cardId)).toBe(200);
    expect(orderRow(a.orderId)).toMatchObject({ refunded_amount: 4, card_refunded_amount: 2 });
    const back = await first.settleFirstOrder(d1(sqlite), a.orderId);
    expect(back).toEqual({ cents: 600, giftCents: 200, giftLast4: code.slice(-4), pending: false });
    // Settled again: the card is credited once.
    expect(await gc.cardBalance(d1(sqlite), cardId)).toBe(200);
  });
});

describe('the owner and the pages', () => {
  it('the owner can make it: a whole percent from 1 to 90', () => {
    expect(store.cleanRule({ kind: 'first_order', value: '15', minOrder: '40' }, TZ)).toMatchObject({ ok: true, value: { kind: 'first_order', value: 15, minOrderCents: 4000 } });
    for (const v of ['0', '91', '7.5', '']) expect(store.cleanRule({ kind: 'first_order', value: v }, TZ).ok, v).toBe(false);
    expect(readFileSync(path.join(process.cwd(), 'components/admin-ui/AutoDiscounts.tsx'), 'utf8')).toContain("{ kind: 'first_order', label: 'First order'");
  });

  it('one line before paying, the same for everyone: on a piece that can be bought, and in the cart; never in the chooser', async () => {
    await makeRule({ kind: 'first_order', value: '10' });
    const db = d1(sqlite);
    const ctx = await loadPieceCtx(db, (await getPublicPiece(db, 'mug'))!, null);
    expect(ctx.firstOrder).toBe('First order? 10% back to your card after you pay, less any discount the order already gets.');
    expect(ctx.offers).toEqual([]);
    expect(await store.publicOffers(db)).toEqual([]);
    expect(readFileSync(path.join(process.cwd(), 'components/site-sections/render-pages.tsx'), 'utf8')).toContain('{p.firstOrder && <p className={piece.offers}>{p.firstOrder}</p>}');
    expect(readFileSync(path.join(process.cwd(), 'app/cart/page.tsx'), 'utf8')).toContain('firstOrder={first ? firstOrderLine(first) : null}');
    expect(readFileSync(path.join(process.cwd(), 'app/cart/CartClient.tsx'), 'utf8')).toContain('{firstOrder && <p className={styles.hint}>{firstOrder}</p>}');
    // The confirmation page and the owner's order page say what came back.
    expect(readFileSync(path.join(process.cwd(), 'app/checkout/success/[id]/page.tsx'), 'utf8')).toContain('firstOrderPaidLine(');
    expect(readFileSync(path.join(process.cwd(), 'app/(admin)/admin/orders/[id]/page.tsx'), 'utf8')).toContain('First-order discount:');
    // Where the order is looked at, a waiting claim is tried again (sites without the daily trigger).
    for (const f of ['app/checkout/success/[id]/page.tsx', 'app/(admin)/admin/orders/[id]/page.tsx']) expect(readFileSync(path.join(process.cwd(), f), 'utf8'), f).toMatch(/await settleFirstOrder\(db, orderId\)\.catch/);
    // The daily job tries again with the Worker's own key.
    expect(readFileSync(path.join(process.cwd(), 'custom-worker.js'), 'utf8')).toMatch(/settleFirstOrders\(env\.DB, \{\s*secretKey: [^,]+,\s*authSecret:/);
  });
});
