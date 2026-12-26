// Customer tools 4 (migration 0106): quotes with a pay link. From a person in Contacts the client writes one price, what
// it's for, pickup or shipping and an expiry; the person pays it on the site, and it becomes an order. The amount always
// comes from the quote; cancelling or expiry stops any pending payment; a payment that lands anyway is kept and flagged.
// Made-up sites only (helpers/test-sites.ts).
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let sqlite: DatabaseSync;
let session: unknown = { user: { id: '1', role: 'admin' } };
/** A test can wrap the app's database (to force an interleaving at an exact query). */
const dbHook = vi.hoisted(() => ({ wrap: null as null | ((db: D1Database) => D1Database) }));
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => (dbHook.wrap ? dbHook.wrap(d1(sqlite)) : d1(sqlite)) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('not found'); }, useRouter: () => ({ push: () => {}, refresh: () => {} }) }));
const mails = vi.hoisted(() => [] as { to: string; subject: string; text: string; html: string; kind: string }[]);
const mailFails = vi.hoisted(() => ({ on: false }));
vi.mock('@/lib/email/transport', async (orig) => ({
  ...(await orig<typeof import('@/lib/email/transport')>()),
  sendEmail: async (m: { to: string; subject: string; text: string; html: string; kind: string }) =>
    mailFails.on ? { success: false, error: 'down' } : (mails.push(m), { success: true, error: null }),
}));
/** A fake Stripe: each PaymentIntent's status (set a test's own), whether cancels work, and a hook that holds a create. */
const stripe = vi.hoisted(() => ({
  intents: [] as { amountCents: number; orderId: number; email?: string | null; description: string }[],
  status: {} as Record<string, string>,
  amount: {} as Record<string, number>,
  cancelled: [] as string[],
  /** PaymentIntents Stripe answers 404 for (keys rotated, test to live). */
  missing: new Set<string>(),
  taxTx: [] as { calc: string; orderId: number; key?: string | null }[],
  cancelWorks: true,
  reachable: true,
  /** The key's Stripe account and mode (lib/stripe.ts stripeAccount), recorded on each payment: a 404 is trusted only under the same one. */
  account: 'acct_quotes:test' as string | null,
  hold: null as null | Promise<void>,
  tax: 0,
}));
vi.mock('@/lib/stripe', async (orig) => ({
  ...(await orig<typeof import('@/lib/stripe')>()),
  hasStripeKeys: () => true,
  stripeAccount: async () => stripe.account,
  createOrderPaymentIntent: async (p: { amountCents: number; orderId: number; email?: string | null; description: string }) => {
    stripe.intents.push(p);
    if (stripe.hold) await stripe.hold;
    stripe.status[`pi_${p.orderId}`] = 'requires_payment_method';
    stripe.amount[`pi_${p.orderId}`] = p.amountCents;
    return { id: `pi_${p.orderId}`, client_secret: `cs_${p.orderId}` };
  },
  lookupPaymentIntent: async (id: string) =>
    !stripe.reachable
      ? null
      : stripe.missing.has(id)
        ? 'missing'
        : stripe.status[id]
          ? { id, status: stripe.status[id], amount: stripe.amount[id], currency: 'usd', client_secret: `cs_${id.slice(3)}`, metadata: { orderId: id.slice(3) } }
          : null,
  retrievePaymentIntent: async (id: string) =>
    stripe.reachable && stripe.status[id]
      ? { id, status: stripe.status[id], amount: stripe.amount[id], currency: 'usd', client_secret: `cs_${id.slice(3)}`, metadata: { orderId: id.slice(3) } }
      : null,
  cancelPaymentIntent: async (id: string) => {
    if (!stripe.reachable || !stripe.cancelWorks || ['succeeded', 'processing', 'requires_capture'].includes(stripe.status[id])) return false;
    stripe.cancelled.push(id);
    stripe.status[id] = 'canceled';
    return true;
  },
}));
vi.mock('@/lib/tax', async (orig) => ({
  ...(await orig<typeof import('@/lib/tax')>()),
  calculateTax: async () => ({ taxCents: stripe.tax, calculationId: 'taxcalc_1' }),
  recordTaxTransaction: async (calc: string, orderId: number, key?: string | null) => (stripe.taxTx.push({ calc, orderId, key }), 'taxtx_1'),
}));

const quotes = await import('@/lib/quotes');
const { markOrderPaid } = await import('@/lib/payments');
const { getOrderWithDetails } = await import('@/lib/orders');
const { setSiteKey } = await import('@/lib/site');
const { deleteDataByEmail } = await import('@/lib/account-deletion');
const { purgeExpiredData } = await import('@/lib/retention');
const { showcaseAllows } = await import('@/lib/showcase');
const groups = await import('@/lib/contact-groups');
const { sendReviewRequests } = await import('@/lib/review-requests');
const createRoute = await import('@/app/api/admin/quotes/route');
const cancelRoute = await import('@/app/api/admin/quotes/[id]/route');
const sendRoute = await import('@/app/api/admin/quotes/[id]/send/route');
const payRoute = await import('@/app/api/quote/[link]/pay/route');
const { default: QuotePage } = await import('@/app/quote/[link]/page');
const { default: OrderPage } = await import('@/app/orders/[id]/page');
const { default: QuotePanel } = await import('@/app/(admin)/admin/contacts/[key]/QuotePanel');
const { createElement } = await import('react');
const { sweepQuotePayments, stopQuotePayments } = await import('@/lib/quote-stop');
const { syncOrderPayment } = await import('@/lib/payments');

const SECRET = 'test-auth-secret-'.padEnd(48, 'x');
const db = () => d1(sqlite);
const exec = (sql: string) => sqlite.exec(sql);
const rows = <T = Record<string, unknown>>(sql: string) => sqlite.prepare(sql).all() as T[];

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  setSiteKey('testcandles');
  process.env.AUTH_SECRET = SECRET;
  session = { user: { id: '1', role: 'admin' } };
  mails.length = 0;
  stripe.intents.length = 0;
  stripe.cancelled.length = 0;
  stripe.tax = 0;
  stripe.status = {};
  stripe.amount = {};
  stripe.missing = new Set();
  stripe.taxTx = [];
  stripe.cancelWorks = true;
  stripe.reachable = true;
  stripe.account = 'acct_quotes:test';
  stripe.hold = null;
  dbHook.wrap = null;
  mailFails.on = false;
  process.env.STRIPE_SECRET_KEY = 'sk_test_quotes';
  exec(`INSERT INTO contact_messages (name, email, message) VALUES ('Robin Vale', 'robin@example.com', 'Can you fix my vase?')`);
  exec(`UPDATE shop_settings SET live = 1`);
});
afterEach(() => {
  setSiteKey(undefined);
  delete process.env.AUTH_SECRET;
  delete process.env.STRIPE_SECRET_KEY;
});

const req = (url: string, method: string, body?: unknown, over: Record<string, string> = {}) => {
  const text = body === undefined ? undefined : JSON.stringify(body);
  return new Request(`http://localhost${url}`, { method, headers: { 'content-type': 'application/json', origin: 'http://localhost', 'cf-connecting-ip': `198.51.100.${Math.floor(Math.random() * 250)}`, ...(text !== undefined ? { 'content-length': String(new TextEncoder().encode(text).length) } : {}), ...over }, body: text });
};
const json = async (r: Response) => (await r.json()) as { success: boolean; data?: Record<string, unknown>; error?: string };
const GOOD = { email: 'Robin@Example.com', description: 'Repair the blue vase & glaze the rim', amountCents: 8500, fulfillment: 'pickup', days: 14 };
async function make(over: Record<string, unknown> = {}) {
  const r = await json(await createRoute.POST(req('/api/admin/quotes', 'POST', { ...GOOD, ...over })));
  expect(r.success, r.error).toBe(true);
  return { id: r.data!.id as number, link: r.data!.link as string };
}
const pay = (link: string, body: unknown = {}, origin = 'http://localhost') => payRoute.POST(req(`/api/quote/${link}/pay`, 'POST', body, { origin }), { params: Promise.resolve({ link }) });
const SHIP = { name: 'Robin Vale', address: { line1: '1 Main St', city: 'Chico', state: 'CA', postal_code: '95926', country: 'US' } };

describe('making a quote', () => {
  it('only for someone in Contacts, an admin from the sign-in address; the price, words, delivery and days are checked', async () => {
    expect((await createRoute.POST(req('/api/admin/quotes', 'POST', { ...GOOD, email: 'stranger@example.com' }))).status).toBe(404);
    expect((await createRoute.POST(req('/api/admin/quotes', 'POST', GOOD, { origin: 'https://evil.example' }))).status).toBe(403);
    for (const bad of [{ description: '' }, { description: 'x'.repeat(501) }, { description: 'see https://x.example' }, { amountCents: 49 }, { amountCents: 1_000_001 }, { amountCents: 12.5 }, { fulfillment: 'drone' }, { days: 0 }, { days: 91 }])
      expect((await createRoute.POST(req('/api/admin/quotes', 'POST', { ...GOOD, ...bad }))).status, JSON.stringify(bad)).toBe(400);
    const { id, link } = await make();
    expect(link).toMatch(new RegExp(`^${id}\\.[0-9a-f]{32}$`));
    expect(rows('SELECT email, name, amount_cents, fulfillment, status FROM quotes')).toEqual([{ email: 'robin@example.com', name: 'Robin Vale', amount_cents: 8500, fulfillment: 'pickup', status: 'open' }]);
    session = null;
    expect((await createRoute.POST(req('/api/admin/quotes', 'POST', GOOD))).status).toBe(401);
  });
});

describe('where quotes can be paid', () => {
  it('like checkout: while the shop is offline only an admin can pay; a site without a shop has no quotes at all', async () => {
    const { link } = await make();
    exec(`UPDATE shop_settings SET live = 0`);
    session = null;
    const off = await pay(link);
    expect(off.status).toBe(503);
    expect((await json(off)).error).toMatch(/offline/);
    expect(rows('SELECT id FROM orders')).toEqual([]);
    session = { user: { id: '1', role: 'admin' } };
    expect((await pay(link)).status).toBe(200);
    exec(`UPDATE shop_settings SET live = 1`);
    setSiteKey('testclub');
    expect((await createRoute.POST(req('/api/admin/quotes', 'POST', GOOD))).status).toBe(404);
    // A quote row and a link that is valid for this site (made directly): still nothing to pay or show.
    const v = quotes.checkQuote(GOOD);
    if (!v.ok) throw new Error(v.error);
    const clubLink = (await quotes.quoteLink(await quotes.createQuote(db(), { email: 'robin@example.com', name: 'Robin Vale' }, v.value)))!;
    expect(await quotes.readQuoteLink(clubLink)).toBeTruthy();
    expect((await pay(clubLink)).status).toBe(404);
    await expect(QuotePage({ params: Promise.resolve({ link: clubLink }) })).rejects.toThrow('not found');
  });
});

describe('the link', () => {
  it('names only its own quote: forged, edited, non-canonical or another site’s links are refused', async () => {
    const { id, link } = await make();
    expect(await quotes.readQuoteLink(link)).toBe(id);
    const mac = link.split('.')[1];
    const other = (await (await import('@/lib/email-suppression')).labelledKey(quotes.QUOTE_LABEL, SECRET, 'testdiner'))!;
    const { hmacHex } = await import('@/lib/email-suppression');
    for (const bad of [`${id}.${mac.slice(0, -1)}${mac.endsWith('0') ? '1' : '0'}`, `${id + 1}.${mac}`, `0${id}.${mac}`, `+${id}.${mac}`, ` ${id}.${mac}`, `${id}.${mac}0`, `${id}.${(await hmacHex(other, String(id))).slice(0, 32)}`, '', 7])
      expect(await quotes.readQuoteLink(bad), String(bad)).toBeNull();
  });

  it('every labelled key has a label no other label starts with (keys for different jobs can never coincide)', () => {
    const labels = new Set<string>();
    for (const f of readdirSync('lib').filter((n) => n.endsWith('.ts'))) for (const m of readFileSync(path.join('lib', f), 'utf8').matchAll(/'([a-z][a-z-]*:v1:)'/g)) labels.add(m[1]);
    expect(labels.has(quotes.QUOTE_LABEL)).toBe(true);
    for (const a of labels) for (const b of labels) if (a !== b) expect(b.startsWith(a), `${a} / ${b}`).toBe(false);
  });

  it('the pay page shows what it’s for, the price and until when: never the name or email', async () => {
    const { link } = await make();
    const html = renderToStaticMarkup((await QuotePage({ params: Promise.resolve({ link }) })) as ReactElement);
    expect(html).toContain('Repair the blue vase &amp; glaze the rim');
    expect(html).toContain('$85');
    expect(html).not.toMatch(/Robin|robin@example\.com/i);
    await expect(QuotePage({ params: Promise.resolve({ link: link.replace(/.$/, (c) => (c === '0' ? '1' : '0')) }) })).rejects.toThrow();
  });
});

describe('paying', () => {
  it('makes an order for exactly the quote’s amount (whatever the browser sends), with its payment', async () => {
    const { id, link } = await make();
    const r = await json(await pay(link, { amountCents: 1, total: 1 }));
    expect(r.data).toMatchObject({ amountCents: 8500, clientSecret: expect.stringMatching(/^cs_/) });
    expect(rows('SELECT status, total_amount, quote_id, fulfillment FROM orders')).toEqual([{ status: 'pending_payment', total_amount: 85, quote_id: id, fulfillment: 'pickup' }]);
    // The payment carries no email (no receipt address) and no description of the work: its client secret is the link's.
    expect(stripe.intents).toEqual([expect.objectContaining({ amountCents: 8500, description: `Test Candle Co quote #${id}` })]);
    expect(stripe.intents[0].email ?? null).toBeNull();
    expect((await pay(link, {}, 'https://evil.example')).status).toBe(403);
  });

  it('shipping asks for a complete US address; sales tax is added only while the switch is on', async () => {
    const { link } = await make({ fulfillment: 'ship' });
    // Stripe Tax would charge 744, but the site's switch is off: no tax.
    stripe.tax = 744;
    expect((await pay(link, {})).status).toBe(400);
    expect((await pay(link, { shipping: { ...SHIP, address: { ...SHIP.address, country: 'CA' } } })).status).toBe(400);
    expect((await json(await pay(link, { shipping: SHIP }))).data).toMatchObject({ amountCents: 8500 });
    exec(`UPDATE shop_settings SET tax_enabled = 1`);
    expect((await json(await pay(link, { shipping: SHIP }))).data).toMatchObject({ amountCents: 9244 });
    expect(rows(`SELECT tax_amount FROM orders WHERE status = 'pending_payment'`)).toEqual([{ tax_amount: 7.44 }]);
  });

  it('pressing Pay again replaces the pending order, its payment stopped: at most one paid order', async () => {
    const { link } = await make();
    await pay(link);
    await pay(link);
    expect(rows('SELECT status FROM orders ORDER BY id')).toEqual([{ status: 'cancelled' }, { status: 'pending_payment' }]);
    expect(stripe.cancelled).toEqual(['pi_1']);
  });

  it('paid: the quote is paid with its order, once; the order shows the quote as its line', async () => {
    const { id, link } = await make();
    const orderId = (await json(await pay(link))).data!.orderId as number;
    expect(await markOrderPaid(db(), orderId)).toBe(true);
    expect(await markOrderPaid(db(), orderId)).toBe(false);
    expect(rows('SELECT status, order_id FROM quotes')).toEqual([{ status: 'paid', order_id: orderId }]);
    const d = (await getOrderWithDetails(orderId))!;
    expect(d.items).toEqual([expect.objectContaining({ productName: 'Quote: Repair the blue vase & glaze the rim', quantity: 1, unitPrice: 85 })]);
    expect(mails.find((m) => m.kind === 'order_confirmation')?.text ?? '').toContain('Quote: Repair the blue vase');
    // Paid: the link answers so, and can't start another payment.
    expect((await pay(link)).status).toBe(410);
    expect(quotes.paidLate((await quotes.getQuote(db(), id))!)).toBe(false);
  });
});

describe('one quote, one payment (security review)', () => {
  const pending = () => rows<{ id: number }>(`SELECT id FROM orders WHERE status = 'pending_payment'`);

  it('a payment that went through (before its webhook) is never replaced: 409, nothing new, nothing cancelled', async () => {
    const { link } = await make();
    await pay(link);
    for (const st of ['succeeded', 'processing', 'requires_capture']) {
      stripe.status.pi_1 = st;
      const r = await pay(link);
      expect(r.status, st).toBe(409);
      expect((await json(r)).error).toMatch(/already going through/);
    }
    expect(rows('SELECT id, status FROM orders')).toEqual([{ id: 1, status: 'pending_payment' }]);
    expect(stripe.cancelled).toEqual([]);
    expect(stripe.intents).toHaveLength(1);
  });

  it('a cancel Stripe doesn’t confirm leaves the order waiting (never cancelled in our records alone); the daily job tries again', async () => {
    const { id, link } = await make();
    await pay(link);
    stripe.cancelWorks = false;
    expect((await pay(link)).status).toBe(503);
    expect(pending()).toEqual([{ id: 1 }]);
    // The client cancels the quote: the quote is cancelled, its payment still can't be.
    expect(await quotes.cancelQuote(db(), id)).toBe(true);
    expect(pending()).toEqual([{ id: 1 }]);
    expect(await sweepQuotePayments(db(), 'sk_test_quotes')).toEqual({ quotes: 1, left: 1 });
    stripe.cancelWorks = true;
    // Tried again the next day, not on every run.
    expect(await sweepQuotePayments(db(), 'sk_test_quotes')).toEqual({ quotes: 0, left: 0 });
    const tomorrow = new Date(Date.now() + 86_400_000);
    expect(await sweepQuotePayments(db(), 'sk_test_quotes', tomorrow)).toEqual({ quotes: 1, left: 0 });
    expect(pending()).toEqual([]);
    expect(stripe.cancelled).toEqual(['pi_1']);
    expect(await sweepQuotePayments(db(), 'sk_test_quotes', tomorrow)).toEqual({ quotes: 0, left: 0 });
  });

  it('the daily job stops a past-date quote’s waiting payment, and leaves an open quote’s alone', async () => {
    const a = await make();
    await pay(a.link);
    const b = await make({ description: 'Glaze the lid' });
    await pay(b.link);
    exec(`UPDATE quotes SET expires_at = datetime('now', '-1 minute') WHERE id = ${a.id}`);
    expect(await sweepQuotePayments(db(), 'sk_test_quotes')).toEqual({ quotes: 1, left: 0 });
    expect(stripe.cancelled).toEqual(['pi_1']);
    expect(rows('SELECT id, status FROM orders ORDER BY id')).toEqual([{ id: 1, status: 'cancelled' }, { id: 2, status: 'pending_payment' }]);
  });

  it('Stripe unreachable: nothing is cancelled and nothing new is made', async () => {
    const { link } = await make();
    await pay(link);
    stripe.reachable = false;
    expect((await pay(link)).status).toBe(503);
    expect(rows('SELECT id, status FROM orders')).toEqual([{ id: 1, status: 'pending_payment' }]);
    expect(await stopQuotePayments(db(), 1, 'sk_test_quotes')).toBe('unknown');
  });

  it('a payment Stripe has no record of (404: keys rotated, test to live) is gone: its order goes and pay goes on', async () => {
    const { id, link } = await make();
    await pay(link);
    stripe.missing.add('pi_1');
    expect(rows('SELECT stripe_account FROM orders')).toEqual([{ stripe_account: 'acct_quotes:test' }]);
    // Under a key for another account, the same account in live mode, or one that can't say (a restricted key), a 404
    // proves nothing (those 404 every older payment): left alone.
    for (const other of ['acct_other:test', 'acct_quotes:live', null]) {
      stripe.account = other;
      expect((await pay(link)).status, String(other)).toBe(503);
      expect(rows('SELECT id, status FROM orders ORDER BY id')).toEqual([{ id: 1, status: 'pending_payment' }]);
    }
    stripe.account = 'acct_quotes:test';
    expect((await pay(link)).status).toBe(200);
    expect(rows('SELECT id, status FROM orders ORDER BY id')).toEqual([{ id: 1, status: 'cancelled' }, { id: 2, status: 'pending_payment' }]);
    // The daily job clears one too, so it never retries forever; not being able to ask Stripe is still left alone.
    stripe.missing.add('pi_2');
    exec(`UPDATE quotes SET status = 'cancelled' WHERE id = ${id}`);
    stripe.reachable = false;
    expect(await sweepQuotePayments(db(), 'sk_test_quotes')).toEqual({ quotes: 1, left: 1 });
    expect(pending()).toEqual([{ id: 2 }]);
    stripe.reachable = true;
    expect(await sweepQuotePayments(db(), 'sk_test_quotes', new Date(Date.now() + 86_400_000))).toEqual({ quotes: 1, left: 0 });
    expect(pending()).toEqual([]);
    expect(stripe.cancelled).toEqual([]);
  });

  it('a payment Stripe already shows cancelled counts as stopped', async () => {
    const { link } = await make();
    await pay(link);
    stripe.status.pi_1 = 'canceled';
    expect((await pay(link)).status).toBe(200);
    expect(rows('SELECT status FROM orders ORDER BY id')).toEqual([{ status: 'cancelled' }, { status: 'pending_payment' }]);
    expect(stripe.cancelled).toEqual([]);
  });

  it('two pay requests at once: the second waits its turn (409), and only one payable order is made', async () => {
    const { id, link } = await make();
    let release = () => {};
    stripe.hold = new Promise<void>((r) => (release = r));
    const first = pay(link);
    await vi.waitFor(() => expect(stripe.intents).toHaveLength(1));
    const second = await pay(link);
    expect(second.status).toBe(409);
    stripe.hold = null;
    release();
    expect((await first).status).toBe(200);
    expect(pending()).toHaveLength(1);
    expect(stripe.intents).toHaveLength(1);
    // The claim is let go: the next press can go ahead.
    expect(rows(`SELECT paying_until FROM quotes WHERE id = ${id}`)).toEqual([{ paying_until: null }]);
    expect((await pay(link)).status).toBe(200);
    expect(pending()).toHaveLength(1);
    // And the unique index backs it: two waiting orders for one quote can't exist.
    expect(() => exec(`INSERT INTO orders (customer_id, status, total_amount, quote_id) VALUES (1, 'pending_payment', 85, ${id})`)).toThrow(/UNIQUE/);
  });

  it('cancelled while its payment was being made: that payment never leaves the server', async () => {
    const { id, link } = await make();
    let release = () => {};
    stripe.hold = new Promise<void>((r) => (release = r));
    const paying = pay(link);
    await vi.waitFor(() => expect(stripe.intents).toHaveLength(1));
    await quotes.cancelQuote(db(), id);
    stripe.hold = null;
    release();
    const r = await paying;
    expect(r.status).toBe(410);
    expect(JSON.stringify(await json(r))).not.toMatch(/cs_/);
    expect(stripe.cancelled).toEqual(['pi_1']);
    expect(pending()).toEqual([]);
  });

  it('past its date while its payment was being made: that payment never leaves the server either', async () => {
    const { id, link } = await make();
    let release = () => {};
    stripe.hold = new Promise<void>((r) => (release = r));
    const paying = pay(link);
    await vi.waitFor(() => expect(stripe.intents).toHaveLength(1));
    exec(`UPDATE quotes SET expires_at = datetime('now', '-1 second') WHERE id = ${id}`);
    stripe.hold = null;
    release();
    const r = await paying;
    expect(r.status).toBe(410);
    expect(JSON.stringify(await json(r))).not.toMatch(/cs_/);
    expect(stripe.cancelled).toEqual(['pi_1']);
    expect(pending()).toEqual([]);
  });

  it('a stop that read an order before its payment was saved can’t cancel it unseen (the forced interleaving)', async () => {
    const { id, link } = await make();
    // A: its claim has run out (a slow request), and it is making its payment now.
    let release = () => {};
    stripe.hold = new Promise<void>((r) => (release = r));
    const a = pay(link);
    await vi.waitFor(() => expect(stripe.intents).toHaveLength(1));
    // B: reads A's order (no payment saved yet). Too young to be a leftover: B leaves it and answers "try again".
    exec(`UPDATE quotes SET paying_until = datetime('now', '-1 second') WHERE id = ${id}`);
    const b = await pay(link);
    expect(b.status).toBe(503);
    stripe.hold = null;
    release();
    expect((await a).status).toBe(200);
    expect(pending()).toEqual([{ id: 1 }]);
    expect(stripe.intents).toHaveLength(1);
  });

  it('a cancel acts only on what was read: a payment saved between the read and the cancel is never orphaned', async () => {
    const { id } = await make();
    // A leftover-looking order (old, no payment yet)...
    exec(`INSERT INTO customers (id, name, email) VALUES (1, 'Robin Vale', 'robin@example.com')`);
    exec(`INSERT INTO orders (customer_id, status, total_amount, quote_id, created_at) VALUES (1, 'pending_payment', 85, ${id}, datetime('now', '-1 hour'))`);
    // ...and a payment saved on it exactly between B's read and B's cancel (forced: the database runs it first).
    const base = db();
    const racing = new Proxy(base, {
      get(t, k) {
        if (k !== 'prepare') return Reflect.get(t, k);
        return (q: string) => {
          if (q.startsWith(`UPDATE orders SET status = 'cancelled'`)) exec(`UPDATE orders SET stripe_payment_intent_id = 'pi_late' WHERE quote_id = ${id}`);
          return t.prepare(q);
        };
      },
    });
    expect(await stopQuotePayments(racing as D1Database, id, 'sk_test_quotes')).toBe('unknown');
    expect(rows(`SELECT status, stripe_payment_intent_id AS pi FROM orders`)).toEqual([{ status: 'pending_payment', pi: 'pi_late' }]);
  });

  it('A re-reads its own order after saving its payment: stopped meanwhile, the payment never leaves the server', async () => {
    const { link } = await make();
    let release = () => {};
    stripe.hold = new Promise<void>((r) => (release = r));
    const a = pay(link);
    await vi.waitFor(() => expect(stripe.intents).toHaveLength(1));
    // Old enough to count as a leftover: a stop cancels it before A saves.
    exec(`UPDATE orders SET created_at = datetime('now', '-1 hour')`);
    expect(await stopQuotePayments(db(), 1, 'sk_test_quotes')).toBe('stopped');
    stripe.hold = null;
    release();
    const r = await a;
    expect(r.status).toBe(410);
    expect(JSON.stringify(await json(r))).not.toMatch(/cs_/);
    expect(stripe.cancelled).toEqual(['pi_1']);
  });

  it('stopped right after A saved its payment (before A answers): A reads its order again and never hands the payment out', async () => {
    const { link } = await make();
    let fired = false;
    dbHook.wrap = (base) =>
      new Proxy(base, {
        get(t, k) {
          if (k !== 'prepare') return Reflect.get(t, k);
          return (q: string) => {
            // The moment A reads its own order back, another request has just stopped it (Stripe confirmed).
            if (!fired && q.startsWith('SELECT status, stripe_payment_intent_id AS pi FROM orders')) {
              fired = true;
              stripe.status.pi_1 = 'canceled';
              exec(`UPDATE orders SET status = 'cancelled' WHERE id = 1`);
            }
            return t.prepare(q);
          };
        },
      });
    const r = await pay(link);
    expect(fired).toBe(true);
    expect(r.status).toBe(410);
    expect(JSON.stringify(await json(r))).not.toMatch(/cs_/);
  });

  it('with no key to ask Stripe, an order with a payment is never cancelled', async () => {
    const { link } = await make();
    await pay(link);
    expect(await stopQuotePayments(db(), 1, null)).toBe('unknown');
    expect(await sweepQuotePayments(db(), null)).toEqual({ quotes: 0, left: 0 });
    exec(`UPDATE quotes SET status = 'cancelled'`);
    delete process.env.STRIPE_SECRET_KEY;
    expect(await sweepQuotePayments(db(), null)).toEqual({ quotes: 1, left: 1 });
    expect(pending()).toEqual([{ id: 1 }]);
  });

  it('the daily job records a payment whose webhook never came (paid after the quote was cancelled)', async () => {
    const { id, link } = await make();
    const orderId = (await json(await pay(link))).data!.orderId as number;
    exec(`UPDATE quotes SET status = 'cancelled', cancelled_at = datetime('now', '-1 hour') WHERE id = ${id}`);
    stripe.status[`pi_${orderId}`] = 'succeeded';
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await sweepQuotePayments(db(), 'sk_test_quotes');
    expect(rows(`SELECT status FROM orders WHERE id = ${orderId}`)).toEqual([{ status: 'pending' }]);
    const q = (await quotes.getQuote(db(), id))!;
    expect(q).toMatchObject({ status: 'paid', orderId });
    expect(quotes.paidLate(q)).toBe(true);
    expect(stripe.cancelled).toEqual([]);
  });

  it('a found payment’s sales tax is recorded with Stripe too, with the Worker’s key', async () => {
    exec(`UPDATE shop_settings SET tax_enabled = 1`);
    stripe.tax = 744;
    const { id, link } = await make({ fulfillment: 'ship' });
    const orderId = (await json(await pay(link, { shipping: SHIP }))).data!.orderId as number;
    exec(`UPDATE quotes SET status = 'cancelled', cancelled_at = datetime('now', '-1 hour') WHERE id = ${id}`);
    stripe.status[`pi_${orderId}`] = 'succeeded';
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await sweepQuotePayments(db(), 'sk_live_worker');
    expect(stripe.taxTx).toEqual([{ calc: 'taxcalc_1', orderId, key: 'sk_live_worker' }]);
    expect(rows(`SELECT status, tax_transaction_id FROM orders WHERE id = ${orderId}`)).toEqual([{ status: 'pending', tax_transaction_id: 'taxtx_1' }]);
  });

  it('the success page never names the person for an order made from a quote', async () => {
    const { default: SuccessPage } = await import('@/app/checkout/success/[id]/page');
    const { CartProvider } = await import('@/lib/cart');
    const { link } = await make();
    const { orderId, viewToken } = (await json(await pay(link))).data! as { orderId: number; viewToken: string };
    expect(await markOrderPaid(db(), orderId)).toBe(true);
    session = null;
    const render = async (id: number, view: string) =>
      renderToStaticMarkup(createElement(CartProvider, null, (await SuccessPage({ params: Promise.resolve({ id: String(id) }), searchParams: Promise.resolve({ view }) })) as ReactElement));
    const html = await render(orderId, viewToken);
    expect(html).toMatch(/Thank you\./);
    expect(html).not.toMatch(/Robin|robin@example\.com/i);
    // A shop order still thanks its buyer by name.
    exec(`INSERT INTO customers (name, email) VALUES ('Sam Lee', 'sam@example.com')`);
    exec(`INSERT INTO orders (customer_id, status, total_amount, view_token, fulfillment) VALUES ((SELECT id FROM customers WHERE email = 'sam@example.com'), 'pending', 20, '${'a'.repeat(64)}', 'pickup')`);
    const shop = Number(rows<{ id: number }>('SELECT max(id) AS id FROM orders')[0].id);
    expect(await render(shop, 'a'.repeat(64))).toMatch(/Thank you, Sam\./);
    // Fails closed: a database error while asking shows no name or email; only a database without 0106 counts as no quote.
    const failing = (message: string) => (base: D1Database) =>
      new Proxy(base, {
        get(t, k) {
          if (k !== 'prepare') return Reflect.get(t, k);
          return (q: string) => {
            if (q === 'SELECT quote_id FROM orders WHERE id = ?') throw new Error(message);
            return t.prepare(q);
          };
        },
      });
    dbHook.wrap = failing('D1_ERROR: overloaded');
    const down = await render(shop, 'a'.repeat(64));
    expect(down).toMatch(/Thank you\./);
    expect(down).not.toMatch(/Sam|sam@example\.com/);
    dbHook.wrap = failing('D1_ERROR: no such column: quote_id: SQLITE_ERROR');
    expect(await render(shop, 'a'.repeat(64))).toMatch(/Thank you, Sam\./);
  });

  it('paid twice (a race no check can close): both orders stay paid, and the admin is told to refund one', async () => {
    const { id, link } = await make();
    const first = (await json(await pay(link))).data!.orderId as number;
    expect(await markOrderPaid(db(), first)).toBe(true);
    exec(`INSERT INTO orders (customer_id, status, total_amount, quote_id) VALUES (1, 'pending_payment', 85, ${id})`);
    const second = Number(rows<{ id: number }>('SELECT max(id) AS id FROM orders')[0].id);
    expect(await markOrderPaid(db(), second)).toBe(true);
    const q = (await quotes.getQuote(db(), id))!;
    expect(q).toMatchObject({ status: 'paid', orderId: first, alsoPaidOrderId: second });
    // Paying the first again changes nothing.
    expect(await markOrderPaid(db(), first)).toBe(false);
    const view = { id, description: q.description, amountCents: 8500, fulfillment: 'pickup' as const, state: 'paid' as const, expires: 'Jan 1', sends: 0, path: null, orderId: first, paidLate: false, alsoPaidOrderId: second };
    const html = renderToStaticMarkup(createElement(QuotePanel, { email: 'robin@example.com', quotes: [view], maxSends: 3 }));
    expect(html).toMatch(/Paid twice: refund one/);
    expect(html).toContain(`/admin/orders/${second}`);
    const once = renderToStaticMarkup(createElement(QuotePanel, { email: 'robin@example.com', quotes: [{ ...view, alsoPaidOrderId: null }], maxSends: 3 }));
    expect(once).not.toMatch(/Paid twice/);
  });

  it('Pay again on the same page reuses its waiting payment; once the quote expires, that page can’t pay', async () => {
    const { id, link } = await make();
    const s1 = (await json(await pay(link))).data!;
    const reuse = { orderId: s1.orderId, viewToken: s1.viewToken };
    const s2 = (await json(await pay(link, { reuse }))).data!;
    expect(s2).toMatchObject({ orderId: s1.orderId, clientSecret: s1.clientSecret });
    expect(stripe.intents).toHaveLength(1);
    // Another page's token, or a payment no longer waiting, is never reused.
    expect((await json(await pay(link, { reuse: { ...reuse, viewToken: 'x'.repeat(64) } }))).data!.orderId).not.toBe(s1.orderId);
    expect(stripe.cancelled).toEqual(['pi_1']);
    const s3 = (await json(await pay(link))).data!;
    exec(`UPDATE quotes SET expires_at = datetime('now', '-1 minute') WHERE id = ${id}`);
    expect((await pay(link, { reuse: { orderId: s3.orderId, viewToken: s3.viewToken } })).status).toBe(410);
    expect(pending()).toEqual([]);
  });

  it('reuse only while the payment is still waiting, for the same address and total', async () => {
    const { link } = await make({ fulfillment: 'ship' });
    const s1 = (await json(await pay(link, { shipping: SHIP }))).data!;
    const reuse = { orderId: s1.orderId, viewToken: s1.viewToken };
    // A different address: a new order (its tax and stored address differ).
    const moved = { ...SHIP, address: { ...SHIP.address, line1: '9 Elm St' } };
    const s2 = (await json(await pay(link, { shipping: moved, reuse }))).data!;
    expect(s2.orderId).not.toBe(s1.orderId);
    // Stripe shows the payment no longer waiting: never handed out again.
    stripe.status[`pi_${s2.orderId}`] = 'canceled';
    const s3 = (await json(await pay(link, { shipping: moved, reuse: { orderId: s2.orderId, viewToken: s2.viewToken } }))).data!;
    expect(s3.orderId).not.toBe(s2.orderId);
    expect(stripe.intents).toHaveLength(3);
  });

  it('Stripe’s lookup tells a payment it has no record of (404) apart from not being able to ask', async () => {
    const real = await vi.importActual<typeof import('@/lib/stripe')>('@/lib/stripe');
    let answer: { status: number; body: object } | null = null;
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      if (!answer) throw new Error('offline');
      return new Response(JSON.stringify(answer.body), { status: answer.status });
    });
    try {
      answer = { status: 404, body: { error: { code: 'resource_missing' } } };
      expect(await real.lookupPaymentIntent('pi_a', 'sk_test_x')).toBe('missing');
      for (const status of [401, 429, 500]) {
        answer = { status, body: { error: {} } };
        expect(await real.lookupPaymentIntent('pi_a', 'sk_test_x'), String(status)).toBeNull();
      }
      answer = null;
      expect(await real.lookupPaymentIntent('pi_a', 'sk_test_x')).toBeNull();
      answer = { status: 200, body: { id: 'pi_a', status: 'requires_payment_method' } };
      expect(await real.lookupPaymentIntent('pi_a', 'sk_test_x')).toMatchObject({ id: 'pi_a', status: 'requires_payment_method' });
      expect(await real.lookupPaymentIntent('pi_a', null)).toBeNull();
    } finally {
      fetchMock.mockRestore();
    }
  });

  it('the key’s Stripe account and mode: read once per key, null when it can’t be told; a 404 is trusted only under the same', async () => {
    const real = await vi.importActual<typeof import('@/lib/stripe')>('@/lib/stripe');
    let answer: { status: number; body: object } | null = { status: 200, body: { id: 'acct_1AbC' } };
    const urls: string[] = [];
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      urls.push(String(url));
      if (!answer) throw new Error('offline');
      return new Response(JSON.stringify(answer.body), { status: answer.status });
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(await real.stripeAccount('sk_test_one')).toBe('acct_1AbC:test');
      expect(await real.stripeAccount('sk_test_one')).toBe('acct_1AbC:test');
      expect(urls).toEqual(['https://api.stripe.com/v1/account']); // cached per key
      expect(await real.stripeAccount('rk_live_two')).toBe('acct_1AbC:live');
      for (const a of [{ status: 403, body: { error: {} } }, { status: 200, body: { id: 'nope' } }, null]) {
        answer = a;
        expect(await real.stripeAccount(`sk_test_${Math.random()}`), JSON.stringify(a)).toBeNull();
      }
      expect(await real.stripeAccount(null)).toBeNull();
      // A key that couldn't say isn't asked again for a minute; then it is.
      answer = { status: 403, body: { error: {} } };
      const t0 = 1_000_000;
      urls.length = 0;
      expect(await real.stripeAccount('sk_test_flaky', t0)).toBeNull();
      answer = { status: 200, body: { id: 'acct_9' } };
      expect(await real.stripeAccount('sk_test_flaky', t0 + real.ACCOUNT_RETRY_MS - 1)).toBeNull();
      expect(urls).toHaveLength(1);
      expect(await real.stripeAccount('sk_test_flaky', t0 + real.ACCOUNT_RETRY_MS + 1)).toBe('acct_9:test');
      expect(urls).toHaveLength(2);
      // The rule itself: nothing recorded, another account, the other mode, or none known → not trusted.
      expect(await real.missingMeansGone('acct_1:test', async () => 'acct_1:test')).toBe(true);
      for (const [rec, now] of [[null, 'acct_1:test'], ['acct_1:test', 'acct_2:test'], ['acct_1:test', 'acct_1:live'], ['acct_1:test', null]] as const)
        expect(await real.missingMeansGone(rec, async () => now), `${rec} vs ${now}`).toBe(false);
    } finally {
      fetchMock.mockRestore();
    }
  });

  it('Stripe’s cancel counts only when Stripe confirms it (or shows it cancelled already)', async () => {
    const real = await vi.importActual<typeof import('@/lib/stripe')>('@/lib/stripe');
    const answers: Record<string, { ok: boolean; body: object }> = {};
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const a = answers[String(url).endsWith('/cancel') ? 'cancel' : 'get'];
      return new Response(JSON.stringify(a.body), { status: a.ok ? 200 : 400 });
    });
    try {
      answers.cancel = { ok: true, body: { status: 'canceled' } };
      expect(await real.cancelPaymentIntent('pi_a', 'sk_test_x')).toBe(true);
      answers.cancel = { ok: false, body: { error: {} } };
      answers.get = { ok: true, body: { id: 'pi_a', status: 'canceled' } };
      expect(await real.cancelPaymentIntent('pi_a', 'sk_test_x')).toBe(true);
      answers.get = { ok: true, body: { id: 'pi_a', status: 'succeeded' } };
      expect(await real.cancelPaymentIntent('pi_a', 'sk_test_x')).toBe(false);
      answers.get = { ok: false, body: {} };
      expect(await real.cancelPaymentIntent('pi_a', 'sk_test_x')).toBe(false);
      fetchMock.mockRejectedValue(new Error('offline'));
      expect(await real.cancelPaymentIntent('pi_a', 'sk_test_x')).toBe(false);
    } finally {
      fetchMock.mockRestore();
    }
  });

  it('a cancelled quote order whose payment did go through is found by the success page, not shown as unpaid', async () => {
    const { id, link } = await make();
    const orderId = (await json(await pay(link))).data!.orderId as number;
    exec(`UPDATE orders SET status = 'cancelled' WHERE id = ${orderId}`);
    stripe.status.pi_1 = 'succeeded';
    expect(await syncOrderPayment(db(), orderId)).toBe('pending');
    expect((await quotes.getQuote(db(), id))!.status).toBe('paid');
    // A shop order cancelled stays as it is (no Stripe question asked).
    exec(`INSERT INTO orders (customer_id, status, total_amount) VALUES (1, 'cancelled', 10)`);
    const shop = Number(rows<{ id: number }>('SELECT max(id) AS id FROM orders')[0].id);
    exec(`UPDATE orders SET stripe_payment_intent_id = 'pi_${shop}' WHERE id = ${shop}`);
    stripe.status[`pi_${shop}`] = 'succeeded';
    expect(await syncOrderPayment(db(), shop)).toBe('cancelled');
  });

  it('whoever holds only the link never sees the name or email: not on the order page, not in the payment', async () => {
    const { link } = await make();
    const { orderId, viewToken } = (await json(await pay(link))).data! as { orderId: number; viewToken: string };
    expect(rows(`SELECT shipping_address FROM orders WHERE id = ${orderId}`)).toEqual([{ shipping_address: 'Local pickup' }]);
    session = null;
    const html = renderToStaticMarkup((await OrderPage({ params: Promise.resolve({ id: String(orderId) }), searchParams: Promise.resolve({ view: viewToken }) })) as ReactElement);
    expect(html).toContain('Local pickup');
    expect(html).not.toMatch(/Robin|robin@example\.com/i);
    expect(JSON.stringify(stripe.intents)).not.toMatch(/Robin|robin@example|vase/i);
  });

  it('pay has its own rate bucket: a link holder can’t use up checkout’s', async () => {
    const { RATE_POLICIES } = await import('@/lib/rate-policies');
    const { limitByIp } = await import('@/lib/rate-limit');
    const { link } = await make();
    const ip = '203.0.113.91';
    const asIp = () => payRoute.POST(req(`/api/quote/${link}/pay`, 'POST', {}, { 'cf-connecting-ip': ip }), { params: Promise.resolve({ link }) });
    for (let i = 0; i < RATE_POLICIES.quotePay.limit; i++) await limitByIp(new Request('http://localhost/x', { headers: { 'cf-connecting-ip': ip } }), 'quotePay');
    expect((await asIp()).status).toBe(429);
    expect(await limitByIp(new Request('http://localhost/api/checkout/session', { method: 'POST', headers: { 'cf-connecting-ip': ip } }), 'checkout')).toBeNull();
  });
});

describe('a site without 0106 yet (deploy order)', () => {
  it('every shop order is still marked paid', async () => {
    sqlite = openMemoryDb();
    const dir = path.join(process.cwd(), 'migrations');
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql') && n < '0106').sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
    exec(`INSERT INTO customers (name, email) VALUES ('Sam', 'sam@example.com')`);
    exec(`INSERT INTO orders (customer_id, status, total_amount) VALUES (1, 'pending_payment', 20)`);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await markOrderPaid(db(), 1)).toBe(true);
    expect(rows('SELECT status FROM orders')).toEqual([{ status: 'pending' }]);
  });
});

describe('cancelling and expiry stop payment', () => {
  it('cancelling stops the pending payment; the link then refuses', async () => {
    const { id, link } = await make();
    await pay(link);
    expect((await cancelRoute.DELETE(req(`/api/admin/quotes/${id}`, 'DELETE', {}), { params: Promise.resolve({ id: String(id) }) })).status).toBe(200);
    expect(stripe.cancelled).toEqual(['pi_1']);
    expect(rows('SELECT status FROM orders')).toEqual([{ status: 'cancelled' }]);
    expect((await pay(link)).status).toBe(410);
    expect((await cancelRoute.DELETE(req(`/api/admin/quotes/${id}`, 'DELETE', {}), { params: Promise.resolve({ id: String(id) }) })).status).toBe(409);
  });

  it('a payment that lands after the cancel (a race) is never lost: the order is paid and the quote flagged', async () => {
    const { id, link } = await make();
    const orderId = (await json(await pay(link))).data!.orderId as number;
    await quotes.cancelQuote(db(), id);
    expect(await markOrderPaid(db(), orderId)).toBe(true);
    expect(rows('SELECT status FROM orders')).toEqual([{ status: 'pending' }]);
    const q = (await quotes.getQuote(db(), id))!;
    expect(q.status).toBe('paid');
    expect(quotes.paidLate(q)).toBe(true);
    // A shop order cancelled before payment stays cancelled, as before.
    exec(`INSERT INTO orders (customer_id, status, total_amount) VALUES (1, 'cancelled', 10)`);
    expect(await markOrderPaid(db(), Number(rows<{ id: number }>('SELECT max(id) AS id FROM orders')[0].id))).toBe(false);
  });

  it('an expired quote refuses payment and stops any payment started before', async () => {
    const { id, link } = await make();
    await pay(link);
    exec(`UPDATE quotes SET expires_at = datetime('now', '-1 minute') WHERE id = ${id}`);
    expect((await pay(link)).status).toBe(410);
    expect(stripe.cancelled).toEqual(['pi_1']);
    expect(rows('SELECT status FROM orders')).toEqual([{ status: 'cancelled' }]);
  });
});

describe('emailing it', () => {
  const send = (id: number) => sendRoute.POST(req(`/api/admin/quotes/${id}/send`, 'POST', {}), { params: Promise.resolve({ id: String(id) }) });

  it('a send that fails gives its turn back; a site without a shop sends and cancels nothing', async () => {
    const { id } = await make();
    mailFails.on = true;
    expect((await send(id)).status).toBe(502);
    expect(rows(`SELECT sends FROM quotes WHERE id = ${id}`)).toEqual([{ sends: 0 }]);
    mailFails.on = false;
    expect((await send(id)).status).toBe(200);
    expect(rows(`SELECT sends FROM quotes WHERE id = ${id}`)).toEqual([{ sends: 1 }]);
    setSiteKey('testclub');
    expect((await send(id)).status).toBe(404);
    expect((await cancelRoute.DELETE(req(`/api/admin/quotes/${id}`, 'DELETE', {}), { params: Promise.resolve({ id: String(id) }) })).status).toBe(404);
    setSiteKey('testcandles');
    expect(rows(`SELECT status, sends FROM quotes WHERE id = ${id}`)).toEqual([{ status: 'open', sends: 1 }]);
  });

  it('goes to the quote’s own address only, at most 3 times, never once it is cancelled; plain text, escaped', async () => {
    const { id, link } = await make({ description: 'Fix & glaze 5 < 6\n\nSecond line' });
    for (let i = 0; i < quotes.MAX_SENDS; i++) expect((await send(id)).status).toBe(200);
    expect((await send(id)).status).toBe(409);
    expect(mails.map((m) => [m.to, m.kind])).toEqual(Array(3).fill(['robin@example.com', 'quote']));
    const m = mails[0];
    expect(m.subject).toBe('Your quote from Test Candle Co');
    expect(m.subject).not.toMatch(/[\r\n]/);
    expect(m.html).toContain('Fix &amp; glaze 5 &lt; 6');
    expect(m.text).toContain(`/quote/${link}`);
    const { id: other } = await make();
    await quotes.cancelQuote(db(), other);
    expect((await send(other)).status).toBe(409);
  });
});

describe('orders with no lines elsewhere', () => {
  async function paidQuoteOrder(email: string) {
    exec(`INSERT INTO contact_messages (name, email, message) VALUES ('X', '${email}', 'hi') `);
    const { link } = await make({ email });
    const orderId = (await json(await pay(link))).data!.orderId as number;
    await markOrderPaid(db(), orderId);
    return orderId;
  }

  it('a paid quote counts as an order for the first-time and repeat buyer groups', async () => {
    await paidQuoteOrder('kai@example.com');
    expect([...(await groups.fragmentEmails(db(), groups.groupFragment('first')))]).toEqual(['kai@example.com']);
    await paidQuoteOrder('kai@example.com');
    expect([...(await groups.fragmentEmails(db(), groups.groupFragment('repeat')))]).toEqual(['kai@example.com']);
  });

  it('the review request skips an order made from a quote: there is no piece to review', async () => {
    const orderId = await paidQuoteOrder('kai@example.com');
    exec(`UPDATE orders SET status = 'delivered', delivered_at = datetime('now', '-8 days') WHERE id = ${orderId}`);
    exec(`INSERT INTO service_emails (kind, enabled, enabled_at, days) VALUES ('review_request', 1, '2000-01-01 00:00:00', 7)`);
    const sent: unknown[] = [];
    const r = await sendReviewRequests(db(), { EMAIL: { send: async (m: unknown) => void sent.push(m) }, NEXT_PUBLIC_SITE_URL: 'https://testcandles.example', AUTH_SECRET: SECRET });
    expect(r.sent).toBe(0);
    expect(sent).toEqual([]);
  });
});

describe('keeping and deleting quotes', () => {
  it('the daily cleanup deletes a quote never paid 90 days after it expires or is cancelled; a paid one stays', async () => {
    exec(`INSERT INTO quotes (email, description, amount_cents, expires_at, status, cancelled_at) VALUES
      ('a@example.com', 'old', 500, datetime('now', '-91 days'), 'open', NULL),
      ('b@example.com', 'cancelled', 500, datetime('now', '+1 day'), 'cancelled', datetime('now', '-91 days')),
      ('c@example.com', 'recent', 500, datetime('now', '-80 days'), 'open', NULL),
      ('d@example.com', 'paid', 500, datetime('now', '-200 days'), 'paid', NULL)`);
    expect((await purgeExpiredData(db())).quotes).toBe(2);
    expect(rows('SELECT description FROM quotes ORDER BY id')).toEqual([{ description: 'recent' }, { description: 'paid' }]);
  });

  it('deleting someone’s data deletes their unpaid quotes and keeps a paid one with its order, without the name and email', async () => {
    exec(`INSERT INTO quotes (email, name, description, amount_cents, expires_at, status) VALUES
      ('robin@example.com', 'Robin', 'open one', 500, datetime('now', '+1 day'), 'open'),
      ('robin@example.com', 'Robin', 'paid one', 500, datetime('now', '+1 day'), 'paid'),
      ('kai@example.com', 'Kai', 'other', 500, datetime('now', '+1 day'), 'open')`);
    await deleteDataByEmail(db(), 'Robin@Example.com');
    expect(rows('SELECT email, name, description FROM quotes ORDER BY id')).toEqual([
      { email: 'deleted@deleted.invalid', name: 'Deleted customer', description: 'paid one' },
      { email: 'kai@example.com', name: 'Kai', description: 'other' },
    ]);
  });
});

describe('the privacy policy and the showcase', () => {
  async function policyText() {
    const { loadPrivacyData, PrivacyBody } = await import('@/components/policies/PrivacyBody');
    const { getSitePolicy } = await import('@/lib/privacy-policy');
    return renderToStaticMarkup(PrivacyBody(await loadPrivacyData(db(), await getSitePolicy(db()), null))).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
  }
  it('describes quotes only on a site that takes payments', async () => {
    expect(await policyText()).toContain('Quotes: if we send you a quote, we keep your name, email, what it is for and the price.');
    setSiteKey('testclub'); // no shop
    expect(await policyText()).not.toMatch(/Quotes:/);
  });
  it('serves none of the new pages or routes', () => {
    for (const p of ['/quote/1.' + 'a'.repeat(32), '/api/quote/1.' + 'a'.repeat(32) + '/pay', '/api/admin/quotes', '/api/admin/quotes/1', '/api/admin/quotes/1/send']) expect(showcaseAllows(p)).toBe(false);
  });
});
