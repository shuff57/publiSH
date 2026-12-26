// Customer tools 6, gift cards PR C (migration 0116): gift cards on class bookings, topping up a card, the printable
// card in the email, and promotional cards that expire with the date in capitals on their front (California Civil Code
// 1749.5(e)(1); 12 CFR 1005.20(a)(4)(iii)). Made-up sites only (helpers/test-sites.ts).
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let sqlite: DatabaseSync;
let session: unknown = null;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));
type Mail = { to: string; subject: string; text: string; html: string; kind: string };
const mails = vi.hoisted(() => [] as Mail[]);
const canMail = vi.hoisted(() => ({ on: true }));
vi.mock('@/lib/email/transport', async (orig) => ({
  ...(await orig<typeof import('@/lib/email/transport')>()),
  canSendEmail: () => canMail.on,
  sendEmail: async (m: Mail) => (mails.push(m), { success: true, error: null }),
}));
const stripe = vi.hoisted(() => ({
  intents: [] as { amountCents: number; metadata?: Record<string, string> }[],
  status: {} as Record<string, string>,
  refunds: [] as { paymentIntentId: string; amountCents: number }[],
}));
vi.mock('@/lib/stripe', async (orig) => ({
  ...(await orig<typeof import('@/lib/stripe')>()),
  hasStripeKeys: () => true,
  stripeAccount: async () => 'acct_extras:test',
  createPaymentIntent: async (p: { amountCents: number; metadata?: Record<string, string> }) => {
    stripe.intents.push(p);
    const id = `pi_${stripe.intents.length}`;
    stripe.status[id] = 'requires_payment_method';
    return { id, client_secret: `cs_${id}`, amount: p.amountCents, currency: 'usd', status: 'requires_payment_method', metadata: p.metadata ?? {} };
  },
  retrievePaymentIntent: async (id: string) => (stripe.status[id] ? { id, status: stripe.status[id], metadata: {} } : null),
  lookupPaymentIntent: async (id: string) => (stripe.status[id] ? { id, status: stripe.status[id], metadata: {} } : 'missing'),
  cancelPaymentIntent: async (id: string) => {
    stripe.status[id] = 'canceled';
    return true;
  },
  createRefund: async (p: { paymentIntentId: string; amountCents: number }) => (stripe.refunds.push(p), { id: 're_x', status: 'succeeded', amount: p.amountCents }),
}));
vi.mock('@/lib/tax', async (orig) => ({
  ...(await orig<typeof import('@/lib/tax')>()),
  calculateTax: async () => ({ taxCents: 0, calculationId: 'taxcalc_1' }),
  recordBookingTax: async () => 'taxtx_b',
  reverseBookingTax: async () => {},
}));

const gc = await import('@/lib/gift-cards');
const gr = await import('@/lib/gift-redeem');
const cl = await import('@/lib/classes');
const pay = await import('@/lib/class-payments');
const { setSiteKey } = await import('@/lib/site');
const { SITES } = await import('@/lib/sites');
const { saveMenu, savePiece } = await import('@/lib/catalog');
const { sweepGiftHolds } = await import('@/lib/gift-hold-sweep');
const { promoFront, PROMO_FONT_PX } = await import('@/lib/email/templates/gift-card');
const bookRoute = await import('@/app/api/classes/book/route');
const loadRoute = await import('@/app/api/gift-cards/load/route');
const adminRoute = await import('@/app/api/admin/gift-cards/route');
const cardRoute = await import('@/app/api/admin/gift-cards/[id]/route');
const sessionRoute = await import('@/app/api/checkout/session/route');
const testSite = SITES['testcandles' as keyof typeof SITES] as { classes?: boolean };

const SECRET = 'test-auth-secret-'.padEnd(48, 'x');
const BASE = 'https://testcandles.example';
const TZ = 'America/Los_Angeles';
const db = () => d1(sqlite);
const exec = (sql: string) => sqlite.exec(sql);
const rows = <T = Record<string, unknown>>(sql: string) => sqlite.prepare(sql).all() as T[];

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  setSiteKey('testcandles');
  testSite.classes = true;
  process.env.AUTH_SECRET = SECRET;
  process.env.NEXT_PUBLIC_SITE_URL = BASE;
  process.env.STRIPE_SECRET_KEY = 'sk_test_extras';
  // Selling (a top-up too) needs the daily job; spending never does.
  process.env.GIFT_CARDS_DAILY = '1';
  session = null;
  mails.length = 0;
  stripe.intents.length = 0;
  stripe.status = {};
  stripe.refunds.length = 0;
  exec('UPDATE shop_settings SET live = 1');
  exec(`UPDATE gift_card_settings SET enabled = 1, amounts = '[2500,5000]', other_min_cents = 1000, other_max_cents = 30000 WHERE id = 1`);
});
afterEach(() => {
  vi.unstubAllEnvs();
  testSite.classes = undefined;
  setSiteKey(undefined);
  for (const k of ['AUTH_SECRET', 'NEXT_PUBLIC_SITE_URL', 'STRIPE_SECRET_KEY', 'GIFT_CARDS_DAILY']) delete process.env[k];
  vi.restoreAllMocks();
});

/**
 * A real bought card: a paid purchase (Stripe payment pi_b<id>), its card, and its issue move tied to the purchase,
 * bought two hours ago (so it can be spent). Its code and id, and the purchase's id.
 */
async function boughtCard(cents: number) {
  const pid = Number(rows<{ id: number }>(`INSERT INTO gift_card_purchases (status, amount_cents, buyer_email, buyer_name, delivery, paid_at) VALUES ('paid', ${cents}, 'buyer@example.com', 'B', 'self', datetime('now', '-2 hours')) RETURNING id`)[0].id);
  exec(`UPDATE gift_card_purchases SET payment_intent_id = 'pi_b${pid}' WHERE id = ${pid}`);
  const c = await card(cents);
  exec(`UPDATE gift_cards SET purchase_id = ${pid} WHERE id = ${c.id}; UPDATE gift_card_purchases SET card_id = ${c.id} WHERE id = ${pid};
        UPDATE gift_card_moves SET purchase_id = ${pid}, created_at = datetime('now', '-2 hours') WHERE card_id = ${c.id} AND kind = 'issue'`);
  return { ...c, purchaseId: pid };
}
const spend = (cardId: number, cents: number) => exec(`INSERT INTO gift_card_moves (card_id, kind, cents, reason) VALUES (${cardId}, 'adjust', ${-cents}, 'spent')`);
const adminPost = (cid: number, body: object) => cardRoute.POST(req(`/api/admin/gift-cards/${cid}`, body), { params: Promise.resolve({ id: String(cid) }) });

/** A card straight in the ledger: its code and id. */
async function card(cents: number, kind: 'purchased' | 'promo' = 'purchased', expiresAt: string | null = null) {
  const code = gc.newCode();
  const id = Number(
    (sqlite.prepare(`INSERT INTO gift_cards (code_hash, last4, kind, recipient_email, expires_at) VALUES (?, ?, ?, 'sam@example.com', ?) RETURNING id`).all(await gc.codeHash(code), code.slice(-4), kind, expiresAt)[0] as { id: number }).id
  );
  exec(`INSERT INTO gift_card_moves (card_id, kind, cents) VALUES (${id}, 'issue', ${cents})`);
  return { id, code: gc.formatCode(code) };
}
const balance = (id: number) => gc.cardBalance(db(), id);
const req = (url: string, body: object, over: Record<string, string> = {}) => {
  const text = JSON.stringify(body);
  return new Request(`http://localhost${url}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost', 'content-length': String(text.length), 'cf-connecting-ip': `198.51.100.${Math.floor(Math.random() * 200)}`, ...over }, body: text });
};
const json = async (r: Response) => (await r.json()) as { success: boolean; data?: Record<string, unknown>; error?: string };
const plusDays = (n: number) => {
  const d = new Date(`${gc.siteToday()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

async function onlineClass() {
  const r = await cl.saveClass(db(), { name: 'Wheel class', price: '45', seats: 4, pay: 'online' }, { isImage: () => true, canPayOnline: true });
  if (!r.ok) throw new Error(r.error);
  const start = `${plusDays(10)}T10:00`;
  const d = await cl.addDate(db(), r.id, { start, end: start.replace(/T10/, 'T12') }, TZ, new Date());
  if (!d.ok) throw new Error(d.error);
  return { id: r.id, dateId: d.id };
}
const bookBody = (c: { id: number; dateId: number }, giftCode?: string, email = 'pat@example.com') => ({ classId: c.id, dateId: c.dateId, seats: 1, name: 'Pat', email, ...(giftCode ? { giftCode } : {}) });

describe('class bookings', () => {
  it('a card paying it all: booked at once, no Stripe, the hold a sale, the confirmation says the card paid', async () => {
    const c = await onlineClass();
    const g = await card(10000);
    const r = await json(await bookRoute.POST(req('/api/classes/book', bookBody(c, g.code))));
    expect(r.data).toMatchObject({ status: 'booked', paidByGiftCard: true, giftCents: 4500 });
    expect(stripe.intents).toEqual([]);
    expect(rows('SELECT status FROM bookings')).toEqual([{ status: 'booked' }]);
    expect(rows('SELECT kind, cents FROM gift_card_moves WHERE booking_id IS NOT NULL ORDER BY id')).toEqual([{ kind: 'hold', cents: -4500 }, { kind: 'charge', cents: 0 }]);
    expect(await balance(g.id)).toBe(5500);
    expect(mails.find((m) => m.kind === 'booking_confirmation')!.text).toContain('$45.00 of it by gift card');
    // The booking's own page says how it was paid and where a cancel's money goes.
    const token = String(r.data!.token);
    const { default: BookingPage } = await import('@/app/booking/[token]/page');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const page = renderToStaticMarkup(await BookingPage({ params: Promise.resolve({ token }), searchParams: Promise.resolve({}) }));
    expect(page).toContain(`paid by gift card (••${g.code.slice(-4)})`);
    expect(page).toContain('goes back to your gift card');
    expect(page).not.toContain('paid online');
    // Cancelling asks first: the button is inside a part that opens, and says what it does.
    expect(page).toMatch(/<details[^>]*><summary>Can’t come\? Cancel my booking<\/summary>[\s\S]*Yes, cancel my booking[\s\S]*<\/details>/);
  });

  it('after a cancel the page says an email went, only when one could go', async () => {
    const { POST } = await import('@/app/api/booking/[token]/cancel/route');
    const { default: BookingPage } = await import('@/app/booking/[token]/page');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const c = await onlineClass();
    for (const on of [true, false]) {
      canMail.on = on;
      const g = await card(10000);
      const token = String((await json(await bookRoute.POST(req('/api/classes/book', bookBody(c, g.code))))).data!.token);
      const res = await POST(new Request(`http://localhost/api/booking/${token}/cancel`, { method: 'POST' }), { params: Promise.resolve({ token }) });
      const asked = new URL(res.headers.get('location')!, 'http://localhost').searchParams;
      expect(asked.get('cancelled')).toBe('1');
      expect(asked.has('mailed')).toBe(on);
      const page = renderToStaticMarkup(await BookingPage({ params: Promise.resolve({ token }), searchParams: Promise.resolve(Object.fromEntries(asked)) }));
      expect(page.includes('We sent an email to pat@example.com.')).toBe(on);
    }
    canMail.on = true;
  });

  it('a card paying part: Stripe takes the rest; paid, the hold is a sale; cancelled unpaid, it comes back', async () => {
    const c = await onlineClass();
    const g = await card(2000);
    const r = await json(await bookRoute.POST(req('/api/classes/book', bookBody(c, g.code))));
    expect(r.data).toMatchObject({ status: 'pending_payment', giftCents: 2000, totalCents: 4500 });
    expect(stripe.intents).toEqual([expect.objectContaining({ amountCents: 2500 })]);
    expect(await balance(g.id)).toBe(0);
    const id = Number(rows<{ id: number }>('SELECT id FROM bookings')[0].id);
    expect(await pay.cancelPendingBooking(db(), id)).toBe(true);
    expect(await balance(g.id)).toBe(2000);
    // A second booking, paid: the hold becomes a sale.
    const booked = await json(await bookRoute.POST(req('/api/classes/book', bookBody(c, g.code, 'kim@example.com'))));
    const second = Number(rows<{ id: number }>('SELECT max(id) AS id FROM bookings')[0].id);
    expect(await pay.markBookingPaid(db(), second)).not.toBeNull();
    expect(rows(`SELECT kind FROM gift_card_moves WHERE booking_id = ${second} ORDER BY id`)).toEqual([{ kind: 'hold' }, { kind: 'charge' }]);
    // Its page names both parts, and where each goes back on a cancel.
    const token = String(booked.data!.token);
    const { default: BookingPage } = await import('@/app/booking/[token]/page');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const page = renderToStaticMarkup(await BookingPage({ params: Promise.resolve({ token }), searchParams: Promise.resolve({}) }));
    expect(page).toContain(`paid online: $20.00 by gift card (••${g.code.slice(-4)}), $25.00 by bank card`);
    expect(page).toContain('$20.00 to your gift card and $25.00 to your bank card');
  });

  it('cancelled with a refund: the card part back on the card, the rest through Stripe', async () => {
    const c = await onlineClass();
    const g = await card(2000);
    await bookRoute.POST(req('/api/classes/book', bookBody(c, g.code)));
    const id = Number(rows<{ id: number }>('SELECT id FROM bookings')[0].id);
    exec(`UPDATE bookings SET payment_intent_id = 'pi_1' WHERE id = ${id}`);
    await pay.markBookingPaid(db(), id);
    const b = (await cl.bookingById(db(), id))!;
    expect(await pay.cancelWithRefund(db(), b, { wasPaid: true, byOwner: true })).toEqual({ refunded: 4500, failed: false });
    expect(stripe.refunds).toEqual([expect.objectContaining({ paymentIntentId: 'pi_1', amountCents: 2500 })]);
    expect(await balance(g.id)).toBe(2000);
    // Again: nothing more.
    expect(await pay.cancelWithRefund(db(), b, { wasPaid: true, byOwner: true })).toEqual({ refunded: 0, failed: false });
    expect(await balance(g.id)).toBe(2000);
  });

  it('a booking the card paid wholly refunds to the card alone; a booking never paid gives its hold back', async () => {
    const c = await onlineClass();
    const g = await card(9000);
    await bookRoute.POST(req('/api/classes/book', bookBody(c, g.code)));
    const id = Number(rows<{ id: number }>('SELECT id FROM bookings')[0].id);
    expect(await pay.cancelWithRefund(db(), (await cl.bookingById(db(), id))!, { wasPaid: true, byOwner: true })).toEqual({ refunded: 4500, failed: false });
    expect(stripe.refunds).toEqual([]);
    expect(await balance(g.id)).toBe(9000);
    const h = await card(2000);
    await bookRoute.POST(req('/api/classes/book', bookBody(c, h.code, 'kim@example.com')));
    const unpaid = Number(rows<{ id: number }>('SELECT max(id) AS id FROM bookings')[0].id);
    await pay.cancelWithRefund(db(), (await cl.bookingById(db(), unpaid))!, { wasPaid: false, byOwner: true });
    expect(await balance(h.id)).toBe(2000);
  });

  it('a card held by a booking left unpaid for two hours is settled: the booking cancelled, the card given back', async () => {
    const c = await onlineClass();
    const g = await card(2000);
    await bookRoute.POST(req('/api/classes/book', bookBody(c, g.code)));
    exec(`UPDATE gift_card_moves SET created_at = datetime('now', '-3 hours') WHERE kind = 'hold'`);
    const { lookupPaymentIntent, cancelPaymentIntent } = await import('@/lib/stripe');
    expect(await sweepGiftHolds(db(), { lookup: lookupPaymentIntent, cancel: cancelPaymentIntent, account: async () => 'acct_extras:test' })).toMatchObject({ bookings: 1, freed: 1 });
    expect(rows('SELECT status FROM bookings')).toEqual([{ status: 'cancelled' }]);
    expect(await balance(g.id)).toBe(2000);
  });

  it('an expired promotional card books nothing, and says so with its date', async () => {
    const c = await onlineClass();
    const p = await card(9000, 'promo', plusDays(-1));
    const r = await bookRoute.POST(req('/api/classes/book', bookBody(c, p.code)));
    expect(r.status).toBe(422);
    expect((await json(r)).error).toBe(`This promotional gift card expired on ${plusDays(-1)}.`);
    expect(rows('SELECT COUNT(*) AS n FROM bookings')).toEqual([{ n: 0 }]);
  });

  it('a card bought in the last hour says so at booking, as at checkout', async () => {
    const c = await onlineClass();
    const g = await card(0);
    exec(`INSERT INTO gift_card_purchases (id, status, amount_cents, buyer_email) VALUES (90, 'paid', 9000, 'a@example.com')`);
    exec(`INSERT INTO gift_card_moves (card_id, kind, cents, purchase_id) VALUES (${g.id}, 'issue', 9000, 90)`);
    const r = await bookRoute.POST(req('/api/classes/book', bookBody(c, g.code)));
    expect(r.status).toBe(422);
    expect((await json(r)).error).toMatch(/an hour after it was bought/);
  });

  it('a paid booking whose card part still shows held (its charge failed to land) refunds that part to the card', async () => {
    const c = await onlineClass();
    const g = await card(2000);
    await bookRoute.POST(req('/api/classes/book', bookBody(c, g.code))); // $20 card, $25 Stripe
    const id = Number(rows<{ id: number }>('SELECT id FROM bookings')[0].id);
    exec(`UPDATE bookings SET payment_intent_id = 'pi_1' WHERE id = ${id}`);
    await pay.markBookingPaid(db(), id);
    exec(`DELETE FROM gift_card_moves WHERE booking_id = ${id} AND kind = 'charge'`);
    expect(await pay.cancelWithRefund(db(), (await cl.bookingById(db(), id))!, { wasPaid: true, byOwner: true })).toEqual({ refunded: 4500, failed: false });
    expect(stripe.refunds).toEqual([expect.objectContaining({ amountCents: 2500 })]);
    expect(await balance(g.id)).toBe(2000);
  });

  it('an unknown code books nothing', async () => {
    const c = await onlineClass();
    expect((await bookRoute.POST(req('/api/classes/book', bookBody(c, 'AAAAA-AAAAA-AAAAA-AAAAA')))).status).toBe(422);
    expect(rows('SELECT COUNT(*) AS n FROM bookings')).toEqual([{ n: 0 }]);
  });
});

describe('the class page\'s "Gift card" field (lib/gift-redeem.ts giftCardsUsable)', () => {
  // The page's first import is cold (its whole client tree, seconds on a busy machine): paid once here, with room, so
  // the first test's 5 s budget is only its own work.
  beforeAll(async () => {
    await import('@/app/classes/[slug]/page');
  }, 60_000);
  /** The giftCards prop the real class page hands its booking form. */
  async function fieldShown(classId: number) {
    const slug = (sqlite.prepare('SELECT slug FROM classes WHERE id = ?').all(classId)[0] as { slug: string }).slug;
    const ClassPage = (await import('@/app/classes/[slug]/page')).default;
    const page = await ClassPage({ params: Promise.resolve({ slug }), searchParams: Promise.resolve({}) });
    const found: boolean[] = [];
    const walk = (n: unknown): void => {
      if (Array.isArray(n)) return n.forEach(walk);
      if (!n || typeof n !== 'object') return;
      const props = (n as { props?: Record<string, unknown> }).props;
      if (!props) return;
      if ('giftCards' in props) found.push(props.giftCards as boolean);
      walk(props.children);
    };
    walk(page);
    expect(found).toHaveLength(1);
    return found[0];
  }
  // This file switches gift cards on for every test; these start switched off.
  beforeEach(() => sqlite.exec('UPDATE gift_card_settings SET enabled = 0 WHERE id = 1'));

  it('hidden while switched off with no card, shown once a card has money or the switch is on', async () => {
    const c = await onlineClass();
    expect(await fieldShown(c.id)).toBe(false);
    const g = await card(2000);
    expect(await fieldShown(c.id)).toBe(true);
    sqlite.exec(`UPDATE gift_cards SET status = 'closed' WHERE id = ${g.id}`);
    expect(await fieldShown(c.id)).toBe(false);
    sqlite.exec('UPDATE gift_card_settings SET enabled = 1 WHERE id = 1');
    expect(await fieldShown(c.id)).toBe(true);
  });

  it('switched off, an expired promotional card doesn\'t show it', async () => {
    const c = await onlineClass();
    await card(2000, 'promo', '2000-01-01');
    expect(await fieldShown(c.id)).toBe(false);
  });
});

describe('topping up a card', () => {
  const load = (body: object) => loadRoute.POST(req('/api/gift-cards/load', body));
  const top = (code: string, over: object = {}) => ({ code, amountCents: 2500, buyerName: 'Avery', buyerEmail: 'avery@example.com', ...over });

  it('adds the amount once it’s paid, by the card’s code; the buyer gets a receipt with the new balance', async () => {
    const g = await card(1000);
    const r = await json(await load(top(g.code.toLowerCase())));
    expect(r.data).toMatchObject({ amountCents: 2500, last4: g.code.slice(-4), clientSecret: expect.stringMatching(/^cs_/) });
    expect(stripe.intents).toEqual([expect.objectContaining({ amountCents: 2500, metadata: { giftPurchaseId: String(r.data!.purchaseId) } })]);
    expect(await balance(g.id)).toBe(1000);
    // Saved with the Stripe account and mode it was made in (lib/gift-start.ts savePurchasePayment).
    expect(rows(`SELECT kind, card_id, stripe_account FROM gift_card_purchases`)).toEqual([{ kind: 'load', card_id: g.id, stripe_account: 'acct_extras:test' }]);
    const { sendGiftMail } = await import('@/lib/gift-card-send');
    expect(await gc.markGiftPurchasePaid(db(), r.data!.purchaseId as number, sendGiftMail, { base: BASE })).toBe(true);
    expect(await balance(g.id)).toBe(3500);
    // Again (a retried webhook): once.
    await gc.markGiftPurchasePaid(db(), r.data!.purchaseId as number, sendGiftMail, { base: BASE });
    expect(await balance(g.id)).toBe(3500);
    expect(rows('SELECT COUNT(*) AS n FROM gift_cards')).toEqual([{ n: 1 }]);
    const receipt = mails.find((m) => m.kind === 'gift_card_receipt')!;
    expect(receipt.text).toContain('Its balance is now $35.00');
    // Bought cards never expire, top-ups included.
    expect(rows('SELECT expires_at FROM gift_cards')).toEqual([{ expires_at: null }]);
  });

  it('the same amounts and limits as buying; never a promotional card; an unknown code is refused', async () => {
    const g = await card(1000);
    expect((await load(top(g.code, { amountCents: 999 }))).status).toBe(400);
    expect((await load(top('AAAAA-AAAAA-AAAAA-AAAAA'))).status).toBe(404);
    const p = await card(1000, 'promo', plusDays(30));
    expect((await load(top(p.code))).status).toBe(409);
    exec(`UPDATE gift_card_settings SET daily_cap_cents = 2000`);
    expect((await load(top(g.code))).status).toBe(429);
  });

  it('a top-up refunded in the Stripe dashboard closes what it added (not the whole card)', async () => {
    const g = await card(1000);
    const r = await json(await load(top(g.code)));
    const { sendGiftMail } = await import('@/lib/gift-card-send');
    await gc.markGiftPurchasePaid(db(), r.data!.purchaseId as number, sendGiftMail, { base: BASE });
    exec(`UPDATE gift_card_purchases SET payment_intent_id = 'pi_top' WHERE id = ${r.data!.purchaseId}`);
    expect(await gc.recordGiftPurchaseRefund(db(), 'pi_top', 2500)).toBe(true);
    expect(await balance(g.id)).toBe(1000);
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${g.id}`)).toEqual([{ status: 'active' }]);
  });

  /** Tops up card `g` by $25 and pays it; returns the purchase id (its payment pi_top<id>). */
  async function toppedUp(g: { code: string }) {
    const r = await json(await load(top(g.code)));
    const id = r.data!.purchaseId as number;
    const { sendGiftMail } = await import('@/lib/gift-card-send');
    await gc.markGiftPurchasePaid(db(), id, sendGiftMail, { base: BASE });
    exec(`UPDATE gift_card_purchases SET payment_intent_id = 'pi_top${id}' WHERE id = ${id}`);
    return id;
  }

  it('on a real bought card: Refund unspent, a dashboard refund and a lost dispute of the purchase never take the top-up', async () => {
    session = { user: { id: '1', role: 'admin', email: 'owner@testcandles.example' } };
    vi.spyOn(console, 'error').mockImplementation(() => {});
    // Bought $50, spent $40, topped up $25 by someone: Refund sends the buyer $10 (not $35), and the card keeps the $25.
    const a = await boughtCard(5000);
    spend(a.id, 4000);
    await toppedUp(a);
    expect((await adminPost(a.id, { action: 'refund' })).status).toBe(200);
    expect(stripe.refunds.at(-1)).toMatchObject({ paymentIntentId: `pi_b${a.purchaseId}`, amountCents: 1000 });
    expect(await balance(a.id)).toBe(2500);
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${a.id}`)).toEqual([{ status: 'active' }]);
    // Bought $50, all spent, topped up $25: a full dashboard refund of the purchase leaves the $25 and the card open.
    const b = await boughtCard(5000);
    spend(b.id, 5000);
    await toppedUp(b);
    expect(await gc.recordGiftPurchaseRefund(db(), `pi_b${b.purchaseId}`, 5000)).toBe(true);
    expect(await balance(b.id)).toBe(2500);
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${b.id}`)).toEqual([{ status: 'active' }]);
    // A lost dispute on the purchase: only its own $10 goes.
    const c = await boughtCard(5000);
    spend(c.id, 4000);
    await toppedUp(c);
    await gc.recordGiftDispute(db(), `pi_b${c.purchaseId}`, { id: 'dp_bc', event: 'closed', status: 'lost' });
    expect(await balance(c.id)).toBe(2500);
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${c.id}`)).toEqual([{ status: 'active' }]);
  });

  it('a top-up being paid: replace, cash out and close wait; paid after the card was replaced or closed, its money still lands where the card is now', async () => {
    session = { user: { id: '1', role: 'admin', email: 'owner@testcandles.example' } };
    const { sendGiftMail } = await import('@/lib/gift-card-send');
    const g = await boughtCard(3000);
    const r = await json(await load(top(g.code)));
    const pending = r.data!.purchaseId as number;
    expect((await adminPost(g.id, { action: 'replace', toEmail: 'sam@example.com' })).status).toBe(409);
    expect((await adminPost(g.id, { action: 'cashout' })).status).toBe(409);
    // Replaced anyway (say, in the moment between): the top-up, paid after, lands on the new card.
    const fresh = await card(0);
    exec(`UPDATE gift_cards SET status = 'replaced', replaced_by = ${fresh.id} WHERE id = ${g.id}`);
    expect(await gc.markGiftPurchasePaid(db(), pending, sendGiftMail, { base: BASE })).toBe(true);
    expect(rows(`SELECT card_id FROM gift_card_moves WHERE purchase_id = ${pending} AND kind = 'load'`)).toEqual([{ card_id: fresh.id }]);
    // Closed meanwhile: the top-up opens it again to hold the money.
    const h = await boughtCard(1000);
    const r2 = await json(await load(top(h.code)));
    exec(`UPDATE gift_cards SET status = 'closed' WHERE id = ${h.id}`);
    await gc.markGiftPurchasePaid(db(), r2.data!.purchaseId as number, sendGiftMail, { base: BASE });
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${h.id}`)).toEqual([{ status: 'active' }]);
    expect(await balance(h.id)).toBe(3500);
    // A top-up stopped before it was paid never lands, however its paid mark is attempted.
    const k = await boughtCard(1000);
    const r3 = await json(await load(top(k.code)));
    await gc.cancelGiftPurchase(db(), r3.data!.purchaseId as number);
    expect(await gc.markGiftPurchasePaid(db(), r3.data!.purchaseId as number, sendGiftMail, { base: BASE })).toBe(false);
    expect(await balance(k.id)).toBe(1000);
  });

  it('a top-up cancelled before it landed (then paid anyway) never touches the holder’s money: no refund, no freeze, no loss', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { sendGiftMail } = await import('@/lib/gift-card-send');
    const g = await boughtCard(5000);
    const pid = (await json(await load(top(g.code)))).data!.purchaseId as number;
    await gc.cancelGiftPurchase(db(), pid);
    exec(`UPDATE gift_card_purchases SET payment_intent_id = 'pi_late${pid}' WHERE id = ${pid}`);
    expect(await gc.markGiftPurchasePaid(db(), pid, sendGiftMail, { base: BASE })).toBe(false); // never lands
    // The owner refunds it in Stripe (the webhook log says to): nothing comes off the card.
    expect(await gc.recordGiftPurchaseRefund(db(), `pi_late${pid}`, 2500)).toBe(true);
    expect(await balance(g.id)).toBe(5000);
    // A dispute on it doesn't freeze the holder's card, and losing it takes nothing.
    await gc.recordGiftDispute(db(), `pi_late${pid}`, { id: 'dp_late', event: 'created', status: 'needs_response' });
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${g.id}`)).toEqual([{ status: 'active' }]);
    await gc.recordGiftDispute(db(), `pi_late${pid}`, { id: 'dp_late', event: 'closed', status: 'lost' });
    expect(await balance(g.id)).toBe(5000);
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${g.id}`)).toEqual([{ status: 'active' }]);
    // Nor does it stop Replace.
    session = { user: { id: '1', role: 'admin', email: 'owner@testcandles.example' } };
    expect((await adminPost(g.id, { action: 'replace', toEmail: 'sam@example.com' })).status).toBe(200);
  });

  it('money coming back after the purchase went back to its buyer is closed off, whatever the card’s state; top-ups are kept', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { sendGiftMail } = await import('@/lib/gift-card-send');
    const c = await onlineClass();
    // EDGE: bought $50, a $45 class paid with it, topped up $25, the purchase's dispute lost; the class cancelled with a refund.
    const a = await boughtCard(5000);
    await bookRoute.POST(req('/api/classes/book', bookBody(c, a.code)));
    const bookingA = Number(rows<{ id: number }>('SELECT max(id) AS id FROM bookings')[0].id);
    await toppedUp(a);
    exec(`UPDATE gift_card_moves SET created_at = datetime('now', '-2 hours') WHERE kind = 'load'`);
    await gc.recordGiftDispute(db(), `pi_b${a.purchaseId}`, { id: 'dp_ea', event: 'closed', status: 'lost' });
    expect(await balance(a.id)).toBe(2500);
    await pay.cancelWithRefund(db(), (await cl.bookingById(db(), bookingA))!, { wasPaid: true, byOwner: true });
    expect(await balance(a.id)).toBe(2500); // the $45 was the buyer's, who has it back from the bank
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${a.id}`)).toEqual([{ status: 'active' }]);
    // EDGE2: the top-up still being paid when the dispute is lost: the card closes; the top-up reopens it on payment; the
    // class refund then lands and is closed off the same way.
    const b = await boughtCard(5000);
    await bookRoute.POST(req('/api/classes/book', bookBody(c, b.code, 'kim@example.com')));
    const bookingB = Number(rows<{ id: number }>('SELECT max(id) AS id FROM bookings')[0].id);
    const topB = (await json(await load(top(b.code)))).data!.purchaseId as number;
    await gc.recordGiftDispute(db(), `pi_b${b.purchaseId}`, { id: 'dp_eb', event: 'closed', status: 'lost' });
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${b.id}`)).toEqual([{ status: 'closed' }]);
    await gc.markGiftPurchasePaid(db(), topB, sendGiftMail, { base: BASE });
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${b.id}`)).toEqual([{ status: 'active' }]);
    await pay.cancelWithRefund(db(), (await cl.bookingById(db(), bookingB))!, { wasPaid: true, byOwner: true });
    expect(await balance(b.id)).toBe(2500);
    // EDGE3: the purchase refunded in full in the dashboard (not a dispute): same.
    const d = await boughtCard(5000);
    await bookRoute.POST(req('/api/classes/book', bookBody(c, d.code, 'lee@example.com')));
    const bookingD = Number(rows<{ id: number }>('SELECT max(id) AS id FROM bookings')[0].id);
    await toppedUp(d);
    expect(await gc.recordGiftPurchaseRefund(db(), `pi_b${d.purchaseId}`, 5000)).toBe(true);
    expect(await balance(d.id)).toBe(2500);
    await pay.cancelWithRefund(db(), (await cl.bookingById(db(), bookingD))!, { wasPaid: true, byOwner: true });
    expect(await balance(d.id)).toBe(2500);
  });

  it('both payers paid back (the top-up’s dispute lost, the purchase refunded): money coming back ends at $0; an admin’s goodwill stays', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    session = { user: { id: '1', role: 'admin', email: 'owner@testcandles.example' } };
    const c = await onlineClass();
    // Bought $50, topped up $25, a $45 class, $30 spent elsewhere: $0 left.
    const g = await boughtCard(5000);
    const topId = await toppedUp(g);
    exec(`UPDATE gift_card_moves SET created_at = datetime('now', '-2 hours') WHERE kind = 'load'`);
    await bookRoute.POST(req('/api/classes/book', bookBody(c, g.code)));
    const booking = Number(rows<{ id: number }>('SELECT max(id) AS id FROM bookings')[0].id);
    spend(g.id, 3000);
    expect(await balance(g.id)).toBe(0);
    await gc.recordGiftDispute(db(), `pi_top${topId}`, { id: 'dp_t2', event: 'closed', status: 'lost' }); // closes $0
    expect(await gc.recordGiftPurchaseRefund(db(), `pi_b${g.purchaseId}`, 5000)).toBe(true);
    await pay.cancelWithRefund(db(), (await cl.bookingById(db(), booking))!, { wasPaid: true, byOwner: true });
    expect(await balance(g.id)).toBe(0);
    // An admin's goodwill on a card whose purchase was refunded (kept open by a top-up) survives the next credit.
    const h = await boughtCard(5000);
    await toppedUp(h);
    exec(`UPDATE gift_card_moves SET created_at = datetime('now', '-2 hours') WHERE kind = 'load'`);
    await bookRoute.POST(req('/api/classes/book', bookBody(c, h.code, 'kim@example.com')));
    const bookingH = Number(rows<{ id: number }>('SELECT max(id) AS id FROM bookings')[0].id);
    spend(h.id, 500); // $50 + $25 − $45 − $5 = $25 left, the top-up's
    expect(await gc.recordGiftPurchaseRefund(db(), `pi_b${h.purchaseId}`, 5000)).toBe(true);
    expect(await balance(h.id)).toBe(2500);
    expect((await adminPost(h.id, { action: 'adjust', cents: 1000, reason: 'goodwill' })).status).toBe(200);
    await pay.cancelWithRefund(db(), (await cl.bookingById(db(), bookingH))!, { wasPaid: true, byOwner: true });
    expect(await balance(h.id)).toBe(3500); // the $45 closed off; the $25 top-up and the $10 goodwill stay
  });

  it('goodwill counts net, and only while it’s still on the card: a fixed typo or spent goodwill never keeps returned money', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    session = { user: { id: '1', role: 'admin', email: 'owner@testcandles.example' } };
    const c = await onlineClass();
    // +$10 then −$10 (a typo fixed), the rest spent to $0, the purchase refunded, the class refund comes back: $0.
    const a = await boughtCard(5000);
    await bookRoute.POST(req('/api/classes/book', bookBody(c, a.code)));
    const bookingA = Number(rows<{ id: number }>('SELECT max(id) AS id FROM bookings')[0].id);
    expect((await adminPost(a.id, { action: 'adjust', cents: 1000, reason: 'goodwill' })).status).toBe(200);
    expect((await adminPost(a.id, { action: 'adjust', cents: -1000, reason: 'typo' })).status).toBe(200);
    spend(a.id, 500);
    expect(await balance(a.id)).toBe(0);
    expect(await gc.recordGiftPurchaseRefund(db(), `pi_b${a.purchaseId}`, 5000)).toBe(true);
    await pay.cancelWithRefund(db(), (await cl.bookingById(db(), bookingA))!, { wasPaid: true, byOwner: true });
    expect(await balance(a.id)).toBe(0);
    // +$10 goodwill, then spent: the same.
    const b = await boughtCard(5000);
    await bookRoute.POST(req('/api/classes/book', bookBody(c, b.code, 'kim@example.com')));
    const bookingB = Number(rows<{ id: number }>('SELECT max(id) AS id FROM bookings')[0].id);
    expect((await adminPost(b.id, { action: 'adjust', cents: 1000, reason: 'goodwill' })).status).toBe(200);
    spend(b.id, 1500);
    expect(await balance(b.id)).toBe(0);
    expect(await gc.recordGiftPurchaseRefund(db(), `pi_b${b.purchaseId}`, 5000)).toBe(true);
    await pay.cancelWithRefund(db(), (await cl.bookingById(db(), bookingB))!, { wasPaid: true, byOwner: true });
    expect(await balance(b.id)).toBe(0);
  });

  it('Unfreeze isn’t blocked by a dispute on a top-up whose money never landed', async () => {
    session = { user: { id: '1', role: 'admin', email: 'owner@testcandles.example' } };
    const g = await boughtCard(3000);
    const pid = (await json(await load(top(g.code)))).data!.purchaseId as number;
    await gc.cancelGiftPurchase(db(), pid);
    exec(`UPDATE gift_card_purchases SET payment_intent_id = 'pi_never${pid}' WHERE id = ${pid}`);
    await gc.recordGiftDispute(db(), `pi_never${pid}`, { id: 'dp_never', event: 'created', status: 'needs_response' });
    exec(`UPDATE gift_cards SET status = 'frozen' WHERE id = ${g.id}`); // frozen for another reason
    expect(await gc.openDisputesOnCard(db(), g.id)).toBe(0);
    expect((await adminPost(g.id, { action: 'unfreeze' })).status).toBe(200);
  });

  it('a top-up refunded in full no longer counts as owed, even where its close came up short', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    // Bought $50, topped up $25, $60 spent ($15 left): the top-up's full $25 refund can close only $15.
    const g = await boughtCard(5000);
    const pid = await toppedUp(g);
    spend(g.id, 6000);
    expect(await gc.recordGiftPurchaseRefund(db(), `pi_top${pid}`, 2500)).toBe(true);
    expect(await balance(g.id)).toBe(0);
    expect(await gc.buyShare(db(), g.id)).toBe(0);
    // A $60 credit later (an order refunded), then the purchase's dispute lost: all $60 goes; nothing left for the top-up.
    exec(`INSERT INTO gift_card_moves (card_id, kind, cents, reason) VALUES (${g.id}, 'adjust', 6000, 'order refunded')`);
    expect(await gc.buyShare(db(), g.id)).toBe(6000);
    await gc.recordGiftDispute(db(), `pi_b${g.purchaseId}`, { id: 'dp_s', event: 'closed', status: 'lost' });
    expect(await balance(g.id)).toBe(0);
  });

  it('a pending top-up Stripe can’t answer for stops Replace and Cash out only for a day', async () => {
    session = { user: { id: '1', role: 'admin', email: 'owner@testcandles.example' } };
    const g = await boughtCard(3000);
    await load(top(g.code));
    expect((await adminPost(g.id, { action: 'cashout' })).status).toBe(409);
    exec(`UPDATE gift_card_purchases SET created_at = datetime('now', '-25 hours') WHERE kind = 'load'`);
    expect((await adminPost(g.id, { action: 'cashout' })).status).toBe(200);
  });

  it('a top-up retried from the same page uses no extra start from the address', async () => {
    const g = await boughtCard(1000);
    const from = { 'cf-connecting-ip': '203.0.113.90' };
    let last = (await json(await loadRoute.POST(req('/api/gift-cards/load', top(g.code), from)))).data!;
    for (let k = 0; k < 4; k++) {
      const r = await loadRoute.POST(req('/api/gift-cards/load', top(g.code, { replaces: { purchaseId: last.purchaseId, viewToken: last.viewToken } }), from));
      expect(r.status, `retry ${k}`).toBe(200);
      last = (await json(r)).data!;
    }
  });

  it('a top-up retried from the same page replaces the earlier one (stopped where Stripe confirms), so it never counts twice', async () => {
    const g = await boughtCard(1000);
    const first = (await json(await load(top(g.code)))).data!;
    await load(top(g.code, { amountCents: 5000, replaces: { purchaseId: first.purchaseId, viewToken: first.viewToken } }));
    expect(rows(`SELECT amount_cents, status FROM gift_card_purchases WHERE kind = 'load' ORDER BY id`)).toEqual([
      { amount_cents: 2500, status: 'cancelled' },
      { amount_cents: 5000, status: 'pending_payment' },
    ]);
  });

  it('keeps the earlier top-up when Connect cannot start its replacement', async () => {
    const g = await card(1000);
    const first = (await json(await load(top(g.code)))).data!;
    const replaces = { purchaseId: first.purchaseId, viewToken: first.viewToken };
    vi.stubEnv('STRIPE_CONNECT_SECRET_KEY', 'rk_test_FAKE');
    vi.stubEnv('STRIPE_CONNECT_WEBHOOK_SECRET', '');
    expect((await load(top(g.code, { amountCents: 5000, replaces }))).status).toBe(503);
    expect(rows("SELECT amount_cents, status FROM gift_card_purchases WHERE kind = 'load'")).toEqual([{ amount_cents: 2500, status: 'pending_payment' }]);
    expect(stripe.status.pi_1).toBe('requires_payment_method');
    expect(stripe.intents).toHaveLength(1);
  });

  it('topped-up money can be spent an hour after it was paid, like a bought card', async () => {
    const g = await card(1000);
    await toppedUp(g);
    expect(await gr.cardForCode(db(), g.code)).toMatchObject({ balanceCents: 3500, spendableCents: 1000 });
    expect((await gr.holdStatement(db(), g.id, 999, 1001).run()).meta.changes).toBe(0);
    exec(`UPDATE gift_card_moves SET created_at = datetime('now', '-61 minutes') WHERE kind = 'load'`);
    expect(await gr.cardForCode(db(), g.code)).toMatchObject({ spendableCents: 3500 });
  });

  it('a top-up disputed: the card is frozen while it’s open; lost, only what it added comes off, once, and the card opens', async () => {
    const g = await card(1000);
    const id = await toppedUp(g);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await gc.recordGiftDispute(db(), `pi_top${id}`, { id: 'dp_t', event: 'created', status: 'needs_response' });
    expect(await gr.cardForCode(db(), g.code)).toBeNull();
    await gc.recordGiftDispute(db(), `pi_top${id}`, { id: 'dp_t', event: 'closed', status: 'lost' });
    await gc.recordGiftDispute(db(), `pi_top${id}`, { id: 'dp_t', event: 'closed', status: 'lost' });
    expect(await balance(g.id)).toBe(1000);
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${g.id}`)).toEqual([{ status: 'active' }]);
    // A credit landing later (an order's refund) still lands: only a bought card's own lost dispute closes it for good.
    expect(await gr.cardForCode(db(), g.code)).toMatchObject({ balanceCents: 1000 });
  });

  it('a card replaced after a top-up: the top-up’s dashboard refund comes off the new card, which stays open', async () => {
    session = { user: { id: '1', role: 'admin', email: 'owner@testcandles.example' } };
    const g = await card(1000);
    const id = await toppedUp(g);
    // Not within the hour of the top-up (a replacement would skip its wait).
    const post = (cid: number, body: object) => cardRoute.POST(req(`/api/admin/gift-cards/${cid}`, body), { params: Promise.resolve({ id: String(cid) }) });
    expect((await post(g.id, { action: 'replace', toEmail: 'sam@example.com' })).status).toBe(409);
    exec(`UPDATE gift_card_moves SET created_at = datetime('now', '-61 minutes') WHERE kind = 'load'`);
    expect((await post(g.id, { action: 'replace', toEmail: 'sam@example.com' })).status).toBe(200);
    const fresh = (rows(`SELECT replaced_by AS r FROM gift_cards WHERE id = ${g.id}`)[0] as { r: number }).r;
    expect(await balance(fresh)).toBe(3500);
    expect(await gc.recordGiftPurchaseRefund(db(), `pi_top${id}`, 2500)).toBe(true);
    expect(await balance(fresh)).toBe(1000);
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${fresh}`)).toEqual([{ status: 'active' }]);
  });
});

describe('promotional cards', () => {
  beforeEach(() => {
    session = { user: { id: '1', role: 'admin' } };
  });
  const give = (body: object) => adminRoute.POST(req('/api/admin/gift-cards', body));

  it('made free with a last day; its email says so in capitals on the card’s front, at least 10pt', async () => {
    const on = plusDays(60);
    const r = await json(await give({ cents: 2000, toName: 'Lee', toEmail: 'lee@example.com', expiresOn: on }));
    expect(r.success, r.error).toBe(true);
    expect(rows('SELECT kind, expires_at, status FROM gift_cards')).toEqual([{ kind: 'promo', expires_at: on, status: 'active' }]);
    expect(rows(`SELECT kind, cents, reason FROM gift_card_moves`)).toEqual([{ kind: 'issue', cents: 2000, reason: 'promo' }]);
    const m = mails.find((x) => x.kind === 'gift_card')!;
    expect(m.to).toBe('lee@example.com');
    const front = promoFront(on);
    expect(front).toMatch(/^PROMOTIONAL GIFT CARD\. EXPIRES [A-Z]+ \d{1,2}, \d{4}\.$/);
    expect(m.text).toContain(front);
    // In the card's front block, at a font size of at least 10pt (about 13.33px).
    const tag = new RegExp(`<p style="[^"]*font-size:(\\d+)px[^"]*">${front.replace(/[.]/g, '\\.')}</p>`).exec(m.html);
    expect(tag, 'the front line in the email').not.toBeNull();
    expect(Number(tag![1])).toBeGreaterThanOrEqual(14);
    expect(PROMO_FONT_PX * 0.75).toBeGreaterThanOrEqual(10);
    expect(m.text).toContain('it has no cash value');
    expect(m.text).not.toContain('can be paid out on request');
  });

  it('need the daily job (it closes them at their last day)', async () => {
    delete process.env.GIFT_CARDS_DAILY;
    const r = await give({ cents: 2000, toEmail: 'lee@example.com', expiresOn: plusDays(30) });
    expect(r.status).toBe(409);
    expect((await json(r)).error).toMatch(/daily job/);
    expect(rows('SELECT COUNT(*) AS n FROM gift_cards')).toEqual([{ n: 0 }]);
  });

  it('expired and closed: money coming back later (an order cancelled or refunded) is closed off again, not spendable', async () => {
    const p = await card(3000, 'promo', plusDays(-1));
    exec(`INSERT INTO customers (name, email) VALUES ('B', 'b@example.com'); INSERT INTO orders (id, customer_id, status, total_amount) VALUES (78, 1, 'pending_payment', 20)`);
    exec(`INSERT INTO gift_card_moves (card_id, kind, cents, order_id) VALUES (${p.id}, 'hold', -2000, 78)`);
    const { markOrderPaid } = await import('@/lib/payments');
    expect(await markOrderPaid(db(), 78)).toBe(true);
    await gc.giftCardsDaily(db(), async () => true, { base: BASE, lookup: async () => null, cancel: async () => false });
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${p.id}`)).toEqual([{ status: 'closed' }]);
    expect(await gr.refundToCard(db(), 78, 2000, 'k1')).toBe(true);
    expect(await balance(p.id)).toBe(0);
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${p.id}`)).toEqual([{ status: 'closed' }]);
    expect(rows(`SELECT reason FROM gift_card_moves WHERE card_id = ${p.id} AND kind = 'close' ORDER BY id`)).toEqual([{ reason: 'expired' }, { reason: 'expired' }]);
    // A card not past its day, closed (cashed out by hand), opens again to take it.
    const q = await card(3000, 'promo', plusDays(30));
    exec(`INSERT INTO orders (id, customer_id, status, total_amount) VALUES (79, 1, 'pending_payment', 20)`);
    exec(`INSERT INTO gift_card_moves (card_id, kind, cents, order_id) VALUES (${q.id}, 'hold', -2000, 79)`);
    await markOrderPaid(db(), 79);
    exec(`INSERT INTO gift_card_moves (card_id, kind, cents, reason) VALUES (${q.id}, 'adjust', -1000, 'test'); UPDATE gift_cards SET status = 'closed' WHERE id = ${q.id}`);
    await gr.refundToCard(db(), 79, 2000, 'k2');
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${q.id}`)).toEqual([{ status: 'active' }]);
    expect(await balance(q.id)).toBe(2000);
  });

  it('only a last day after today, within 5 years; amounts $1 to $500; admin only', async () => {
    for (const bad of [{ expiresOn: '2027-02-30' }, { expiresOn: '2027-13-01' }, { expiresOn: gc.siteToday() }, { expiresOn: plusDays(5 * 366 + 1) }, { expiresOn: 'soon' }, { cents: 50 }, { cents: 50001 }, { toEmail: 'nope' }])
      expect((await give({ cents: 2000, toEmail: 'lee@example.com', expiresOn: plusDays(30), ...bad })).status, JSON.stringify(bad)).toBe(400);
    session = null;
    expect((await give({ cents: 2000, toEmail: 'lee@example.com', expiresOn: plusDays(30) })).status).toBe(401);
  });

  it('past its day: no new holds; a hold already placed settles as normal; the daily job closes what’s left', async () => {
    const yesterday = plusDays(-1);
    const p = await card(3000, 'promo', yesterday);
    expect(gr.isExpired({ expiresAt: yesterday })).toBe(true);
    expect(gr.isExpired({ expiresAt: gc.siteToday() })).toBe(false);
    expect((await gr.holdStatement(db(), p.id, 999, 100).run()).meta.changes).toBe(0);
    // At checkout: refused with the date.
    const menu = await saveMenu(db(), { title: 'Winter', slug: '', served: '', status: 'current', accent: '#6F9180', note: '', cover: null, courses: [] });
    const piece = await savePiece(db(), { menuId: menu, course: '', short: '', story: '', material: '', care: '', images: [], finishes: [], sizes: [], personalization: null, visible: true, name: 'Ornament', price: 28, stock: { kind: 'made-to-order', leadDays: 7 } });
    const co = await sessionRoute.POST(req('/api/checkout/session', { items: [{ productId: piece, qty: 1 }], fulfillment: 'pickup', customer: { name: 'A', email: 'a@example.com' }, giftCode: p.code }));
    expect(co.status).toBe(422);
    expect((await json(co)).error).toMatch(/expired/);
    // A hold placed while it was still good, on an order that settles after: the order is charged as normal.
    const q = await card(3000, 'promo', yesterday);
    exec(`INSERT INTO customers (name, email) VALUES ('B', 'b@example.com'); INSERT INTO orders (id, customer_id, status, total_amount) VALUES (77, 1, 'pending_payment', 20)`);
    exec(`INSERT INTO gift_card_moves (card_id, kind, cents, order_id) VALUES (${q.id}, 'hold', -2000, 77)`);
    const { markOrderPaid } = await import('@/lib/payments');
    await gc.giftCardsDaily(db(), async () => true, { base: BASE, lookup: async () => null, cancel: async () => false });
    expect(await balance(p.id)).toBe(0);
    expect(rows(`SELECT reason FROM gift_card_moves WHERE card_id = ${p.id} AND kind = 'close'`)).toEqual([{ reason: 'expired' }]);
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${p.id}`)).toEqual([{ status: 'closed' }]);
    // The held one: what wasn't held closes; the hold stays, and the card stays open until it settles.
    expect(await balance(q.id)).toBe(0);
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${q.id}`)).toEqual([{ status: 'active' }]);
    expect(await markOrderPaid(db(), 77)).toBe(true);
    expect(rows(`SELECT kind FROM gift_card_moves WHERE order_id = 77 ORDER BY id`)).toEqual([{ kind: 'hold' }, { kind: 'charge' }]);
    const lastDay = await card(1500, 'promo', gc.siteToday());
    await gc.giftCardsDaily(db(), async () => true, { base: BASE, lookup: async () => null, cancel: async () => false });
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${q.id}`)).toEqual([{ status: 'closed' }]);
    // A card whose last day is today: still good all day, and the daily job leaves it.
    expect(await balance(lastDay.id)).toBe(1500);
    expect(rows(`SELECT status FROM gift_cards WHERE id = ${lastDay.id}`)).toEqual([{ status: 'active' }]);
  });

  it('a replaced promo card keeps its last day; promo cards are never cashed out', async () => {
    const on = plusDays(40);
    const p = await card(2000, 'promo', on);
    const post = (id: number, body: object) => cardRoute.POST(req(`/api/admin/gift-cards/${id}`, body), { params: Promise.resolve({ id: String(id) }) });
    expect((await post(p.id, { action: 'cashout' })).status).toBe(409);
    expect((await post(p.id, { action: 'replace', toEmail: 'lee@example.com' })).status).toBe(200);
    expect(rows(`SELECT kind, expires_at FROM gift_cards WHERE status = 'active'`)).toEqual([{ kind: 'promo', expires_at: on }]);
    expect(mails.find((m) => m.kind === 'gift_card')!.text).toContain(promoFront(on));
  });

  it('the balance page shows a promotional card’s expiry as its front does: in capitals', async () => {
    const on = plusDays(20);
    const p = await card(1500, 'promo', on);
    const balanceRoute = await import('@/app/api/gift-cards/balance/route');
    const r = await json(await balanceRoute.POST(req('/api/gift-cards/balance', { code: p.code })));
    expect(r.data).toMatchObject({ balanceCents: 1500, expiresAt: on, expired: false, front: promoFront(on) });
    expect(r.data!.front).toMatch(/^PROMOTIONAL GIFT CARD\. EXPIRES [A-Z]+ \d{1,2}, \d{4}\.$/);
  });

  it('bought cards never expire, and say so', async () => {
    const id = Number(rows<{ id: number }>(`INSERT INTO gift_card_purchases (status, amount_cents, buyer_email, buyer_name, delivery) VALUES ('paid', 2500, 'a@example.com', 'A', 'self') RETURNING id`)[0].id);
    await gc.ensureIssued(db(), id);
    expect(rows('SELECT kind, expires_at FROM gift_cards')).toEqual([{ kind: 'purchased', expires_at: null }]);
    const { giftCardEmail } = await import('@/lib/email/templates/gift-card');
    const m = giftCardEmail({ amountCents: 2500, code: 'AAAAA-AAAAA-AAAAA-AAAAA', toName: 'A', fromName: null, note: null, shopUrl: BASE, balanceUrl: `${BASE}/gift-cards/balance` });
    expect(m.text).toContain('No expiry. No fees.');
    expect(m.text).not.toMatch(/PROMOTIONAL|EXPIRES/);
  });
});

describe('the printable card', () => {
  it('is drawn into the email itself: a bordered card with the site, the amount and the code, to print', async () => {
    const { giftCardEmail } = await import('@/lib/email/templates/gift-card');
    const m = giftCardEmail({ amountCents: 5000, code: 'ABCDE-FGHJK-MNPQR-STVWX', toName: 'Sam', fromName: 'Avery', note: null, shopUrl: BASE, balanceUrl: `${BASE}/gift-cards/balance` });
    const block = /<table[^>]*border:2px solid[^>]*>([\s\S]*?)<\/table>/.exec(m.html);
    expect(block).not.toBeNull();
    expect(block![1]).toContain('Test Candle Co gift card');
    expect(block![1]).toContain('$50.00');
    expect(block![1]).toContain('ABCDE-FGHJK-MNPQR-STVWX');
    expect(m.html).toContain('print this email');
  });
});
