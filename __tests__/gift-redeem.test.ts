// Customer tools 6, PR B: spending gift cards at checkout (held with the order, charged when paid, given back when it
// isn't), refunds split the way an order was paid, Admin → Gift cards, and the daily sweep of holds on unpaid orders.
// Made-up sites only (helpers/test-sites.ts).
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let sqlite: DatabaseSync;
let session: unknown = null;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('not found'); }, useRouter: () => ({ push: () => {}, refresh: () => {} }) }));
type Mail = { to: string; subject: string; text: string; html: string; kind: string };
const mails = vi.hoisted(() => [] as Mail[]);
vi.mock('@/lib/email/transport', async (orig) => ({
  ...(await orig<typeof import('@/lib/email/transport')>()),
  sendEmail: async (m: Mail) => (mails.push(m), { success: true, error: null }),
}));
const stripe = vi.hoisted(() => ({
  intents: [] as { orderId: number; amountCents: number }[],
  status: {} as Record<string, string>,
  refunds: [] as { paymentIntentId: string; amountCents: number; idempotencyKey: string }[],
  cancelled: [] as string[],
  taxTx: [] as string[],
  failCreate: false,
  failRefund: false,
}));
vi.mock('@/lib/stripe', async (orig) => ({
  ...(await orig<typeof import('@/lib/stripe')>()),
  hasStripeKeys: () => true,
  stripeAccount: async () => 'acct_redeem:test',
  createOrderPaymentIntent: async (p: { orderId: number; amountCents: number }) => {
    if (stripe.failCreate) throw new Error('stripe down');
    stripe.intents.push(p);
    stripe.status[`pi_${p.orderId}`] = 'requires_payment_method';
    return { id: `pi_${p.orderId}`, client_secret: `cs_${p.orderId}`, amount: p.amountCents, currency: 'usd', status: 'requires_payment_method', metadata: { orderId: String(p.orderId) } };
  },
  retrievePaymentIntent: async (id: string) => (stripe.status[id] ? { id, status: stripe.status[id], metadata: { orderId: id.slice(3) } } : null),
  lookupPaymentIntent: async (id: string) => (stripe.status[id] ? { id, status: stripe.status[id], metadata: { orderId: id.slice(3) } } : 'missing'),
  cancelPaymentIntent: async (id: string) => {
    // Stripe refuses to cancel a payment that went through; one authorized but not captured it would cancel.
    if (['succeeded', 'processing'].includes(stripe.status[id])) return false;
    stripe.cancelled.push(id);
    stripe.status[id] = 'canceled';
    return true;
  },
  createRefund: async (p: { paymentIntentId: string; amountCents: number; idempotencyKey: string }) => {
    if (stripe.failRefund) throw new Error('charge already disputed');
    if (!stripe.refunds.some((r) => r.idempotencyKey === p.idempotencyKey)) stripe.refunds.push(p);
    return { id: `re_${p.idempotencyKey}`, status: 'succeeded', amount: p.amountCents };
  },
}));
vi.mock('@/lib/tax', async (orig) => ({
  ...(await orig<typeof import('@/lib/tax')>()),
  calculateTax: async () => ({ taxCents: 0, calculationId: 'taxcalc_1' }),
  recordTaxTransaction: async (calc: string) => (stripe.taxTx.push(calc), 'taxtx_1'),
}));

const gc = await import('@/lib/gift-cards');
const gr = await import('@/lib/gift-redeem');
const { setSiteKey } = await import('@/lib/site');
const { saveMenu, savePiece, getPieceById } = await import('@/lib/catalog');
const { markOrderPaid, cancelPendingOrder } = await import('@/lib/payments');
const { refundOrder, refundedInAll, updateOrderFulfilment, listOrders } = await import('@/lib/admin-orders');
const { sweepGiftHolds, settleHolds } = await import('@/lib/gift-hold-sweep');
const admin = await import('@/lib/gift-admin');
const sessionRoute = await import('@/app/api/checkout/session/route');
const previewRoute = await import('@/app/api/checkout/gift-card/route');
const adminRoute = await import('@/app/api/admin/gift-cards/[id]/route');
const { showcaseAllows } = await import('@/lib/showcase');

const SECRET = 'test-auth-secret-'.padEnd(48, 'x');
const BASE = 'https://testcandles.example';
const db = () => d1(sqlite);
const exec = (sql: string) => sqlite.exec(sql);
const rows = <T = Record<string, unknown>>(sql: string) => sqlite.prepare(sql).all() as T[];
let lantern = 0; // limited, $95, 2 left
let ornament = 0; // made to order, $28

beforeEach(async () => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  setSiteKey('testcandles');
  process.env.AUTH_SECRET = SECRET;
  process.env.NEXT_PUBLIC_SITE_URL = BASE;
  process.env.STRIPE_SECRET_KEY = 'sk_test_redeem';
  session = null;
  mails.length = 0;
  stripe.intents.length = 0;
  stripe.status = {};
  stripe.refunds.length = 0;
  stripe.cancelled.length = 0;
  stripe.taxTx.length = 0;
  stripe.failCreate = false;
  stripe.failRefund = false;
  exec('UPDATE shop_settings SET live = 1');
  const menu = await saveMenu(db(), { title: 'Winter', slug: '', served: '', status: 'current', accent: '#6F9180', note: '', cover: null, courses: [] });
  const common = { menuId: menu, course: '', short: '', story: '', material: '', care: '', images: [], finishes: [], sizes: [], personalization: null, visible: true };
  lantern = await savePiece(db(), { ...common, name: 'Lantern', price: 95, stock: { kind: 'limited', total: 12, remaining: 2 } });
  ornament = await savePiece(db(), { ...common, name: 'Ornament', price: 28, stock: { kind: 'made-to-order', leadDays: 7 } });
});
afterEach(() => {
  setSiteKey(undefined);
  for (const k of ['AUTH_SECRET', 'NEXT_PUBLIC_SITE_URL', 'STRIPE_SECRET_KEY']) delete process.env[k];
  vi.restoreAllMocks();
});

/** A card straight in the ledger (as PR A issues them): its code and id. */
async function card(cents: number, kind: 'purchased' | 'promo' = 'purchased') {
  const code = gc.newCode();
  const id = Number(
    (sqlite.prepare(`INSERT INTO gift_cards (code_hash, last4, kind, recipient_email) VALUES (?, ?, ?, 'sam@example.com') RETURNING id`).all(await gc.codeHash(code), code.slice(-4), kind)[0] as { id: number }).id
  );
  exec(`INSERT INTO gift_card_moves (card_id, kind, cents${kind === 'promo' ? ', reason' : ''}) VALUES (${id}, 'issue', ${cents}${kind === 'promo' ? ", 'promo'" : ''})`);
  return { id, code: gc.formatCode(code) };
}
const balance = (id: number) => gc.cardBalance(db(), id);
const checkout = (body: object, ip = `198.51.100.${Math.floor(Math.random() * 200)}`) =>
  sessionRoute.POST(new Request('http://localhost/api/checkout/session', { method: 'POST', headers: { 'Content-Type': 'application/json', origin: 'http://localhost', 'cf-connecting-ip': ip }, body: JSON.stringify(body) }));
const pickup = (items: object[], giftCode?: string, email = 'avery@example.com') => ({ items, fulfillment: 'pickup', customer: { name: 'Avery', email }, ...(giftCode ? { giftCode } : {}) });
const json = async (r: Response) => (await r.json()) as { success: boolean; data?: Record<string, unknown>; error?: string };

describe('how much a card pays', () => {
  it('all of its balance up to the total; the bank card pays nothing or at least 50 cents', () => {
    expect(gr.giftPart(5000, 2000)).toBe(2000);
    expect(gr.giftPart(5000, 9000)).toBe(5000);
    expect(gr.giftPart(5000, 4980)).toBe(4950);
    expect(gr.giftPart(5000, 4951)).toBe(4950);
    expect(gr.giftPart(5000, 4950)).toBe(4950);
    expect(gr.giftPart(5000, 0)).toBe(0);
    expect(gr.giftPart(40, 100)).toBe(40);
  });
});

describe('splitting a refund', () => {
  it('for every split up to 40 cents each: the parts add up, neither goes over what it has left, neither is negative', () => {
    // Every case checked, the failures collected and asserted once (one expect per case made this slow enough to time out
    // under load; the cases themselves are fixed).
    const bad: string[] = [];
    for (let card = 0; card <= 40; card++)
      for (let stripe = 0; stripe <= 40; stripe++)
        for (let amount = 1; amount <= card + stripe; amount++) {
          const r = gr.splitRefund(amount, { card, stripe });
          if (r.card + r.stripe !== amount || r.card < 0 || r.card > card || r.stripe < 0 || r.stripe > stripe) bad.push(`${amount} of ${card}+${stripe}: ${JSON.stringify(r)}`);
        }
    expect(bad).toEqual([]);
    expect(gr.splitRefund(2000, { card: 1400, stripe: 4200 })).toEqual({ card: 500, stripe: 1500 });
  });
});

describe('at checkout', () => {
  it('a card paying it all: paid at once, no Stripe, the sales tax recorded and the confirmation sent, the hold a sale', async () => {
    exec(`UPDATE shop_settings SET tax_enabled = 1, tax_pickup_line1 = '1 Main St', tax_pickup_city = 'Chico', tax_pickup_postal = '95926'`);
    const c = await card(10000);
    const r = await json(await checkout({ ...pickup([{ productId: ornament, qty: 2 }], c.code.toLowerCase()), shownCents: 5600 }));
    expect(r.data).toMatchObject({ amountCents: 5600, giftCents: 5600, paidByGiftCard: true });
    expect(stripe.intents).toEqual([]);
    expect(rows('SELECT status, total_amount, stripe_payment_intent_id AS pi FROM orders')).toEqual([{ status: 'pending', total_amount: 56, pi: null }]);
    expect(rows('SELECT kind, cents FROM gift_card_moves WHERE order_id IS NOT NULL ORDER BY id')).toEqual([{ kind: 'hold', cents: -5600 }, { kind: 'charge', cents: 0 }]);
    expect(await balance(c.id)).toBe(4400);
    expect(stripe.taxTx).toEqual(['taxcalc_1']);
    const conf = mails.find((m) => m.kind === 'order_confirmation')!;
    expect(conf.text).toContain(`Gift card (••${c.code.slice(-4)}): -$56.00`);
    expect(conf.text).toContain('Paid by bank card: $0.00');
    // The code itself is never kept with the order.
    expect(JSON.stringify(rows('SELECT * FROM orders'))).not.toContain(c.code.replace(/-/g, ''));
  });

  it('a card paying it all is never charged more than the page showed: a different total comes back unpaid, the next press pays', async () => {
    const c = await card(10000);
    // The page showed $50 paid by the card; the server's total is $56.
    const first = await json(await checkout({ ...pickup([{ productId: ornament, qty: 2 }], c.code), shownCents: 5000 }));
    expect(first.data).toMatchObject({ amountCents: 5600, giftCents: 5600 });
    expect(first.data!.paidByGiftCard).toBeUndefined();
    expect(rows(`SELECT status FROM orders WHERE id = ${first.data!.orderId}`)).toEqual([{ status: 'pending_payment' }]);
    expect(rows(`SELECT kind FROM gift_card_moves WHERE order_id = ${first.data!.orderId}`)).toEqual([{ kind: 'hold' }]);
    // Pay again, now showing $56: a new order replaces the first (its hold given back), paid by the card.
    const second = await json(await checkout({ ...pickup([{ productId: ornament, qty: 2 }], c.code), shownCents: 5600, replaces: { orderId: first.data!.orderId, viewToken: first.data!.viewToken } }));
    expect(second.data).toMatchObject({ paidByGiftCard: true, amountCents: 5600 });
    expect(rows(`SELECT status FROM orders WHERE id = ${first.data!.orderId}`)).toEqual([{ status: 'cancelled' }]);
    expect(await balance(c.id)).toBe(4400);
    // The probe: a real bought $20 card and a real $50 top-up landing on it. The page checked the card at $20 and shows it
    // paying $20, $36 by bank card: it sends exactly what the page sends then (no shownCents). The card now covers all $56,
    // so nothing is paid: the order comes back unpaid with the card's balance as read.
    exec(`INSERT INTO gift_card_purchases (id, status, amount_cents, buyer_email, payment_intent_id) VALUES (61, 'paid', 2000, 'b@example.com', 'pi_g61')`);
    const d = await card(2000);
    exec(`UPDATE gift_cards SET purchase_id = 61 WHERE id = ${d.id}; UPDATE gift_card_purchases SET card_id = ${d.id} WHERE id = 61;
          UPDATE gift_card_moves SET purchase_id = 61, created_at = datetime('now', '-2 hours') WHERE card_id = ${d.id}`);
    exec(`INSERT INTO gift_card_purchases (id, kind, status, amount_cents, buyer_email, payment_intent_id, card_id) VALUES (62, 'load', 'paid', 5000, 't@example.com', 'pi_g62', ${d.id})`);
    exec(`INSERT INTO gift_card_moves (card_id, kind, cents, purchase_id, created_at) VALUES (${d.id}, 'load', 5000, 62, datetime('now', '-61 minutes'))`);
    const partial = await json(await checkout(pickup([{ productId: ornament, qty: 2 }], d.code, 'p@example.com')));
    expect(partial.data).toMatchObject({ amountCents: 5600, giftCents: 5600, giftBalanceCents: 7000 });
    expect(partial.data!.paidByGiftCard).toBeUndefined();
    expect(partial.data!.clientSecret).toBeUndefined(); // no payment made for a split the page didn't show
    expect(rows(`SELECT status FROM orders WHERE id = ${partial.data!.orderId}`)).toEqual([{ status: 'pending_payment' }]);
    expect(await balance(d.id)).toBe(1400); // held, not taken
    // The page updates (the card pays it all now) and the next press sends that total, replacing the first order: paid.
    const all = await json(await checkout({ ...pickup([{ productId: ornament, qty: 2 }], d.code, 'p@example.com'), shownCents: 5600, replaces: { orderId: partial.data!.orderId, viewToken: partial.data!.viewToken } }));
    expect(all.data).toMatchObject({ paidByGiftCard: true, amountCents: 5600 });
    expect(rows(`SELECT status FROM orders WHERE id = ${partial.data!.orderId}`)).toEqual([{ status: 'cancelled' }]);
    expect(rows(`SELECT kind FROM gift_card_moves WHERE order_id = ${partial.data!.orderId} ORDER BY id`)).toEqual([{ kind: 'hold' }, { kind: 'release' }]);
    expect(await balance(d.id)).toBe(1400); // $70 less the $56 paid, once
    // The page sends the total only when it shows the card paying all of it (and not while the tax line has no figure),
    // keeps it out of the order's reuse key, and never reuses an order that came back without a payment to confirm.
    const src = readFileSync(path.join(process.cwd(), 'app/checkout/CheckoutClient.tsx'), 'utf8');
    expect(src).toContain("...(gift && chargeCents === 0 && !(taxOn && tax.status === 'error') ? { shownCents: totalCents } : {})");
    expect(src).toContain('prior?.key === key && (prior.session.clientSecret || prior.session.devMode)');
  });

  it('a card paying part: Stripe takes the rest, the card is held until it’s paid, then charged', async () => {
    const c = await card(2000);
    const r = await json(await checkout(pickup([{ productId: ornament, qty: 2 }], c.code)));
    expect(r.data).toMatchObject({ amountCents: 5600, giftCents: 2000, clientSecret: expect.stringMatching(/^cs_/) });
    expect(stripe.intents).toEqual([expect.objectContaining({ amountCents: 3600 })]);
    expect(await balance(c.id)).toBe(0);
    const orderId = r.data!.orderId as number;
    expect(await markOrderPaid(db(), orderId)).toBe(true);
    expect(rows(`SELECT kind FROM gift_card_moves WHERE order_id = ${orderId} ORDER BY id`)).toEqual([{ kind: 'hold' }, { kind: 'charge' }]);
    // A rest under Stripe's smallest charge: the card pays less, so the bank card pays 50 cents.
    const d = await card(5550);
    expect((await json(await checkout(pickup([{ productId: ornament, qty: 2 }], d.code, 'b@example.com')))).data).toMatchObject({ giftCents: 5550 });
    const e = await card(5590);
    expect((await json(await checkout(pickup([{ productId: ornament, qty: 2 }], e.code, 'c@example.com')))).data).toMatchObject({ giftCents: 5550 });
    expect(stripe.intents.at(-1)).toMatchObject({ amountCents: 50 });
  });

  it('the webhook marks an order paid only for its own payment, for its total less the card’s part', async () => {
    const webhook = await import('@/app/api/stripe/webhook/route');
    const send = async (object: object) => {
      process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
      const body = JSON.stringify({ id: 'evt_1', type: 'payment_intent.succeeded', data: { object } });
      const t = Math.floor(Date.now() / 1000);
      const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('whsec_test'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
      const sig = Buffer.from(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${t}.${body}`))).toString('hex');
      const res = await webhook.POST(new Request('http://localhost/api/stripe/webhook', { method: 'POST', headers: { 'stripe-signature': `t=${t},v1=${sig}` }, body }));
      delete process.env.STRIPE_WEBHOOK_SECRET;
      return (await res.json()) as { ignored?: string };
    };
    const c = await card(1400);
    const orderId = (await json(await checkout(pickup([{ productId: ornament, qty: 2 }], c.code)))).data!.orderId as number; // $56: $14 card, $42 Stripe
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const metadata = { orderId: String(orderId) };
    expect((await send({ id: 'pi_elsewhere', amount: 4200, amount_received: 4200, metadata })).ignored).toMatch(/does not match/);
    expect((await send({ id: `pi_${orderId}`, amount: 5600, amount_received: 5600, metadata })).ignored).toMatch(/does not match/);
    expect(rows(`SELECT status FROM orders WHERE id = ${orderId}`)).toEqual([{ status: 'pending_payment' }]);
    expect(err.mock.calls.some((x) => String(x[0]).includes('WEBHOOK MISMATCH'))).toBe(true);
    expect((await send({ id: `pi_${orderId}`, amount: 4200, amount_received: 4200, metadata })).ignored).toBeUndefined();
    expect(rows(`SELECT status FROM orders WHERE id = ${orderId}`)).toEqual([{ status: 'pending' }]);
    // Paid after it was cancelled: left cancelled, and logged loudly.
    const d = await card(1400);
    const late = (await json(await checkout(pickup([{ productId: ornament, qty: 2 }], d.code, 'late@example.com')))).data!.orderId as number;
    await cancelPendingOrder(db(), late);
    err.mockClear();
    await send({ id: `pi_${late}`, amount: 4200, amount_received: 4200, metadata: { orderId: String(late) } });
    expect(rows(`SELECT status FROM orders WHERE id = ${late}`)).toEqual([{ status: 'cancelled' }]);
    expect(err.mock.calls.some((x) => String(x[0]).includes('PAID AFTER CANCELLED'))).toBe(true);
  });

  it('two orders racing one card that covers one: one holds it, the other is undone with its stock given back', async () => {
    const c = await card(9500);
    const [a, b] = await Promise.all([checkout(pickup([{ productId: lantern, qty: 1 }], c.code)), checkout(pickup([{ productId: lantern, qty: 1 }], c.code, 'b@example.com'))]);
    // The second is refused either at the hold (spent between its check and its hold: 409) or at its check (422).
    const statuses = [a.status, b.status];
    expect(statuses.filter((x) => x === 200)).toHaveLength(1);
    expect([409, 422]).toContain(statuses.find((x) => x !== 200));
    expect(rows('SELECT COUNT(*) AS n FROM orders')).toEqual([{ n: 1 }]);
    expect(rows(`SELECT COUNT(*) AS n FROM gift_card_moves WHERE kind = 'hold'`)).toEqual([{ n: 1 }]);
    expect(await balance(c.id)).toBe(0);
    expect((await getPieceById(db(), lantern))?.stock).toMatchObject({ remaining: 1 });
  });

  it('spent between checkout’s check and its hold: the hold doesn’t land, the order is undone, its stock given back', async () => {
    const c = await card(5000);
    // The moment the order is written (after the card was checked), the card is spent elsewhere.
    exec(`CREATE TRIGGER spend_card AFTER INSERT ON orders BEGIN INSERT INTO gift_card_moves (card_id, kind, cents, reason) VALUES (${c.id}, 'adjust', -4000, 'spent elsewhere'); END`);
    const r = await checkout(pickup([{ productId: lantern, qty: 1 }], c.code));
    exec('DROP TRIGGER spend_card');
    expect(r.status).toBe(409);
    expect((await json(r)).error).toMatch(/balance just changed/);
    expect(rows('SELECT COUNT(*) AS n FROM orders')).toEqual([{ n: 0 }]);
    expect(rows(`SELECT COUNT(*) AS n FROM gift_card_moves WHERE kind = 'hold'`)).toEqual([{ n: 0 }]);
    expect((await getPieceById(db(), lantern))?.stock).toMatchObject({ remaining: 2 });
    expect(await balance(c.id)).toBe(1000);
    // Replaced between the check and the hold: the hold doesn't land on a card no longer active.
    const d = await card(5000);
    exec(`CREATE TRIGGER replace_card AFTER INSERT ON orders BEGIN UPDATE gift_cards SET status = 'replaced' WHERE id = ${d.id}; END`);
    const r2 = await checkout(pickup([{ productId: ornament, qty: 1 }], d.code, 'r@example.com'));
    exec('DROP TRIGGER replace_card');
    expect(r2.status).toBe(409);
    expect(rows(`SELECT COUNT(*) AS n FROM gift_card_moves WHERE card_id = ${d.id} AND kind = 'hold'`)).toEqual([{ n: 0 }]);
    // Stripe can't set up the payment: the order is undone, and its hold with it.
    const e = await card(1000);
    stripe.failCreate = true;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await checkout(pickup([{ productId: lantern, qty: 1 }], e.code, 's@example.com'))).status).toBe(502);
    stripe.failCreate = false;
    expect(await balance(e.id)).toBe(1000);
    expect(rows(`SELECT COUNT(*) AS n FROM gift_card_moves WHERE card_id = ${e.id} AND kind = 'hold'`)).toEqual([{ n: 0 }]);
    expect((await getPieceById(db(), lantern))?.stock).toMatchObject({ remaining: 2 });
    // The hold's own guard: never more than the card holds.
    const h = gr.holdStatement(db(), c.id, 999, 1001);
    expect((await h.run()).meta.changes).toBe(0);
    expect((await gr.holdStatement(db(), c.id, 999, 1000).run()).meta.changes).toBe(1);
  });

  it('a cancelled or replaced order gives the card back (once), and a paid one never does', async () => {
    const c = await card(2000); // less than an order: held until the payment goes through
    const r = await json(await checkout(pickup([{ productId: ornament, qty: 1 }], c.code)));
    const orderId = r.data!.orderId as number;
    expect(await balance(c.id)).toBe(0);
    expect(await cancelPendingOrder(db(), orderId)).toBe(true);
    expect(await balance(c.id)).toBe(2000);
    await gr.releaseHold(db(), orderId);
    expect(await balance(c.id)).toBe(2000);
    // Replaced by a new order from the same page: the first one's hold comes back before the second holds.
    const one = await json(await checkout(pickup([{ productId: ornament, qty: 1 }], c.code)));
    const two = await json(await checkout({ ...pickup([{ productId: ornament, qty: 1 }], c.code), notes: 'blue', replaces: { orderId: one.data!.orderId, viewToken: one.data!.viewToken } }));
    expect(two.success, two.error).toBe(true);
    expect(await balance(c.id)).toBe(0);
    expect(rows(`SELECT status FROM orders WHERE id = ${one.data!.orderId}`)).toEqual([{ status: 'cancelled' }]);
    // Charged, a release changes nothing.
    const twoId = two.data!.orderId as number;
    await markOrderPaid(db(), twoId);
    await gr.releaseHold(db(), twoId);
    expect(await balance(c.id)).toBe(0);
    expect(rows(`SELECT kind FROM gift_card_moves WHERE order_id = ${twoId} ORDER BY id`)).toEqual([{ kind: 'hold' }, { kind: 'charge' }]);
    // Released, a charge changes nothing.
    expect(rows(`SELECT kind FROM gift_card_moves WHERE order_id = ${orderId} ORDER BY id`)).toEqual([{ kind: 'hold' }, { kind: 'release' }]);
    await gr.chargeHold(db(), orderId);
    expect(rows(`SELECT kind FROM gift_card_moves WHERE order_id = ${orderId} ORDER BY id`)).toEqual([{ kind: 'hold' }, { kind: 'release' }]);
  });

  it('an unknown or empty card is refused with the one answer, counted against the guessing budgets', async () => {
    const r = await checkout(pickup([{ productId: ornament, qty: 1 }], 'AAAAA-AAAAA-AAAAA-AAAAA'));
    expect(r.status).toBe(422);
    expect((await json(r)).error).toMatch(/couldn’t find that gift card/);
    expect(rows('SELECT COUNT(*) AS n FROM orders')).toEqual([{ n: 0 }]);
    const empty = await card(0);
    expect((await checkout(pickup([{ productId: ornament, qty: 1 }], empty.code))).status).toBe(422);
    const { RATE_POLICIES } = await import('@/lib/rate-policies');
    for (let i = 0; i < RATE_POLICIES.giftMiss.limit; i++) await checkout(pickup([{ productId: ornament, qty: 1 }], 'BBBBB-BBBBB-BBBBB-BBBBB'), '203.0.113.50');
    expect((await checkout(pickup([{ productId: ornament, qty: 1 }], 'BBBBB-BBBBB-BBBBB-BBBBB'), '203.0.113.50')).status).toBe(429);
  });

  it('money bought onto a card can be spent an hour after it was paid, not before', async () => {
    const c = await card(0);
    exec(`INSERT INTO gift_card_purchases (id, status, amount_cents, buyer_email) VALUES (21, 'paid', 3000, 'a@example.com')`);
    exec(`INSERT INTO gift_card_moves (card_id, kind, cents, purchase_id) VALUES (${c.id}, 'issue', 3000, 21)`);
    const r = await checkout(pickup([{ productId: ornament, qty: 1 }], c.code));
    expect(r.status).toBe(422);
    expect((await json(r)).error).toMatch(/an hour after it was bought/);
    expect(rows('SELECT COUNT(*) AS n FROM orders')).toEqual([{ n: 0 }]);
    // The hold's own guard says the same, whatever the route checked.
    expect((await gr.holdStatement(db(), c.id, 999, 100).run()).meta.changes).toBe(0);
    exec(`UPDATE gift_card_moves SET created_at = datetime('now', '-61 minutes') WHERE card_id = ${c.id}`);
    expect((await json(await checkout({ ...pickup([{ productId: ornament, qty: 1 }], c.code), shownCents: 2800 }))).data).toMatchObject({ giftCents: 2800, paidByGiftCard: true });
  });

  it('a card whose hold has waited two hours is settled when its code is next used, without a daily job', async () => {
    const c = await card(1000);
    const first = (await json(await checkout(pickup([{ productId: ornament, qty: 1 }], c.code)))).data!.orderId as number;
    expect(await balance(c.id)).toBe(0);
    exec(`UPDATE gift_card_moves SET created_at = datetime('now', '-3 hours') WHERE kind = 'hold'`);
    const second = await json(await checkout(pickup([{ productId: ornament, qty: 1 }], c.code, 'b@example.com')));
    expect(second.data).toMatchObject({ giftCents: 1000 });
    expect(rows(`SELECT status FROM orders WHERE id = ${first}`)).toEqual([{ status: 'cancelled' }]);
    expect(stripe.cancelled).toEqual([`pi_${first}`]);
  });

  it('the page’s preview shows the last 4 characters and the balance, nothing else', async () => {
    const c = await card(4200);
    const preview = (code: string) =>
      previewRoute.POST(new Request('http://localhost/api/checkout/gift-card', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost', 'content-length': '64' }, body: JSON.stringify({ code }) }));
    expect((await json(await preview(c.code))).data).toEqual({ last4: c.code.slice(-4), balanceCents: 4200 });
    expect((await preview('AAAAA-AAAAA-AAAAA-AAAAA')).status).toBe(404);
  });
});

describe('settling holds that waited too long (the daily job, and lazily where a card is used)', () => {
  it('two hours on, gone or still waiting: cancelled, the card given back; paid or going through: left alone', async () => {
    const cards = await Promise.all([card(1000), card(1000), card(1000), card(1000), card(1000), card(1000)]);
    const ids: number[] = [];
    for (const [i, c] of cards.entries()) ids.push((await json(await checkout(pickup([{ productId: ornament, qty: 1 }], c.code, `p${i}@example.com`)))).data!.orderId as number);
    exec(`UPDATE gift_card_moves SET created_at = datetime('now', '-3 hours') WHERE kind = 'hold'`);
    stripe.status[`pi_${ids[1]}`] = 'canceled';
    delete stripe.status[`pi_${ids[2]}`];
    stripe.status[`pi_${ids[3]}`] = 'succeeded';
    stripe.status[`pi_${ids[4]}`] = 'processing';
    stripe.status[`pi_${ids[5]}`] = 'requires_capture';
    const { lookupPaymentIntent, cancelPaymentIntent } = await import('@/lib/stripe');
    // A payment Stripe says it doesn't know counts as gone only under the account and mode it was made in.
    const untrusted = { lookup: lookupPaymentIntent, cancel: cancelPaymentIntent, account: async () => 'acct_other:test' };
    expect(await sweepGiftHolds(db(), untrusted)).toEqual({ orders: 6, bookings: 0, freed: 2, charged: 0 });
    expect(await balance(cards[2].id)).toBe(0);
    const trusted = { ...untrusted, account: async () => 'acct_redeem:test' };
    expect(await sweepGiftHolds(db(), trusted)).toEqual({ orders: 4, bookings: 0, freed: 1, charged: 0 });
    expect(await Promise.all(cards.map((c) => balance(c.id)))).toEqual([1000, 1000, 1000, 0, 0, 0]);
    expect(stripe.cancelled).toEqual([`pi_${ids[0]}`]);
    // Younger than two hours: not touched.
    const young = await card(1000);
    await checkout(pickup([{ productId: ornament, qty: 1 }], young.code, 'y@example.com'));
    expect(await sweepGiftHolds(db(), trusted)).toEqual({ orders: 3, bookings: 0, freed: 0, charged: 0 });
    // Paid, but its charge didn't land: charged now. One card only: the others are left for later.
    await markOrderPaid(db(), ids[3]);
    exec(`DELETE FROM gift_card_moves WHERE order_id = ${ids[3]} AND kind = 'charge'`);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await settleHolds(db(), trusted, { cardId: cards[3].id })).toEqual({ orders: 1, bookings: 0, freed: 0, charged: 1 });
    expect(rows(`SELECT kind FROM gift_card_moves WHERE order_id = ${ids[3]} ORDER BY id`)).toEqual([{ kind: 'hold' }, { kind: 'charge' }]);
    // Cancelled while its release failed to land: given back.
    exec(`UPDATE orders SET status = 'cancelled' WHERE id = ${ids[4]}`);
    expect(await settleHolds(db(), trusted, { cardId: cards[4].id })).toEqual({ orders: 1, bookings: 0, freed: 1, charged: 0 });
    expect(await balance(cards[4].id)).toBe(1000);
  });
});

describe('refunds go back the way the order was paid', () => {
  async function paidOrder(giftCents: number) {
    const c = await card(giftCents);
    const r = await json(await checkout(pickup([{ productId: ornament, qty: 2 }], c.code)));
    const orderId = r.data!.orderId as number;
    await markOrderPaid(db(), orderId);
    return { c, orderId };
  }

  it('a part refund splits in proportion; the rest later finishes both; Stripe’s part and the card’s are recorded apart', async () => {
    const { c, orderId } = await paidOrder(1400); // a $56 order: $14 by card, $42 through Stripe
    expect(await refundOrder(db(), orderId, { amount: 20 })).toMatchObject({ ok: true });
    expect(stripe.refunds).toEqual([expect.objectContaining({ paymentIntentId: `pi_${orderId}`, amountCents: 1500 })]);
    expect(await balance(c.id)).toBe(500);
    expect(rows(`SELECT refunded_amount, card_refunded_amount FROM orders WHERE id = ${orderId}`)).toEqual([{ refunded_amount: 15, card_refunded_amount: 5 }]);
    expect(await refundOrder(db(), orderId, {})).toMatchObject({ ok: true, fullyRefunded: true });
    expect(stripe.refunds.map((x) => x.amountCents)).toEqual([1500, 2700]);
    expect(await balance(c.id)).toBe(1400);
    expect(rows(`SELECT status, refunded_amount, card_refunded_amount FROM orders WHERE id = ${orderId}`)).toEqual([{ status: 'refunded', refunded_amount: 42, card_refunded_amount: 14 }]);
  });

  it('an order the card paid wholly refunds to the card alone; a retried refund never credits twice', async () => {
    const c = await card(10000);
    const r = await json(await checkout({ ...pickup([{ productId: ornament, qty: 2 }], c.code), shownCents: 5600 }));
    const orderId = r.data!.orderId as number;
    expect(await balance(c.id)).toBe(4400);
    expect(await refundOrder(db(), orderId, { amount: 10 })).toMatchObject({ ok: true });
    expect(stripe.refunds).toEqual([]);
    expect(await balance(c.id)).toBe(5400);
    // The same refund again before it was saved (a retry): the card is credited once.
    exec(`UPDATE orders SET card_refunded_amount = 0 WHERE id = ${orderId}`);
    await refundOrder(db(), orderId, { amount: 10 });
    expect(await balance(c.id)).toBe(5400);
  });

  it('a retry after the card part failed finds the same Stripe refund (same key), not a second one', async () => {
    const { c, orderId } = await paidOrder(1400);
    exec(`CREATE TRIGGER fail_refund BEFORE INSERT ON gift_card_moves WHEN NEW.kind = 'refund' BEGIN SELECT RAISE(ABORT, 'd1 down'); END`);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await refundOrder(db(), orderId, { amount: 20 })).toMatchObject({ ok: false, status: 500 });
    exec('DROP TRIGGER fail_refund');
    expect(await refundOrder(db(), orderId, { amount: 20 })).toMatchObject({ ok: true });
    expect(new Set(stripe.refunds.map((x) => x.idempotencyKey)).size).toBe(1);
    expect(await balance(c.id)).toBe(500);
  });

  it('a retry after the card was credited but the refund wasn’t saved: the same Stripe refund, the card credited once', async () => {
    const { c, orderId } = await paidOrder(1400);
    expect(await refundOrder(db(), orderId, { amount: 20 })).toMatchObject({ ok: true });
    exec(`UPDATE orders SET refunded_amount = 0, card_refunded_amount = 0 WHERE id = ${orderId}`); // the save after the money moved was lost
    expect(await refundOrder(db(), orderId, { amount: 20 })).toMatchObject({ ok: true });
    expect(stripe.refunds).toHaveLength(1);
    expect(await balance(c.id)).toBe(500);
    // Not retried but a different refund instead: the card is never credited past what it paid ($14), even though the
    // order's stored figure missed the first credit.
    exec(`UPDATE orders SET refunded_amount = 0, card_refunded_amount = 0 WHERE id = ${orderId}`);
    const all = await refundOrder(db(), orderId, { amount: 56 });
    expect(all).toMatchObject({ ok: false, status: 409 });
    expect((all as { error: string }).error).toMatch(/Only \$51\.00/);
    expect(await refundOrder(db(), orderId, { amount: 51 })).toMatchObject({ ok: true, fullyRefunded: true, refundedAmount: 56 });
    expect(rows(`SELECT status, refunded_amount, card_refunded_amount FROM orders WHERE id = ${orderId}`)).toEqual([{ status: 'refunded', refunded_amount: 42, card_refunded_amount: 14 }]);
    expect(await balance(c.id)).toBe(1400);
    expect(stripe.refunds.map((x) => x.amountCents)).toEqual([1500, 4200]);
  });

  it('a part refunded by the button, then the Stripe rest refunded in the dashboard: only the card’s rest is left', async () => {
    const { c, orderId } = await paidOrder(1400); // $14 card, $42 Stripe
    expect(await refundOrder(db(), orderId, { amount: 20 })).toMatchObject({ ok: true }); // $5 card, $15 Stripe
    const { recordChargeRefund } = await import('@/lib/refund-record');
    await recordChargeRefund(db(), `pi_${orderId}`, 4200); // the rest of Stripe's $42, in the dashboard
    // In all $47 is refunded: $9 is left, and all of it is the card's. (Counted as one figure, Stripe's $42 hid the
    // card's $5, and $14 looked left: $5 too much.)
    const over = await refundOrder(db(), orderId, { amount: 10 });
    expect(over).toMatchObject({ ok: false, status: 400 });
    expect((over as { error: string }).error).toMatch(/\$9\.00/);
    expect(await refundOrder(db(), orderId, { expectedRefunded: 47 })).toMatchObject({ ok: true, fullyRefunded: true, refundedNow: 9 });
    expect(stripe.refunds.map((x) => x.amountCents)).toEqual([1500]);
    expect(await balance(c.id)).toBe(1400);
    expect(rows(`SELECT status, refunded_amount, card_refunded_amount FROM orders WHERE id = ${orderId}`)).toEqual([{ status: 'refunded', refunded_amount: 42, card_refunded_amount: 14 }]);
  });

  it('refunded in all is both parts: the list shows it, and "refunded" can be set once both cover the total', async () => {
    const { orderId } = await paidOrder(1400); // $14 card, $42 Stripe
    const { recordChargeRefund } = await import('@/lib/refund-record');
    await recordChargeRefund(db(), `pi_${orderId}`, 4200); // Stripe's part, in the dashboard
    expect((await updateOrderFulfilment(db(), orderId, { status: 'refunded' })).ok).toBe(false); // the card's $14 isn't back
    exec(`UPDATE orders SET card_refunded_amount = 14 WHERE id = ${orderId}`);
    expect(refundedInAll((await listOrders(db(), 'all')).find((o) => o.id === orderId)!)).toBe(56);
    expect(await updateOrderFulfilment(db(), orderId, { status: 'refunded' })).toMatchObject({ ok: true, status: 'refunded' });
  });

  it('a paid order whose card still shows held (its charge failed to land) is charged before it’s refunded', async () => {
    const { c, orderId } = await paidOrder(1400);
    exec(`DELETE FROM gift_card_moves WHERE order_id = ${orderId} AND kind = 'charge'`);
    expect(await refundOrder(db(), orderId, {})).toMatchObject({ ok: true, fullyRefunded: true });
    expect(rows(`SELECT kind FROM gift_card_moves WHERE order_id = ${orderId} ORDER BY id`)).toEqual([{ kind: 'hold' }, { kind: 'charge' }, { kind: 'refund' }]);
    expect(await balance(c.id)).toBe(1400);
    expect(stripe.refunds.map((x) => x.amountCents)).toEqual([4200]);
  });

  it('once Stripe’s share is all refunded, the rest goes to the card alone (no empty Stripe refund)', async () => {
    const { c, orderId } = await paidOrder(1400);
    const { recordChargeRefund } = await import('@/lib/refund-record');
    await recordChargeRefund(db(), `pi_${orderId}`, 4200); // refunded in the Stripe dashboard
    expect(await refundOrder(db(), orderId, {})).toMatchObject({ ok: true, fullyRefunded: true });
    expect(stripe.refunds).toEqual([]);
    expect(await balance(c.id)).toBe(1400);
  });

  it('a refund of a gift card purchase in the Stripe dashboard closes what’s unspent, once', async () => {
    exec(`INSERT INTO gift_card_purchases (id, status, amount_cents, buyer_email, payment_intent_id) VALUES (1, 'paid', 5000, 'a@example.com', 'pi_gift1')`);
    const c = await card(5000);
    exec(`UPDATE gift_cards SET purchase_id = 1 WHERE id = ${c.id}; UPDATE gift_card_purchases SET card_id = ${c.id} WHERE id = 1`);
    exec(`INSERT INTO gift_card_moves (card_id, kind, cents) VALUES (${c.id}, 'adjust', -1000)`); // $10 already spent
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await gc.recordGiftPurchaseRefund(db(), 'pi_gift1', 2000)).toBe(true);
    expect(await balance(c.id)).toBe(2000);
    await Promise.all([gc.recordGiftPurchaseRefund(db(), 'pi_gift1', 2000), gc.recordGiftPurchaseRefund(db(), 'pi_gift1', 2000)]);
    expect(await balance(c.id)).toBe(2000);
    expect(await gc.recordGiftPurchaseRefund(db(), 'pi_gift1', 5000)).toBe(true);
    expect(await balance(c.id)).toBe(0);
    expect(rows('SELECT status FROM gift_cards')).toEqual([{ status: 'closed' }]);
    expect(rows('SELECT status FROM gift_card_purchases')).toEqual([{ status: 'refunded' }]);
    expect(await gc.recordGiftPurchaseRefund(db(), 'pi_other', 100)).toBe(false);
  });
});

describe('Admin → Gift cards', () => {
  const post = (id: number, body: object, over: Record<string, string> = {}) => {
    const text = JSON.stringify(body);
    return adminRoute.POST(
      new Request(`http://localhost/api/admin/gift-cards/${id}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost', 'content-length': String(text.length), ...over }, body: text }),
      { params: Promise.resolve({ id: String(id) }) }
    );
  };
  beforeEach(() => {
    session = { user: { id: '1', role: 'admin', email: 'owner@testcandles.example' } };
  });
  /** A card bought through purchase `id` (paid, Stripe payment pi_g<id>). */
  /** A real bought card: purchase `id` (paid, Stripe payment pi_g<id>), its card, and its issue move tied to the purchase (bought two hours ago). */
  async function bought(id: number, cents: number) {
    exec(`INSERT INTO gift_card_purchases (id, status, amount_cents, buyer_email, payment_intent_id) VALUES (${id}, 'paid', ${cents}, 'a@example.com', 'pi_g${id}')`);
    const c = await card(cents);
    exec(`UPDATE gift_cards SET purchase_id = ${id} WHERE id = ${c.id}; UPDATE gift_card_purchases SET card_id = ${c.id} WHERE id = ${id};
          UPDATE gift_card_moves SET purchase_id = ${id}, created_at = datetime('now', '-2 hours') WHERE card_id = ${c.id} AND kind = 'issue'`);
    return c;
  }
  /** Someone else's paid top-up of `cents` onto card `cardId` (purchase `id`, payment pi_g<id>), two hours ago. */
  function toppedUp(cardId: number, id: number, cents: number, status = 'paid') {
    exec(`INSERT INTO gift_card_purchases (id, kind, status, amount_cents, buyer_email, payment_intent_id, card_id) VALUES (${id}, 'load', '${status}', ${cents}, 't@example.com', 'pi_g${id}', ${cardId})`);
    if (status === 'paid') exec(`INSERT INTO gift_card_moves (card_id, kind, cents, purchase_id, created_at) VALUES (${cardId}, 'load', ${cents}, ${id}, datetime('now', '-2 hours'))`);
  }
  const newCardFrom = (id: number) => (rows(`SELECT replaced_by AS r FROM gift_cards WHERE id = ${id}`)[0] as { r: number }).r;

  it('only an admin, from the sign-in address', async () => {
    const c = await card(1000);
    expect((await post(c.id, { action: 'close' }, { origin: 'https://evil.example' })).status).toBe(403);
    session = null;
    expect((await post(c.id, { action: 'close' })).status).toBe(401);
  });

  it('replace: a new code carries the balance and goes to the address given; the old code stops working', async () => {
    const c = await card(3000);
    const r = await json(await post(c.id, { action: 'replace', toName: 'Sam', toEmail: 'sam.new@example.com' }));
    expect(r.success, r.error).toBe(true);
    expect(await gr.cardForCode(db(), c.code)).toBeNull();
    const sent = mails.find((m) => m.kind === 'gift_card')!;
    expect(sent.to).toBe('sam.new@example.com');
    const newCode = /([0-9A-Z]{5}-[0-9A-Z]{5}-[0-9A-Z]{5}-[0-9A-Z]{5})/.exec(sent.text)![1];
    expect(await gr.cardForCode(db(), newCode)).toMatchObject({ balanceCents: 3000 });
    expect(sent.text).toContain('$30.00');
    expect(rows(`SELECT status, replaced_by FROM gift_cards WHERE id = ${c.id}`)).toEqual([{ status: 'replaced', replaced_by: expect.any(Number) }]);
    expect(await balance(c.id)).toBe(0);
    // Not while an order holds part of it; not once replaced; not without an address.
    const d = await card(1000);
    await checkout(pickup([{ productId: ornament, qty: 1 }], d.code));
    expect((await post(d.id, { action: 'replace', toEmail: 'x@example.com' })).status).toBe(409);
    expect((await post(c.id, { action: 'replace', toEmail: 'x@example.com' })).status).toBe(409);
    const e = await card(100);
    expect((await post(e.id, { action: 'replace', toEmail: 'nope' })).status).toBe(400);
  });

  it('cash out: a bought card’s balance recorded as paid out, the card closed; never a promo card', async () => {
    const c = await card(1200);
    expect((await json(await post(c.id, { action: 'cashout' }))).data).toMatchObject({ message: expect.stringMatching(/\$12\.00 paid out/) });
    expect(rows(`SELECT kind, cents FROM gift_card_moves WHERE card_id = ${c.id} ORDER BY id`)).toEqual([{ kind: 'issue', cents: 1200 }, { kind: 'cashout', cents: -1200 }]);
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${c.id}`)).toEqual([{ status: 'closed' }]);
    const p = await card(1200, 'promo');
    expect((await post(p.id, { action: 'cashout' })).status).toBe(409);
  });

  it('adjust needs a reason and never takes a card below 0; close only once it’s empty', async () => {
    const c = await card(1000);
    expect((await post(c.id, { action: 'adjust', cents: 500 })).status).toBe(400);
    expect((await post(c.id, { action: 'adjust', cents: 500, reason: 'goodwill' })).status).toBe(200);
    expect((await post(c.id, { action: 'adjust', cents: -1600, reason: 'oops' })).status).toBe(409);
    expect((await post(c.id, { action: 'close' })).status).toBe(409);
    expect((await post(c.id, { action: 'adjust', cents: -1500, reason: 'used in the shop' })).status).toBe(200);
    expect((await post(c.id, { action: 'close' })).status).toBe(200);
    expect(rows(`SELECT reason FROM gift_card_moves WHERE card_id = ${c.id} AND kind = 'adjust' ORDER BY id`)).toEqual([{ reason: 'goodwill' }, { reason: 'used in the shop' }]);
  });

  it('refund unspent: through Stripe for a bought card, what’s unspent closes; never a promo card', async () => {
    exec(`INSERT INTO gift_card_purchases (id, status, amount_cents, buyer_email, payment_intent_id) VALUES (7, 'paid', 5000, 'a@example.com', 'pi_g7')`);
    const c = await card(5000);
    exec(`UPDATE gift_cards SET purchase_id = 7 WHERE id = ${c.id}; UPDATE gift_card_purchases SET card_id = ${c.id} WHERE id = 7`);
    exec(`INSERT INTO gift_card_moves (card_id, kind, cents) VALUES (${c.id}, 'adjust', -2000)`);
    expect((await post(c.id, { action: 'refund' })).status).toBe(200);
    expect(stripe.refunds).toEqual([expect.objectContaining({ paymentIntentId: 'pi_g7', amountCents: 3000 })]);
    expect(await balance(c.id)).toBe(0);
    const promo = await card(1000, 'promo');
    expect((await post(promo.id, { action: 'refund' })).status).toBe(404);
  });

  it('cash out, close, replace and refund wait while an order holds the card; once it’s given back, cash out pays it all', async () => {
    const c = await bought(11, 2000);
    const r = await json(await checkout(pickup([{ productId: ornament, qty: 1 }], c.code))); // $20 held, $8 by bank card
    const orderId = r.data!.orderId as number;
    expect((await post(c.id, { action: 'adjust', cents: 500, reason: 'goodwill' })).status).toBe(200); // $5 on it, $20 held
    for (const action of ['cashout', 'refund', 'close']) {
      const res = await post(c.id, { action });
      expect(res.status, action).toBe(409);
      expect((await json(res)).error, action).toMatch(/order is waiting/);
    }
    expect((await post(c.id, { action: 'replace', toEmail: 'x@example.com' })).status).toBe(409);
    expect(stripe.refunds).toEqual([]);
    expect(await cancelPendingOrder(db(), orderId)).toBe(true); // the order is cancelled: its $28 comes back
    expect((await json(await post(c.id, { action: 'cashout' }))).data).toMatchObject({ message: expect.stringMatching(/\$25\.00 paid out/) });
    expect(rows(`SELECT kind, actor FROM gift_card_moves WHERE card_id = ${c.id} AND actor IS NOT NULL ORDER BY id`)).toEqual([
      { kind: 'adjust', actor: 'owner@testcandles.example' },
      { kind: 'cashout', actor: 'owner@testcandles.example' },
    ]);
    expect(await balance(c.id)).toBe(0);
  });

  it('a card replaced after paying for an order: the order’s refund lands on the new card, and the new card refunds against the first’s purchase', async () => {
    const c = await bought(12, 1400);
    const r = await json(await checkout(pickup([{ productId: ornament, qty: 2 }], c.code))); // $14 card, $42 Stripe
    const orderId = r.data!.orderId as number;
    await markOrderPaid(db(), orderId);
    expect((await post(c.id, { action: 'replace', toEmail: 'sam@example.com' })).status).toBe(200);
    const fresh = newCardFrom(c.id);
    expect(rows(`SELECT origin_purchase_id AS o FROM gift_cards WHERE id = ${fresh}`)).toEqual([{ o: 12 }]);
    expect(await refundOrder(db(), orderId, {})).toMatchObject({ ok: true, fullyRefunded: true });
    expect(await balance(c.id)).toBe(0);
    expect(await balance(fresh)).toBe(1400);
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${c.id}`)).toEqual([{ status: 'replaced' }]);
    // Refund unspent on the replacement: through the first card's purchase, once (a dashboard refund after it closes nothing more).
    expect((await post(fresh, { action: 'refund' })).status).toBe(200);
    expect(stripe.refunds.at(-1)).toMatchObject({ paymentIntentId: 'pi_g12', amountCents: 1400 });
    expect(await gc.recordGiftPurchaseRefund(db(), 'pi_g12', 1400)).toBe(true);
    expect(await balance(fresh)).toBe(0);
    expect(rows(`SELECT kind, cents, actor FROM gift_card_moves WHERE card_id = ${fresh} AND kind = 'close'`)).toEqual([{ kind: 'close', cents: -1400, actor: 'owner@testcandles.example' }]);
  });

  it('a purchase refunded in the Stripe dashboard after its card was replaced: the new card closes, so it isn’t paid twice', async () => {
    const c = await bought(13, 5000);
    expect((await post(c.id, { action: 'replace', toEmail: 'sam@example.com' })).status).toBe(200);
    const fresh = newCardFrom(c.id);
    expect(await gc.recordGiftPurchaseRefund(db(), 'pi_g13', 5000)).toBe(true);
    expect(await balance(fresh)).toBe(0);
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${fresh}`)).toEqual([{ status: 'closed' }]);
  });

  it('refund unspent closes first; if Stripe refuses, the card is as it was', async () => {
    const c = await bought(14, 2500);
    stripe.failRefund = true;
    const r = await post(c.id, { action: 'refund' });
    expect(r.status).toBe(502);
    expect((await json(r)).error).toMatch(/nothing changed on the card/);
    expect(stripe.refunds).toEqual([]);
    expect(await balance(c.id)).toBe(2500);
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${c.id}`)).toEqual([{ status: 'active' }]);
    stripe.failRefund = false;
    expect((await post(c.id, { action: 'refund' })).status).toBe(200);
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${c.id}`)).toEqual([{ status: 'closed' }]);
  });

  it('a disputed purchase freezes its card (the replacement, if replaced); won, it opens; lost, what’s left closes, and a later credit can’t reopen it', async () => {
    const c = await bought(15, 3000);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const dispute = (id: string, event: 'created' | 'closed', status: string) => gc.recordGiftDispute(db(), 'pi_g15', { id, event, status });
    await dispute('dp_1', 'created', 'needs_response');
    expect(await gr.cardForCode(db(), c.code)).toBeNull();
    for (const action of ['cashout', 'refund']) expect((await post(c.id, { action })).status, action).toBe(409);
    await dispute('dp_1', 'closed', 'won');
    expect(await gr.cardForCode(db(), c.code)).toMatchObject({ balanceCents: 3000 });
    // Spent on a paid order, then the dispute is lost: the rest closes; the order's refund later doesn't bring it back.
    const r = await json(await checkout(pickup([{ productId: ornament, qty: 2 }], c.code))); // $30 card, $26 Stripe
    const orderId = r.data!.orderId as number;
    await markOrderPaid(db(), orderId);
    await dispute('dp_2', 'created', 'needs_response');
    await dispute('dp_2', 'closed', 'lost');
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${c.id}`)).toEqual([{ status: 'closed' }]);
    expect(await refundOrder(db(), orderId, {})).toMatchObject({ ok: true });
    expect(await balance(c.id)).toBe(0);
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${c.id}`)).toEqual([{ status: 'closed' }]);
    // A card cashed out by hand, though, opens again to take an order's refund.
    const d = await card(1000);
    const o2 = (await json(await checkout(pickup([{ productId: ornament, qty: 1 }], d.code, 'd@example.com')))).data!.orderId as number;
    await markOrderPaid(db(), o2);
    expect((await post(d.id, { action: 'adjust', cents: 0 + 500, reason: 'goodwill' })).status).toBe(200);
    expect((await post(d.id, { action: 'cashout' })).status).toBe(200);
    expect(await refundOrder(db(), o2, {})).toMatchObject({ ok: true });
    expect(await balance(d.id)).toBe(1000);
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${d.id}`)).toEqual([{ status: 'active' }]);
  });

  it('a bank inquiry freezes the card too; closed as an inquiry (warning_closed) it opens again; Unfreeze by hand is recorded', async () => {
    const webhook = await import('@/app/api/stripe/webhook/route');
    const send = async (type: string, status: string, id = 'dp_1') => {
      process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
      const body = JSON.stringify({ id: 'evt_d', type, data: { object: { id, payment_intent: 'pi_g16', status } } });
      const t = Math.floor(Date.now() / 1000);
      const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('whsec_test'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
      const sig = Buffer.from(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${t}.${body}`))).toString('hex');
      await webhook.POST(new Request('http://localhost/api/stripe/webhook', { method: 'POST', headers: { 'stripe-signature': `t=${t},v1=${sig}` }, body }));
      delete process.env.STRIPE_WEBHOOK_SECRET;
    };
    const c = await bought(16, 3000);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const status = () => rows(`SELECT status FROM gift_cards WHERE id = ${c.id}`)[0];
    await send('charge.dispute.created', 'warning_needs_response');
    expect(status()).toEqual({ status: 'frozen' });
    await send('charge.dispute.closed', 'warning_closed');
    expect(status()).toEqual({ status: 'active' });
    // An inquiry and a real dispute on one payment: the inquiry closing leaves the card frozen while the dispute is open.
    await send('charge.dispute.created', 'warning_needs_response', 'dp_a');
    await send('charge.dispute.created', 'needs_response', 'dp_b');
    await send('charge.dispute.closed', 'warning_closed', 'dp_a');
    expect(status()).toEqual({ status: 'frozen' });
    expect(await gr.cardForCode(db(), c.code)).toBeNull();
    // Unfreeze by hand is refused while one is open.
    const refused = await post(c.id, { action: 'unfreeze' });
    expect(refused.status).toBe(409);
    expect((await json(refused)).error).toMatch(/still open/);
    // Events out of order: dp_b's close arriving, then a late copy of its created: it stays closed, the card opens.
    await send('charge.dispute.closed', 'won', 'dp_b');
    await send('charge.dispute.created', 'needs_response', 'dp_b');
    expect(status()).toEqual({ status: 'active' });
    expect(rows(`SELECT dispute_id, state FROM gift_card_disputes ORDER BY dispute_id`)).toEqual([
      { dispute_id: 'dp_1', state: 'closed' }, { dispute_id: 'dp_a', state: 'closed' }, { dispute_id: 'dp_b', state: 'closed' },
    ]);
    // Frozen with no dispute recorded (say, before this was built): the client unfreezes it by hand, recorded with who did it.
    exec(`UPDATE gift_cards SET status = 'frozen' WHERE id = ${c.id}`);
    expect((await post(c.id, { action: 'unfreeze' })).status).toBe(200);
    expect(status()).toEqual({ status: 'active' });
    expect(rows(`SELECT kind, cents, reason, actor FROM gift_card_moves WHERE card_id = ${c.id} AND reason = 'unfrozen by hand'`)).toEqual([
      { kind: 'adjust', cents: 0, reason: 'unfrozen by hand', actor: 'owner@testcandles.example' },
    ]);
    expect((await post(c.id, { action: 'unfreeze' })).status).toBe(409); // not frozen
    expect(await balance(c.id)).toBe(3000);
  });

  it('a dispute Stripe opens already lost closes the card at once, for good; Unfreeze never hands the money back', async () => {
    const c = await bought(18, 3000);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await gc.recordGiftDispute(db(), 'pi_g18', { id: 'dp_x', event: 'created', status: 'lost' });
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${c.id}`)).toEqual([{ status: 'closed' }]);
    expect(await balance(c.id)).toBe(0);
    expect((await post(c.id, { action: 'unfreeze' })).status).toBe(409);
    // Its close, and a won event after, change nothing: lost stays lost.
    await gc.recordGiftDispute(db(), 'pi_g18', { id: 'dp_x', event: 'closed', status: 'won' });
    await gc.recordGiftDispute(db(), 'pi_g18', { id: 'dp_x', event: 'closed', status: 'lost' });
    expect(rows(`SELECT state FROM gift_card_disputes WHERE dispute_id = 'dp_x'`)).toEqual([{ state: 'lost' }]);
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${c.id}`)).toEqual([{ status: 'closed' }]);
    expect(rows(`SELECT COUNT(*) AS n FROM gift_card_moves WHERE card_id = ${c.id} AND reason = 'dispute lost'`)).toEqual([{ n: 1 }]);
  });

  it('races: a close never opens a card while another purchase’s dispute on its money is open; Unfreeze and Replace check inside their own write', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const c = await bought(19, 3000);
    // F1: a second purchase that put money on the same card (as a top-up does), its dispute recorded but not yet applied.
    exec(`INSERT INTO gift_card_purchases (id, kind, status, amount_cents, buyer_email, payment_intent_id, card_id) VALUES (20, 'load', 'paid', 1000, 'a@example.com', 'pi_g20', ${c.id})`);
    exec(`INSERT INTO gift_card_moves (card_id, kind, cents, purchase_id, created_at) VALUES (${c.id}, 'load', 1000, 20, datetime('now', '-2 hours'))`); // its money landed
    await gc.recordGiftDispute(db(), 'pi_g19', { id: 'dp_1', event: 'created', status: 'needs_response' });
    exec(`INSERT INTO gift_card_disputes (dispute_id, purchase_id, state) VALUES ('dp_2', 20, 'open')`);
    await gc.recordGiftDispute(db(), 'pi_g19', { id: 'dp_1', event: 'closed', status: 'won' });
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${c.id}`)).toEqual([{ status: 'frozen' }]);
    // Unfreeze by hand is refused while dp_2 is open (decided inside the UPDATE too).
    expect((await post(c.id, { action: 'unfreeze' })).status).toBe(409);
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${c.id}`)).toEqual([{ status: 'frozen' }]);
    // F3: a dispute recorded but its freeze not applied yet (the card still shows active): Replace is refused.
    const d = await bought(21, 2000);
    exec(`INSERT INTO gift_card_disputes (dispute_id, purchase_id, state) VALUES ('dp_3', 21, 'open')`);
    expect((await post(d.id, { action: 'replace', toEmail: 'sam@example.com' })).status).toBe(409);
    expect(rows(`SELECT status, replaced_by FROM gift_cards WHERE id = ${d.id}`)).toEqual([{ status: 'active', replaced_by: null }]);
    // A card replaced before a dispute arrives: the freeze follows the chain to the card that holds the money now.
    const e = await bought(22, 2000);
    expect((await post(e.id, { action: 'replace', toEmail: 'sam@example.com' })).status).toBe(200);
    const fresh = (rows(`SELECT replaced_by AS r FROM gift_cards WHERE id = ${e.id}`)[0] as { r: number }).r;
    await gc.recordGiftDispute(db(), 'pi_g22', { id: 'dp_4', event: 'created', status: 'needs_response' });
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${fresh}`)).toEqual([{ status: 'frozen' }]);
    expect(await gc.openDisputesOnCard(db(), fresh)).toBe(1);
  });

  it('a database error never opens a card: Unfreeze fails, and the webhook answers 500 so Stripe sends the event again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const c = await bought(23, 3000);
    await gc.recordGiftDispute(db(), 'pi_g23', { id: 'dp_9', event: 'created', status: 'needs_response' });
    exec(`ALTER TABLE gift_card_disputes RENAME TO gift_card_disputes_away`);
    await expect(admin.unfreezeCard(db(), c.id, 'x')).rejects.toThrow();
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${c.id}`)).toEqual([{ status: 'frozen' }]);
    const webhook = await import('@/app/api/stripe/webhook/route');
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
    const body = JSON.stringify({ id: 'evt_x', type: 'charge.dispute.closed', data: { object: { id: 'dp_9', payment_intent: 'pi_g23', status: 'won' } } });
    const t = Math.floor(Date.now() / 1000);
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('whsec_test'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sig = Buffer.from(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${t}.${body}`))).toString('hex');
    const res = await webhook.POST(new Request('http://localhost/api/stripe/webhook', { method: 'POST', headers: { 'stripe-signature': `t=${t},v1=${sig}` }, body }));
    delete process.env.STRIPE_WEBHOOK_SECRET;
    expect(res.status).toBe(500);
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${c.id}`)).toEqual([{ status: 'frozen' }]);
    exec(`ALTER TABLE gift_card_disputes_away RENAME TO gift_card_disputes`);
  });

  it('a dispute Stripe tells of before the card exists: open, the card is issued frozen; lost, none is issued', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    exec(`INSERT INTO gift_card_purchases (id, status, amount_cents, buyer_email, buyer_name, delivery, payment_intent_id) VALUES (24, 'paid', 3000, 'a@example.com', 'A', 'self', 'pi_g24'), (25, 'paid', 3000, 'b@example.com', 'B', 'self', 'pi_g25')`);
    expect(await gc.recordGiftDispute(db(), 'pi_g24', { id: 'dp_o', event: 'created', status: 'needs_response' })).toBe(true);
    expect(await gc.recordGiftDispute(db(), 'pi_g25', { id: 'dp_l', event: 'created', status: 'lost' })).toBe(true);
    const open = await gc.ensureIssued(db(), 24);
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${open}`)).toEqual([{ status: 'frozen' }]);
    expect(await gc.ensureIssued(db(), 25)).toBeNull();
    expect(rows(`SELECT COUNT(*) AS n FROM gift_cards WHERE purchase_id = 25`)).toEqual([{ n: 0 }]);
  });

  it('a closed card opened again by a refund stays frozen while a dispute is open; cash out and adjust re-check inside their write', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const c = await bought(31, 3000);
    const orderId = (await json(await checkout(pickup([{ productId: ornament, qty: 1 }], c.code)))).data!.orderId as number; // $28 card
    await markOrderPaid(db(), orderId);
    expect((await post(c.id, { action: 'cashout' })).status).toBe(200); // the $2 left paid out: closed
    await gc.recordGiftDispute(db(), 'pi_g31', { id: 'dp_c', event: 'created', status: 'needs_response' }); // closed cards aren't frozen
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${c.id}`)).toEqual([{ status: 'closed' }]);
    expect(await refundOrder(db(), orderId, {})).toMatchObject({ ok: true });
    // P1b: the $28 comes back, but the card is frozen, not spendable, while the dispute is open.
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${c.id}`)).toEqual([{ status: 'frozen' }]);
    expect(await balance(c.id)).toBe(2800);
    expect(await gr.cardForCode(db(), c.code)).toBeNull();
    // P7: a dispute recorded (not yet applied as a freeze) stops cash out and adjust inside their own write.
    const d = await bought(32, 3000);
    exec(`INSERT INTO gift_card_disputes (dispute_id, purchase_id, state) VALUES ('dp_d', 32, 'open')`);
    expect((await post(d.id, { action: 'cashout' })).status).toBe(409);
    expect((await post(d.id, { action: 'adjust', cents: 500, reason: 'goodwill' })).status).toBe(409);
    expect(rows(`SELECT kind FROM gift_card_moves WHERE card_id = ${d.id} ORDER BY id`)).toEqual([{ kind: 'issue' }]);
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${d.id}`)).toEqual([{ status: 'active' }]);
    // A frozen card takes no adjustment either.
    exec(`UPDATE gift_cards SET status = 'frozen' WHERE id = ${d.id}`);
    expect((await post(d.id, { action: 'adjust', cents: 500, reason: 'goodwill' })).status).toBe(409);
  });

  it('a dispute recorded while the card is being issued is applied to it; a loss recorded but not applied stops Replace', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    // P4/P4b: the dispute lands between ensureIssued's check and its insert (a trigger on the card's insert).
    exec(`INSERT INTO gift_card_purchases (id, status, amount_cents, buyer_email, buyer_name, delivery, payment_intent_id) VALUES (33, 'paid', 3000, 'a@example.com', 'A', 'self', 'pi_g33'), (34, 'paid', 3000, 'b@example.com', 'B', 'self', 'pi_g34')`);
    exec(`CREATE TRIGGER late_dispute AFTER INSERT ON gift_cards WHEN NEW.purchase_id IN (33, 34) BEGIN
            INSERT INTO gift_card_disputes (dispute_id, purchase_id, state) VALUES ('dp_' || NEW.purchase_id, NEW.purchase_id, CASE NEW.purchase_id WHEN 33 THEN 'open' ELSE 'lost' END); END`);
    const open = await gc.ensureIssued(db(), 33);
    const lost = await gc.ensureIssued(db(), 34);
    exec('DROP TRIGGER late_dispute');
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${open}`)).toEqual([{ status: 'frozen' }]);
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${lost}`)).toEqual([{ status: 'closed' }]);
    expect(await balance(lost!)).toBe(0);
    // P5: a loss recorded but not yet applied stops Replace (so the loss lands on the card that holds the money).
    const c = await bought(35, 3000);
    exec(`INSERT INTO gift_card_disputes (dispute_id, purchase_id, state) VALUES ('dp_35', 35, 'lost')`);
    expect((await post(c.id, { action: 'replace', toEmail: 'sam@example.com' })).status).toBe(409);
    // Replaced before the loss arrives: the loss lands on the new card (marker and all), which a later credit can't reopen.
    const d = await bought(36, 3000);
    const orderId = (await json(await checkout(pickup([{ productId: ornament, qty: 1 }], d.code, 'r@example.com')))).data!.orderId as number;
    await markOrderPaid(db(), orderId);
    expect((await post(d.id, { action: 'replace', toEmail: 'sam@example.com' })).status).toBe(200);
    const fresh = newCardFrom(d.id);
    await gc.recordGiftDispute(db(), 'pi_g36', { id: 'dp_36', event: 'closed', status: 'lost' });
    expect(rows(`SELECT card_id FROM gift_card_moves WHERE purchase_id = 36 AND reason = 'dispute lost'`)).toEqual([{ card_id: fresh }]);
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${fresh}`)).toEqual([{ status: 'closed' }]);
    expect(await refundOrder(db(), orderId, {})).toMatchObject({ ok: true });
    expect(await balance(fresh)).toBe(0);
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${fresh}`)).toEqual([{ status: 'closed' }]);
    // A loss whose close doesn't land (here dropped silently) is an error, so the webhook answers 500 and Stripe retries.
    const e = await bought(37, 3000);
    exec(`CREATE TRIGGER drop_loss BEFORE INSERT ON gift_card_moves WHEN NEW.reason = 'dispute lost' BEGIN SELECT RAISE(IGNORE); END`);
    await expect(gc.recordGiftDispute(db(), 'pi_g37', { id: 'dp_37', event: 'closed', status: 'lost' })).rejects.toThrow(/not recorded/);
    exec('DROP TRIGGER drop_loss');
    await gc.recordGiftDispute(db(), 'pi_g37', { id: 'dp_37', event: 'closed', status: 'lost' }); // Stripe's retry
    expect(await balance(e.id)).toBe(0);
  });

  it('money someone topped up stays theirs: a refund or lost dispute of the purchase takes only its own share, and the card stays open', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    // Bought $50, spent $40, topped up $25 by someone else.
    const spend = (id: number, cents: number) => exec(`INSERT INTO gift_card_moves (card_id, kind, cents, reason) VALUES (${id}, 'adjust', ${-cents}, 'spent')`);
    const a = await bought(41, 5000);
    spend(a.id, 4000);
    toppedUp(a.id, 42, 2500);
    expect(await gc.buyShare(db(), a.id)).toBe(1000);
    // Refund unspent: $10 to the buyer, not $35; the card stays open with the $25.
    expect((await post(a.id, { action: 'refund' })).status).toBe(200);
    expect(stripe.refunds.at(-1)).toMatchObject({ paymentIntentId: 'pi_g41', amountCents: 1000 });
    expect(await balance(a.id)).toBe(2500);
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${a.id}`)).toEqual([{ status: 'active' }]);
    // A full dashboard refund of a purchase all spent, then topped up: the top-up stays, the card stays open.
    const b = await bought(43, 5000);
    spend(b.id, 5000);
    toppedUp(b.id, 44, 2500);
    expect(await gc.recordGiftPurchaseRefund(db(), 'pi_g43', 5000)).toBe(true);
    expect(await balance(b.id)).toBe(2500);
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${b.id}`)).toEqual([{ status: 'active' }]);
    // The top-up's own refund then takes its $25, and only that.
    expect(await gc.recordGiftPurchaseRefund(db(), 'pi_g44', 2500)).toBe(true);
    expect(await balance(b.id)).toBe(0);
    // A lost dispute on the purchase: its own $10 share closes; the $25 top-up stays, the card opens again.
    const c = await bought(45, 5000);
    spend(c.id, 4000);
    toppedUp(c.id, 46, 2500);
    await gc.recordGiftDispute(db(), 'pi_g45', { id: 'dp_45', event: 'created', status: 'needs_response' });
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${c.id}`)).toEqual([{ status: 'frozen' }]);
    await gc.recordGiftDispute(db(), 'pi_g45', { id: 'dp_45', event: 'closed', status: 'lost' });
    expect(await balance(c.id)).toBe(2500);
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${c.id}`)).toEqual([{ status: 'active' }]);
  });

  it('replace, cash out and close wait while a top-up to the card is still being paid', async () => {
    const c = await bought(47, 3000);
    toppedUp(c.id, 48, 2500, 'pending_payment');
    expect((await post(c.id, { action: 'replace', toEmail: 'sam@example.com' })).status).toBe(409);
    expect((await post(c.id, { action: 'cashout' })).status).toBe(409);
    exec(`INSERT INTO gift_card_moves (card_id, kind, cents, reason) VALUES (${c.id}, 'adjust', -3000, 'spent')`);
    expect((await post(c.id, { action: 'close' })).status).toBe(409);
    exec(`UPDATE gift_card_purchases SET status = 'cancelled' WHERE id = 48`);
    expect((await post(c.id, { action: 'close' })).status).toBe(200);
  });

  it('a card is replaced only once money bought onto it in the last hour can be spent', async () => {
    const c = await card(0);
    exec(`INSERT INTO gift_card_purchases (id, status, amount_cents, buyer_email) VALUES (17, 'paid', 3000, 'a@example.com')`);
    exec(`INSERT INTO gift_card_moves (card_id, kind, cents, purchase_id) VALUES (${c.id}, 'issue', 3000, 17)`);
    const r = await post(c.id, { action: 'replace', toEmail: 'sam@example.com' });
    expect(r.status).toBe(409);
    expect((await json(r)).error).toMatch(/last hour/);
    exec(`UPDATE gift_card_moves SET created_at = datetime('now', '-61 minutes') WHERE card_id = ${c.id}`);
    expect((await post(c.id, { action: 'replace', toEmail: 'sam@example.com' })).status).toBe(200);
  });

  it('a buyer part-way through 3-D Secure keeps their hold for a day; Release hold takes Stripe not knowing a payment as gone', async () => {
    const { lookupPaymentIntent, cancelPaymentIntent } = await import('@/lib/stripe');
    const trusted = { lookup: lookupPaymentIntent, cancel: cancelPaymentIntent, account: async () => 'acct_redeem:test' };
    const c = await card(1000);
    const one = (await json(await checkout(pickup([{ productId: ornament, qty: 1 }], c.code)))).data!.orderId as number;
    stripe.status[`pi_${one}`] = 'requires_action';
    exec(`UPDATE gift_card_moves SET created_at = datetime('now', '-3 hours') WHERE order_id = ${one}`);
    expect(await settleHolds(db(), trusted, { cardId: c.id })).toMatchObject({ freed: 0 });
    expect(stripe.cancelled).toEqual([]);
    exec(`UPDATE gift_card_moves SET created_at = datetime('now', '-25 hours') WHERE order_id = ${one}`);
    expect(await settleHolds(db(), trusted, { cardId: c.id })).toMatchObject({ freed: 1 });
    expect(stripe.cancelled).toEqual([`pi_${one}`]);
    // Stripe has no such payment, under a key for another account: the sweep leaves it; Release hold gives it back.
    const d = await card(1000);
    const two = (await json(await checkout(pickup([{ productId: ornament, qty: 1 }], d.code, 'b@example.com')))).data!.orderId as number;
    delete stripe.status[`pi_${two}`];
    exec(`UPDATE gift_card_moves SET created_at = datetime('now', '-3 hours') WHERE order_id = ${two}`);
    expect(await settleHolds(db(), { ...trusted, account: async () => 'acct_redeem:live' }, { cardId: d.id })).toMatchObject({ freed: 0 });
    expect(rows(`SELECT stripe_account FROM orders WHERE id = ${two}`)).toEqual([{ stripe_account: 'acct_redeem:test' }]);
    // Made under an account this key isn't (keys moved): only a person pressing Release hold gives it back.
    exec(`UPDATE orders SET stripe_account = 'acct_old:test' WHERE id = ${two}`);
    expect(await settleHolds(db(), trusted, { cardId: d.id })).toMatchObject({ freed: 0 });
    expect((await post(d.id, { action: 'release' })).status).toBe(200);
    expect(await balance(d.id)).toBe(1000);
  });

  it('release hold: an unpaid order’s hold given back now; a paid one charged; one being paid left alone', async () => {
    const c = await card(1000);
    const one = (await json(await checkout(pickup([{ productId: ornament, qty: 1 }], c.code)))).data!.orderId as number;
    stripe.status[`pi_${one}`] = 'processing';
    const left = await post(c.id, { action: 'release' });
    expect(left.status).toBe(409);
    expect((await json(left)).error).toMatch(/being paid right now/);
    stripe.status[`pi_${one}`] = 'requires_payment_method';
    expect((await json(await post(c.id, { action: 'release' }))).data).toMatchObject({ message: expect.stringMatching(/1 given back/) });
    expect(stripe.cancelled).toEqual([`pi_${one}`]);
    expect(rows(`SELECT status FROM orders WHERE id = ${one}`)).toEqual([{ status: 'cancelled' }]);
    expect(rows(`SELECT kind, actor FROM gift_card_moves WHERE order_id = ${one} AND kind = 'release'`)).toEqual([{ kind: 'release', actor: 'owner@testcandles.example' }]);
    expect(await balance(c.id)).toBe(1000);
    expect((await post(c.id, { action: 'release' })).status).toBe(409); // nothing held
    // Paid, its charge lost: charged.
    const two = (await json(await checkout(pickup([{ productId: ornament, qty: 1 }], c.code, 'b@example.com')))).data!.orderId as number;
    await markOrderPaid(db(), two);
    exec(`DELETE FROM gift_card_moves WHERE order_id = ${two} AND kind = 'charge'`);
    expect((await json(await post(c.id, { action: 'release' }))).data).toMatchObject({ message: expect.stringMatching(/1 paid, so charged/) });
    expect(rows(`SELECT kind FROM gift_card_moves WHERE order_id = ${two} ORDER BY id`)).toEqual([{ kind: 'hold' }, { kind: 'charge' }]);
    expect(await balance(c.id)).toBe(0);
  });

  it('send now: only a card not sent yet; the list shows each card’s balance and what an order holds', async () => {
    const c = await card(1000);
    expect((await post(c.id, { action: 'send' })).status).toBe(409);
    await checkout(pickup([{ productId: ornament, qty: 1 }], (await card(2000)).code));
    const list = await admin.listCards(db());
    expect(list.find((x) => x.id === c.id)).toMatchObject({ balanceCents: 1000, heldCents: 0, sendable: false });
    expect(list[0]).toMatchObject({ issuedCents: 2000, balanceCents: 0, heldCents: 2000 });
  });

  it('search finds a card by its buyer (a replacement too, and after the 90-day cleanup of who it was for), its recipient or its last 4', async () => {
    const c = await bought(31, 2500);
    exec(`UPDATE gift_card_purchases SET buyer_email = 'avery.buyer@example.com' WHERE id = 31`);
    const other = await card(1000);
    expect((await post(c.id, { action: 'replace', toEmail: 'sam.new@example.com' })).status).toBe(200);
    const fresh = newCardFrom(c.id);
    const ids = async (q: string) => (await admin.listCards(db(), { q })).map((x) => x.id).sort((a, b) => a - b);
    expect(await ids('AVERY.BUYER')).toEqual([c.id, fresh].sort((a, b) => a - b));
    expect(await ids('sam.new@')).toEqual([fresh]);
    expect(await ids(other.code.slice(-4).toLowerCase())).toEqual([other.id]);
    expect(await ids('%')).toHaveLength(3); // wildcards are dropped: a lone one is no search at all
    // The cleanup drops who a sent card was for; the buyer stays, so the card is still found.
    exec(`UPDATE gift_cards SET recipient_email = NULL, recipient_name = NULL; UPDATE gift_card_purchases SET recipient_email = NULL, recipient_name = NULL, note = NULL`);
    expect(await ids('avery.buyer')).toEqual([c.id, fresh].sort((a, b) => a - b));
    expect((await admin.listCards(db(), { q: 'avery.buyer' }))[0]).toMatchObject({ buyerEmail: 'avery.buyer@example.com' });
  });
});

describe('the "Gift card" field shows only where a card can be used (owner, 2026-12-13)', () => {
  const CheckoutPage = async () => (await import('@/app/checkout/page')).default;
  // The page's first import is cold (its whole client tree, ~5 s on a busy machine): paid once here, with room, so the
  // first test's 5 s budget is only its own work.
  beforeAll(async () => {
    await CheckoutPage();
  }, 60_000);
  /** The giftCards prop checkout hands its client form. */
  const fieldShown = async () => {
    const el = (await (await CheckoutPage())({ searchParams: Promise.resolve({}) })) as { props: { children: { props: { giftCards: boolean } } } };
    return el.props.children.props.giftCards;
  };
  const check = (code: string) =>
    previewRoute.POST(new Request('http://localhost/api/checkout/gift-card', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost', 'content-length': '64' }, body: JSON.stringify({ code }) }));
  const switchOn = () => exec('UPDATE gift_card_settings SET enabled = 1 WHERE id = 1');

  it('switched off and no cards: hidden, and the field\'s check answers 404', async () => {
    expect(await gr.giftCardsUsable(db())).toBe(false);
    expect(await fieldShown()).toBe(false);
    const r = await check('AAAAA-AAAAA-AAAAA-AAAAA');
    expect(r.status).toBe(404);
    expect((await json(r)).error).toBe('Not found');
  });

  it('switched on: shown, even before any card is sold, and the check looks the code up', async () => {
    switchOn();
    expect(await gr.giftCardsUsable(db())).toBe(true);
    expect(await fieldShown()).toBe(true);
    const r = await check('AAAAA-AAAAA-AAAAA-AAAAA');
    expect(r.status).toBe(404);
    expect((await json(r)).error).not.toBe('Not found');
  });

  it('switched off but a card still has money on it: shown, and that card checks out', async () => {
    const c = await card(2000);
    expect(await gr.giftCardsUsable(db())).toBe(true);
    expect(await fieldShown()).toBe(true);
    const r = await check(c.code);
    expect(r.status).toBe(200);
    expect((await json(r)).data).toMatchObject({ balanceCents: 2000 });
  });

  it('switched off: money an open order holds still counts; a spent, closed, replaced or frozen card doesn\'t', async () => {
    const c = await card(2000);
    exec(`INSERT INTO gift_card_moves (card_id, kind, cents, order_id) VALUES (${c.id}, 'hold', -2000, 901)`);
    expect(await gr.giftCardsUsable(db())).toBe(true);
    exec(`INSERT INTO gift_card_moves (card_id, kind, cents, order_id) VALUES (${c.id}, 'charge', 0, 901)`);
    expect(await gr.giftCardsUsable(db())).toBe(false);
    expect(await fieldShown()).toBe(false);
    for (const status of ['closed', 'replaced', 'frozen']) {
      const m = await card(1500);
      exec(`UPDATE gift_cards SET status = '${status}' WHERE id = ${m.id}`);
      expect(await gr.giftCardsUsable(db()), status).toBe(false);
    }
    const back = await card(500);
    expect(await gr.giftCardsUsable(db())).toBe(true);
    exec(`UPDATE gift_cards SET status = 'frozen' WHERE id = ${back.id}`);
    exec(`UPDATE gift_cards SET status = 'active' WHERE id = ${back.id}`);
    expect(await gr.giftCardsUsable(db())).toBe(true);
  });

  it('switched off: a promotional card past its last day (by the site\'s date) doesn\'t count; on its last day it does', async () => {
    const promo = await card(2000, 'promo');
    exec(`UPDATE gift_cards SET expires_at = '2026-12-12' WHERE id = ${promo.id}`);
    expect(await gr.giftCardsUsable(db(), '2026-12-12')).toBe(true);
    expect(await gr.giftCardsUsable(db(), '2026-12-13')).toBe(false);
    exec(`UPDATE gift_cards SET expires_at = '2000-01-01' WHERE id = ${promo.id}`);
    expect(await gr.giftCardsUsable(db())).toBe(false);
    expect(await fieldShown()).toBe(false);
    expect((await check(promo.code)).status).toBe(404);
    exec(`UPDATE gift_cards SET expires_at = NULL WHERE id = ${promo.id}`);
    expect(await gr.giftCardsUsable(db())).toBe(true);
    // Switched on, an expired card still finds the field, and the check says it expired.
    exec(`UPDATE gift_cards SET expires_at = '2000-01-01' WHERE id = ${promo.id}`);
    switchOn();
    const r = await check(promo.code);
    expect(r.status).toBe(422);
    expect((await json(r)).error).toMatch(/expired on 2000-01-01/);
  });

  it('a read error hides it (and logs it), and the check answers 404', async () => {
    switchOn();
    await card(2000);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = { prepare: () => { throw new Error('D1 down'); } } as unknown as D1Database;
    expect(await gr.giftCardsUsable(broken)).toBe(false);
    const failing = { prepare: () => ({ bind: () => ({ first: async () => { throw new Error('D1 down'); } }) }) } as unknown as D1Database;
    expect(await gr.giftCardsUsable(failing)).toBe(false);
    expect(log).toHaveBeenCalledTimes(2);
    expect(String(log.mock.calls[0][0])).toMatch(/gift card field is hidden/);
  });

  it('never on a site without a shop, even switched on with a card', async () => {
    switchOn();
    await card(2000);
    setSiteKey('testclub');
    expect(await gr.giftCardsUsable(db())).toBe(false);
    expect((await check('AAAAA-AAAAA-AAAAA-AAAAA')).status).toBe(404);
  });
});

describe('the rest of the site', () => {
  it('the showcase serves none of it', () => {
    for (const p of ['/admin/gift-cards', '/api/admin/gift-cards/1', '/api/checkout/gift-card']) expect(showcaseAllows(p), p).toBe(false);
  });
});
