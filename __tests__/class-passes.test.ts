// Class passes, part A (lib/class-passes.ts, lib/class-pass-pay.ts, lib/class-pass-refund.ts, migration 0118): kinds of
// pass, buying one (daily limits, tax, its own payment), the webhook (only its own payment, for its amount; once), the
// code emailed once and replaced on request, the holder's link, the 5-business-day cancel, the client's pro-rata refund
// (idempotent per attempt), refunds and disputes from Stripe, the lost-code form, retention and account deletion.
// Made-up site (testcandles); Stripe, Stripe Tax and email are stubbed.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let sqlite: DatabaseSync;
const flag = vi.hoisted(() => ({ on: true }));
vi.mock('@/lib/class-pass-flag', () => ({
  get CLASS_PASSES_SELLABLE() {
    return flag.on;
  },
}));
// Faults the review's probes need: a query matching `fault.sql` fails with `fault.message`; `fault.before` runs just
// before a matching query does (to make something happen between two reads).
const fault = vi.hoisted(() => ({
  sql: null as RegExp | null,
  message: 'D1_ERROR: database is locked',
  before: null as null | { sql: RegExp; run: () => void },
  /** Runs a matching before-hook (once), then fails a matching query. */
  check(sql: string) {
    if (fault.before && fault.before.sql.test(sql)) {
      const b = fault.before;
      fault.before = null;
      b.run();
    }
    if (fault.sql && fault.sql.test(sql)) throw new Error(fault.message);
  },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  wrap(inner: any): any {
    return {
      ...inner,
      prepare(sql: string) {
        const stmt = inner.prepare(sql);
        const check = () => fault.check(sql);
        const wrapped = {
          get sql() {
            return stmt.sql;
          },
          get args() {
            return stmt.args;
          },
          bind(...a: unknown[]) {
            stmt.bind(...a);
            return wrapped;
          },
          first: async () => (check(), stmt.first()),
          all: async () => (check(), stmt.all()),
          run: async () => (check(), stmt.run()),
        };
        return wrapped;
      },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      batch: async (stmts: any[]) => {
        // The hooks run for each statement of a batch too; a fault fails the whole batch (D1 applies none of it).
        for (const x of stmts) fault.check(x.sql);
        return inner.batch(stmts.map((x: { sql: string; args: unknown[] }) => ({ sql: x.sql, args: x.args })));
      },
    };
  },
}));
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => fault.wrap(d1(sqlite)) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { role: 'admin', email: 'owner@testcandles.example' } }) }));

const stripe = vi.hoisted(() => ({
  calls: [] as { kind: string; arg: Record<string, unknown> }[],
  pis: new Map<string, { id: string; status: string; amount: number; metadata: Record<string, string> }>(),
  refunds: [] as { id: string; pi: string; amount: number; status: string; metadata: Record<string, string> }[],
  /** The next this many refunds are refused by Stripe (an answer: nothing refunded). */
  refundFails: 0,
  /** The next this many get no answer and haven't reached Stripe (yet): nothing refunded, nothing listed. */
  refundSilent: 0,
  /** The next refund gets this HTTP error from Stripe (nothing refunded, nothing listed); 0 for none. */
  refundError: 0,
  /** The next this many tax reversals go through at Stripe but the answer is lost. */
  reverseLost: 0,
  /** The next this many tax reversals are answered "reference already used". */
  reverseDup: 0,
  /** The next tax reversal is answered with this error message instead (once). */
  reverseError: '',
  /** The next this many go through at Stripe but the answer is lost (a timeout): refunded, yet an error comes back. */
  refundLost: 0,
  /** Stripe can't be asked for the refunds made. */
  listDown: false,
  /** Stripe answers the refund list with a 403 (a key that may not read refunds). */
  listRefused: false,
  /** The account and mode the current key works in (lib/stripe.ts stripeAccount). */
  account: 'acct_test:test' as string | null,
  /** The next this many tax transactions fail. */
  taxFails: 0,
  /** The next this many tax reversals fail. */
  reverseFails: 0,
}));
vi.mock('@/lib/stripe', async (orig) => ({
  ...(await orig<typeof import('@/lib/stripe')>()),
  getStripeEnv: () => ({ secretKey: 'sk_test_x', publishableKey: 'pk_test_x', webhookSecret: 'whsec_x' }),
  hasStripeKeys: () => true,
  verifyWebhookSignature: async () => ({ valid: true }),
  createPaymentIntent: async (p: { amountCents: number; metadata: Record<string, string> }) => {
    const id = `pi_${stripe.pis.size + 1}`;
    stripe.pis.set(id, { id, status: 'requires_payment_method', amount: p.amountCents, metadata: p.metadata });
    stripe.calls.push({ kind: 'pi', arg: p });
    return { id, client_secret: `${id}_secret`, amount: p.amountCents, currency: 'usd', status: 'requires_payment_method', metadata: p.metadata };
  },
  retrievePaymentIntent: async (id: string) => stripe.pis.get(id) ?? null,
  stripeAccount: async () => stripe.account,
  lookupPaymentIntent: async (id: string) => stripe.pis.get(id) ?? 'missing',
  cancelPaymentIntent: async (id: string) => {
    stripe.calls.push({ kind: 'cancel', arg: { id } });
    const pi = stripe.pis.get(id);
    if (pi) pi.status = 'canceled';
    return true;
  },
  createRefund: async (p: { paymentIntentId: string; amountCents: number; idempotencyKey: string; metadata?: Record<string, string> }) => {
    stripe.calls.push({ kind: 'refund', arg: p });
    if (stripe.refundFails > 0) {
      stripe.refundFails--;
      throw new Error('Stripe 402: {"error":{"message":"refund refused"}}');
    }
    if (stripe.refundSilent > 0) {
      stripe.refundSilent--;
      throw new Error('Stripe gave no answer in 5 s');
    }
    if (stripe.refundError) {
      const status = stripe.refundError;
      stripe.refundError = 0;
      throw new Error(`Stripe ${status}: {"error":{}}`);
    }
    const r = { id: `re_${stripe.refunds.length + 1}`, pi: p.paymentIntentId, amount: p.amountCents, status: 'succeeded', metadata: p.metadata ?? {} };
    stripe.refunds.push(r);
    if (stripe.refundLost > 0) {
      stripe.refundLost--;
      throw new Error('timeout');
    }
    return { id: r.id, status: 'succeeded', amount: p.amountCents };
  },
  listRefunds: async (pi: string) => {
    stripe.calls.push({ kind: 'list', arg: { pi } });
    if (stripe.listRefused) return 'refused';
    return stripe.listDown ? null : stripe.refunds.filter((r) => r.pi === pi);
  },
}));
vi.mock('@/lib/tax', async (orig) => ({
  ...(await orig<typeof import('@/lib/tax')>()),
  calculateTax: async (lines: Record<string, unknown>[]) => {
    stripe.calls.push({ kind: 'tax', arg: { lines } });
    return { taxCents: 412, calculationId: 'taxcalc_1' };
  },
  recordPassTax: async (calc: string, id: number) => {
    stripe.calls.push({ kind: 'taxtx', arg: { calc, id } });
    if (stripe.taxFails > 0) {
      stripe.taxFails--;
      throw new Error('Stripe Tax 500');
    }
    return 'tax_tx_1';
  },
  reversePassTax: async (tx: string, id: number, cents: number, upTo: number) => {
    stripe.calls.push({ kind: 'reverse', arg: { tx, id, cents, upTo } });
    await new Promise((r) => setTimeout(r, 5));
    if (stripe.reverseFails > 0) {
      stripe.reverseFails--;
      throw new Error('Stripe Tax 500');
    }
    if (stripe.reverseLost > 0) {
      stripe.reverseLost--;
      throw new Error('Stripe gave no answer in 5 s');
    }
    if (stripe.reverseDup > 0) {
      stripe.reverseDup--;
      throw new Error('Stripe Tax /tax/transactions/create_reversal: A transaction with this reference already exists.');
    }
    if (stripe.reverseError) {
      const m = stripe.reverseError;
      stripe.reverseError = '';
      throw new Error(`Stripe Tax /tax/transactions/create_reversal: ${m}`);
    }
    return 'tax_rev_1';
  },
}));
const mail = vi.hoisted(() => ({ sent: [] as { to: string; subject: string; text: string; kind: string }[], ok: true }));
vi.mock('@/lib/email/transport', async (orig) => ({
  ...(await orig<typeof import('@/lib/email/transport')>()),
  sendEmail: async (m: { to: string; subject: string; text: string; kind: string }) => {
    if (mail.ok) mail.sent.push(m);
    return { success: mail.ok, error: mail.ok ? null : 'down' };
  },
}));

const cp = await import('@/lib/class-passes');
const { refundPass, retryPassRefund } = await import('@/lib/class-pass-refund');
const { addBusinessDays, federalHolidays, isBusinessDay } = await import('@/lib/business-days');
const { sendPassMail } = await import('@/lib/class-pass-send');
const cl = await import('@/lib/classes');
const { saveTaxSettings } = await import('@/lib/tax');
const { purgeExpiredData } = await import('@/lib/retention');
const { deleteDataByEmail } = await import('@/lib/account-deletion');
const webhook = await import('@/app/api/stripe/webhook/route');
const buyRoute = await import('@/app/api/class-passes/buy/route');
const cancelRoute = await import('@/app/api/class-passes/[token]/cancel/route');
const resendRoute = await import('@/app/api/class-passes/[token]/resend/route');
const lostRoute = await import('@/app/api/class-passes/lost/route');
const adminPass = await import('@/app/api/admin/class-passes/[id]/route');
const adminRoot = await import('@/app/api/admin/class-passes/route');
const { setSiteKey } = await import('@/lib/site');
const bookRoute = await import('@/app/api/classes/book/route');
const bookingCancelRoute = await import('@/app/api/booking/[token]/cancel/route');
const pb = await import('@/lib/class-pass-booking');

const db = () => fault.wrap(d1(sqlite));
const BASE = 'https://testcandles.example';
const SECRET = 'test-secret-for-class-passes-0123456789abcdef';
const TZ = 'America/Los_Angeles';
const CODE = /\b([0-9A-Z]{5}-[0-9A-Z]{5}-[0-9A-Z]{5}-[0-9A-Z]{5})\b/;
const LINK = /\/pass\/(\d+\.[0-9a-f]{32})/;
let ip = 0;

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  // D1 enforces foreign keys: so do these tests, so a deletion the purge or account deletion makes can't fail only live.
  sqlite.exec('PRAGMA foreign_keys = ON');
  sqlite.exec('UPDATE class_pass_settings SET enabled = 1');
  sqlite.exec('UPDATE shop_settings SET live = 1');
  stripe.calls.length = 0;
  stripe.pis.clear();
  stripe.refundFails = 0;
  stripe.refundLost = 0;
  stripe.refundSilent = 0;
  stripe.refundError = 0;
  stripe.reverseLost = 0;
  stripe.reverseDup = 0;
  stripe.reverseError = '';
  stripe.listDown = false;
  stripe.account = 'acct_test:test';
  stripe.listRefused = false;
  stripe.taxFails = 0;
  stripe.reverseFails = 0;
  stripe.refunds.length = 0;
  fault.sql = null;
  fault.before = null;
  fault.message = 'D1_ERROR: database is locked';
  mail.sent.length = 0;
  mail.ok = true;
  flag.on = true;
  process.env.AUTH_SECRET = SECRET;
  process.env.NEXT_PUBLIC_SITE_URL = BASE;
  setSiteKey('testcandles');
});
afterEach(() => {
  setSiteKey(undefined);
  delete process.env.NEXT_PUBLIC_SITE_URL;
});

async function makeType(over: Record<string, unknown> = {}) {
  const t = cp.checkPassType({ name: '5-class pack', kind: 'pack', credits: 5, priceCents: 10000, ...over });
  if (!t.ok) throw new Error(t.error);
  const r = await cp.savePassType(db(), null, t.value);
  if (!r.ok) throw new Error(r.error);
  return r.id;
}
const json = (body: unknown, headers: Record<string, string> = {}) => {
  const text = JSON.stringify(body);
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'content-length': String(new TextEncoder().encode(text).length), origin: 'http://localhost', 'cf-connecting-ip': `10.0.0.${++ip % 250}`, ...headers },
    body: text,
  };
};
async function buy(typeId: number, email = 'robin@example.com', extra: Record<string, unknown> = {}) {
  const res = await buyRoute.POST(new Request('http://localhost/api/class-passes/buy', json({ typeId, holderName: 'Robin', holderEmail: email, ...extra })));
  return { status: res.status, body: (await res.json()) as { success: boolean; error?: string; data?: { viewToken: string; clientSecret?: string; totalCents?: number; taxCents?: number } } };
}
const event = (type: string, object: Record<string, unknown>) =>
  webhook.POST(new Request('http://localhost/api/stripe/webhook', { method: 'POST', headers: { 'stripe-signature': 't=1,v1=x' }, body: JSON.stringify({ id: 'evt', type, data: { object } }) }));
const idOf = (token: string) => Number(token.split('.')[0]);
/**
 * A refund made in the Stripe dashboard (no metadata): on Stripe's list first (what the code now trusts), then its
 * charge.refunded with the payment's standing total.
 */
async function dashboard(pi: string, amount: number) {
  stripe.refunds.push({ id: `re_dash_${stripe.refunds.length + 1}`, pi, amount, status: 'succeeded', metadata: {} });
  const total = stripe.refunds.filter((r) => r.pi === pi && !['failed', 'canceled'].includes(r.status)).reduce((n, r) => n + r.amount, 0);
  return event('charge.refunded', { id: 'ch_dash', payment_intent: pi, amount_refunded: total });
}
async function paid(token: string) {
  const p = (await cp.getPass(db(), idOf(token)))!;
  stripe.pis.get(p.payment_intent_id!)!.status = 'succeeded';
  return event('payment_intent.succeeded', { id: p.payment_intent_id, amount: p.price_cents + p.tax_cents, amount_received: p.price_cents + p.tax_cents, metadata: { classPassId: String(p.id) } });
}
/** Buys and pays a pass; returns its id, the emailed code and link. */
async function bought(typeId: number, email = 'robin@example.com') {
  const b = await buy(typeId, email);
  if (!b.body.data) throw new Error(b.body.error);
  await paid(b.body.data.viewToken);
  const m = mail.sent.at(-1)!;
  return { id: idOf(b.body.data.viewToken), code: CODE.exec(m.text)![1], link: LINK.exec(m.text)![1] };
}
const moves = (id: number) => sqlite.prepare('SELECT kind, credits, booking_id, reason FROM class_pass_moves WHERE pass_id = ? ORDER BY id').all(id);
const row = (id: number) => sqlite.prepare('SELECT * FROM class_passes WHERE id = ?').all(id)[0] as Record<string, unknown>;
/** A booking made with a pass (part B makes these; here they are written by hand to test what A reads). */
function passBooking(passId: number, classId: number, dateId: number, kind: 'hold' | 'charge' = 'hold', seats = 1) {
  sqlite.exec(
    `INSERT INTO bookings (class_id, date_id, name, email, seats, status, pay, amount_cents, token_hash, pass_id) VALUES (${classId}, ${dateId}, 'Robin', 'robin@example.com', ${seats}, 'booked', 'online', 0, 'h${Math.random()}', ${passId})`
  );
  const b = (sqlite.prepare('SELECT MAX(id) AS id FROM bookings').all()[0] as { id: number }).id;
  sqlite.exec(`INSERT INTO class_pass_moves (pass_id, kind, credits, booking_id) VALUES (${passId}, 'hold', ${-seats}, ${b})`);
  if (kind === 'charge') sqlite.exec(`INSERT INTO class_pass_moves (pass_id, kind, credits, booking_id) VALUES (${passId}, 'charge', 0, ${b})`);
  return b;
}
async function aClass(name = 'Wheel class') {
  const r = await cl.saveClass(db(), { name, price: '45', seats: 8, pay: 'online' }, { isImage: () => true, canPayOnline: true });
  if (!r.ok) throw new Error(r.error);
  return r.id;
}

describe('business days', () => {
  it('skips weekends and observed federal holidays', () => {
    const h = federalHolidays(2027);
    // 2027: New Year's Day is a Friday; Juneteenth a Saturday (Friday off); July 4th a Sunday (Monday off); Christmas a
    // Saturday (Friday Dec 24 off); and Jan 1 2028 a Saturday, observed Friday Dec 31 2027.
    for (const d of ['2027-01-01', '2027-01-18', '2027-02-15', '2027-05-31', '2027-06-18', '2027-07-05', '2027-09-06', '2027-10-11', '2027-11-11', '2027-11-25', '2027-12-24', '2027-12-31'])
      expect(h.has(d), d).toBe(true);
    // Memorial Day is the last Monday of May, also when May 31 isn't a Monday (2026: May 31 is a Sunday).
    expect(federalHolidays(2026).has('2026-05-25')).toBe(true);
    expect(isBusinessDay('2027-06-19')).toBe(false); // a Saturday
    expect(isBusinessDay('2027-06-21')).toBe(true);
    // Bought on the Monday of Thanksgiving week: Tue, Wed, (Thu off), Fri, (weekend), Mon, Tue.
    expect(addBusinessDays('2027-11-22', 5)).toBe('2027-11-30');
    // Bought on a Saturday: Mon to Fri.
    expect(addBusinessDays('2027-03-06', 5)).toBe('2027-03-12');
  });
});

describe('kinds of pass', () => {
  it('checks what the client sells: a pack or a term up to 365 days, a price, and classes that are not courses', async () => {
    expect(cp.checkPassType({ name: 'x', kind: 'term', termDays: 366, priceCents: 5000 }).ok).toBe(false);
    expect(cp.checkPassType({ name: 'x', kind: 'term', termDays: 365, priceCents: 5000 }).ok).toBe(true);
    expect(cp.checkPassType({ name: 'x', kind: 'pack', credits: 0, priceCents: 5000 }).ok).toBe(false);
    expect(cp.checkPassType({ name: 'x', kind: 'pack', credits: 101, priceCents: 5000 }).ok).toBe(false);
    expect(cp.checkPassType({ name: 'x', kind: 'pack', credits: 5, priceCents: 99 }).ok).toBe(false);
    expect(cp.checkPassType({ name: 'see www.spam.com', kind: 'pack', credits: 5, priceCents: 5000 }).ok).toBe(false);
    expect(cp.checkPassType({ name: 'x', kind: 'pack', credits: 5, priceCents: 5000, scope: 'chosen' }).ok).toBe(false);
    const wheel = await aClass();
    const course = await cl.saveClass(db(), { name: 'Six weeks', kind: 'course', price: '200', seats: 8 }, { isImage: () => true, canPayOnline: true });
    if (!course.ok) throw new Error(course.error);
    const withCourse = cp.checkPassType({ name: 'x', kind: 'pack', credits: 5, priceCents: 5000, scope: 'chosen', classIds: [wheel, course.id] });
    if (!withCourse.ok) throw new Error(withCourse.error);
    expect((await cp.savePassType(db(), null, withCourse.value)).ok).toBe(false);
    const id = await makeType({ scope: 'chosen', classIds: [wheel] });
    expect((await cp.getPassType(db(), id))?.classIds).toEqual([wheel]);
  });

  it('a class called “Passes” gets an address that is not the passes page', async () => {
    const r = await cl.saveClass(db(), { name: 'Passes', price: '0', seats: 4 }, { isImage: () => true, canPayOnline: false });
    expect(r.ok && r.slug).toBe('passes-class');
  });

  it('a change to a kind of pass never changes passes already sold', async () => {
    const wheel = await aClass();
    const other = await aClass('Glaze night');
    const t = await makeType({ scope: 'chosen', classIds: [wheel] });
    const { id } = await bought(t);
    const changed = cp.checkPassType({ name: 'Bigger pack', kind: 'pack', credits: 10, priceCents: 18000, scope: 'chosen', classIds: [other] });
    if (!changed.ok) throw new Error(changed.error);
    expect((await cp.savePassType(db(), t, changed.value)).ok).toBe(true);
    expect(row(id)).toMatchObject({ name: '5-class pack', credits: 5, price_cents: 10000 });
    expect(sqlite.prepare('SELECT class_id FROM class_pass_classes WHERE pass_id = ?').all(id)).toEqual([{ class_id: wheel }]);
  });
});

describe('selling', () => {
  it('nothing is sold while passes can’t be sold at all, or the client has them off', async () => {
    const t = await makeType();
    flag.on = false;
    expect(await cp.passesOffered(db())).toBe(false);
    expect((await buy(t)).status).toBe(404);
    expect(cp.checkSettings({ enabled: true, dailyCapCents: 1000 }).ok).toBe(false);
    flag.on = true;
    sqlite.exec('UPDATE class_pass_settings SET enabled = 0');
    expect((await buy(t)).status).toBe(404);
  });

  it('starts a purchase with its own payment for the price plus tax, metadata classPassId', async () => {
    await saveTaxSettings(db(), { enabled: true, pickupAddress: { line1: '1 Main St', city: 'Chico', state: 'CA', postal_code: '95926', country: 'US' } } as never);
    const t = await makeType();
    const b = await buy(t);
    expect(b.status).toBe(200);
    expect(b.body.data).toMatchObject({ totalCents: 10412, taxCents: 412 });
    const pi = stripe.calls.find((c) => c.kind === 'pi')!.arg;
    expect(pi).toMatchObject({ amountCents: 10412, metadata: { classPassId: String(idOf(b.body.data!.viewToken)) } });
    expect(row(idOf(b.body.data!.viewToken))).toMatchObject({ status: 'pending_payment', tax_cents: 412, tax_calculation_id: 'taxcalc_1' });
  });

  it('keeps to the site’s daily cap and the buyer’s 5 a day (one mailbox however it is written)', async () => {
    const t = await makeType({ priceCents: 60000 });
    sqlite.exec('UPDATE class_pass_settings SET daily_cap_cents = 150000');
    expect((await buy(t, 'a@example.com')).status).toBe(200);
    expect((await buy(t, 'b@example.com')).status).toBe(200);
    expect((await buy(t, 'c@example.com')).status).toBe(429); // 180,000 > 150,000
    sqlite.exec('UPDATE class_pass_settings SET daily_cap_cents = 2000000');
    const small = await makeType({ name: 'Drop-in', credits: 1, priceCents: 2000 });
    for (const e of ['r.obin@gmail.com', 'robin+1@gmail.com', 'ROBIN@googlemail.com']) expect((await buy(small, e)).status).toBe(200);
    expect((await buy(small, 'robin+2@gmail.com')).status).toBe(200);
    expect((await buy(small, 'robin@gmail.com')).status).toBe(200);
    expect((await buy(small, 'ro.bin@gmail.com')).status).toBe(429);
  });

  it('a limit hit settles this buyer’s unfinished forms first (stopped at Stripe) and tries again', async () => {
    const t = await makeType({ priceCents: 60000 });
    sqlite.exec('UPDATE class_pass_settings SET daily_cap_cents = 60000');
    const first = await buy(t, 'a@example.com');
    sqlite.exec(`UPDATE class_passes SET created_at = datetime('now', '-20 minutes')`);
    const again = await buy(t, 'a@example.com');
    expect(again.status).toBe(200);
    expect(row(idOf(first.body.data!.viewToken)).status).toBe('cancelled');
    expect(stripe.calls.some((c) => c.kind === 'cancel')).toBe(true);
  });

  it('a changed form replaces this page’s earlier purchase, only where Stripe confirms nothing was paid', async () => {
    const t = await makeType();
    const a = await buy(t);
    const b = await buy(t, 'robin@example.com', { replaces: a.body.data!.viewToken });
    expect(b.status).toBe(200);
    expect(row(idOf(a.body.data!.viewToken)).status).toBe('cancelled');
    // One already paid is never replaced.
    const c = await buy(t);
    const p = (await cp.getPass(db(), idOf(c.body.data!.viewToken)))!;
    stripe.pis.get(p.payment_intent_id!)!.status = 'succeeded';
    await buy(t, 'robin@example.com', { replaces: c.body.data!.viewToken });
    expect(row(p.id).status).toBe('pending_payment');
  });
});

describe('paid: the webhook, the code and the link', () => {
  it('issues the pass once, with its classes, cancel day and tax transaction, and emails the code once', async () => {
    await saveTaxSettings(db(), { enabled: true, pickupAddress: { line1: '1 Main St', city: 'Chico', state: 'CA', postal_code: '95926', country: 'US' } } as never);
    const t = await makeType();
    const b = await buy(t);
    const id = idOf(b.body.data!.viewToken);
    await paid(b.body.data!.viewToken);
    await paid(b.body.data!.viewToken);
    expect(row(id)).toMatchObject({ status: 'active', tax_transaction_id: 'tax_tx_1' });
    expect(row(id).cancel_by).toBe(addBusinessDays(cp.siteToday(new Date(), TZ), 5));
    expect(moves(id)).toEqual([{ kind: 'issue', credits: 5, booking_id: null, reason: null }]);
    expect(mail.sent.filter((m) => m.kind === 'class_pass')).toHaveLength(1);
    const m = mail.sent[0];
    expect(m.to).toBe('robin@example.com');
    expect(m.text).toMatch(/never expire/);
    expect(m.text).toMatch(/5 business days/);
    const code = CODE.exec(m.text)![1];
    expect(row(id)).toMatchObject({ code_hash: await cp.codeHash(cp.normalizeCode(code)!), last4: code.replace(/-/g, '').slice(-4) });
    // The code is stored only as its hash.
    expect(JSON.stringify(row(id))).not.toContain(code.replace(/-/g, ''));
    expect(await cp.passForLink(db(), LINK.exec(m.text)![1])).toMatchObject({ id });
  });

  it('a term pass runs its days from the purchase and issues no classes', async () => {
    const t = await makeType({ name: 'Month', kind: 'term', credits: undefined, termDays: 30, priceCents: 15000 });
    const before = Date.now();
    const { id } = await bought(t);
    const ends = new Date(`${row(id).ends_at}Z`).getTime();
    expect(Math.round((ends - before) / 86_400_000)).toBe(30);
    expect(moves(id)).toEqual([{ kind: 'issue', credits: 0, booking_id: null, reason: null }]);
    expect(mail.sent[0].text).toMatch(/does not renew itself/);
    // The owner's rule for unlimited passes is in its written terms (buy page, pass page and this email).
    expect(mail.sent[0].text).toMatch(/up to 3 classes ahead at a time, one place each, and not two classes at the same time/);
  });

  it('ignores an event for another payment or another amount, and one paid after it was cancelled', async () => {
    const t = await makeType();
    const b = await buy(t);
    const p = (await cp.getPass(db(), idOf(b.body.data!.viewToken)))!;
    await event('payment_intent.succeeded', { id: 'pi_other', amount: 10000, metadata: { classPassId: String(p.id) } });
    await event('payment_intent.succeeded', { id: p.payment_intent_id, amount: 100, amount_received: 100, metadata: { classPassId: String(p.id) } });
    expect(row(p.id).status).toBe('pending_payment');
    await event('payment_intent.canceled', { id: p.payment_intent_id, metadata: { classPassId: String(p.id) } });
    expect(row(p.id).status).toBe('cancelled');
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    await event('payment_intent.succeeded', { id: p.payment_intent_id, amount: 10000, metadata: { classPassId: String(p.id) } });
    expect(row(p.id).status).toBe('cancelled');
    expect(err.mock.calls.some((c) => String(c[0]).includes('PAID AFTER CANCELLED'))).toBe(true);
    err.mockRestore();
  });

  it('a new code (and link) on request: the old ones stop working; at most once in 10 minutes; a failed send changes nothing', async () => {
    const t = await makeType();
    const { id, code, link } = await bought(t);
    // Right after the first email, a new one waits 10 minutes.
    const early = await resendRoute.POST(new Request(`http://localhost/api/class-passes/${link}/resend`, { method: 'POST' }), { params: Promise.resolve({ token: link }) });
    expect(early.headers.get('location')).toMatch(/error=A%20new%20code%20went%20out/);
    expect(await cp.passForLink(db(), link)).toMatchObject({ id });
    sqlite.exec(`UPDATE class_passes SET delivered_at = datetime('now', '-11 minutes')`);
    const res = await resendRoute.POST(new Request(`http://localhost/api/class-passes/${link}/resend`, { method: 'POST' }), { params: Promise.resolve({ token: link }) });
    expect(res.headers.get('location')).toBe('/classes/passes/lost?sent=1');
    const m = mail.sent.at(-1)!;
    expect(m.subject).toMatch(/new code/);
    const code2 = CODE.exec(m.text)![1];
    const link2 = LINK.exec(m.text)![1];
    expect(code2).not.toBe(code);
    expect(await cp.passForLink(db(), link)).toBeNull();
    expect(await cp.passForLink(db(), link2)).toMatchObject({ id });
    expect(row(id).code_hash).toBe(await cp.codeHash(cp.normalizeCode(code2)!));
    // Too soon:
    expect(await cp.deliverPass(db(), id, sendPassMail, { base: BASE, reissue: true })).toBe('busy');
    // Later, but the email fails: the current code and link keep working.
    sqlite.exec(`UPDATE class_passes SET delivered_at = datetime('now', '-11 minutes')`);
    mail.ok = false;
    expect(await cp.deliverPass(db(), id, sendPassMail, { base: BASE, reissue: true })).toBe('failed');
    expect(await cp.passForLink(db(), link2)).toMatchObject({ id });
    expect(row(id).code_hash).toBe(await cp.codeHash(cp.normalizeCode(code2)!));
  });

  it('a first email that failed is sent by the daily job, which also settles purchases left unpaid', async () => {
    const t = await makeType();
    mail.ok = false;
    const b = await buy(t);
    await paid(b.body.data!.viewToken);
    const id = idOf(b.body.data!.viewToken);
    expect(row(id)).toMatchObject({ status: 'active', delivered_at: null, code_hash: null });
    mail.ok = true;
    const left = await buy(t, 'late@example.com');
    const leftId = idOf(left.body.data!.viewToken);
    const lost = await buy(t, 'lost@example.com');
    const lostId = idOf(lost.body.data!.viewToken);
    stripe.pis.get(row(lostId).payment_intent_id as string)!.status = 'succeeded'; // its webhook never came
    // Succeeded, but not for the pass's amount: never issued.
    const odd = await buy(t, 'odd@example.com');
    const oddId = idOf(odd.body.data!.viewToken);
    Object.assign(stripe.pis.get(row(oddId).payment_intent_id as string)!, { status: 'succeeded', amount: 100 });
    sqlite.exec(`UPDATE class_passes SET created_at = datetime('now', '-25 hours'), paid_at = datetime('now', '-25 hours')`);
    const r = await cp.classPassesDaily(db(), sendPassMail, {
      base: BASE,
      lookup: async (pi) => stripe.pis.get(pi) ?? 'missing',
      cancel: async (pi) => {
        stripe.pis.get(pi)!.status = 'canceled';
        return true;
      },
    });
    expect(r).toMatchObject({ paid: 1, stopped: 1, sent: 1 });
    expect(row(oddId).status).toBe('pending_payment');
    expect(row(leftId).status).toBe('cancelled');
    expect(row(lostId).status).toBe('active');
    expect(row(id).delivered_at).not.toBeNull();
  });
});

describe('refunds', () => {
  const NOW = new Date('2027-03-01T20:00:00Z'); // a Monday
  async function activePass(over: Record<string, unknown> = {}) {
    const t = await makeType(over);
    const { id } = await bought(t);
    // Bought "now" = NOW for the quote's sake.
    sqlite.exec(`UPDATE class_passes SET paid_at = '2027-03-01 20:00:00', cancel_by = '2027-03-08' WHERE id = ${id}`);
    return id;
  }

  it('the holder cancels an unused pass within 5 business days: all of it back, the pass closed, once', async () => {
    const id = await activePass();
    const link = (await cp.passLinkToken(id, (row(id).link_version as number), SECRET))!;
    const q = await cp.refundQuote(db(), (await cp.getPass(db(), id))!, NOW, TZ);
    expect(q).toEqual({ cents: 10000, unused: 5, coolingOff: true });
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    try {
      const res = await cancelRoute.POST(new Request(`http://localhost/api/class-passes/${link}/cancel`, { method: 'POST' }), { params: Promise.resolve({ token: link }) });
      expect(res.headers.get('location')).toContain('cancelled=1');
    } finally {
      vi.useRealTimers();
    }
    expect(row(id)).toMatchObject({ status: 'refunded', refunded_cents: 10000, refund_attempt: 1 });
    expect(stripe.calls.filter((c) => c.kind === 'refund').map((c) => c.arg)).toEqual([
      { paymentIntentId: row(id).payment_intent_id, amountCents: 10000, idempotencyKey: `class-pass-refund-testcandles-${id}-1`, metadata: { class_pass_id: String(id), attempt: '1', site: 'testcandles' } },
    ]);
    expect(moves(id).at(-1)).toMatchObject({ kind: 'close', credits: -5 });
    expect(mail.sent.at(-1)).toMatchObject({ kind: 'class_pass_refund' });
    expect(mail.sent.at(-1)!.text).toMatch(/\$100\.00 .* in full/);
    expect((await refundPass(db(), id, { by: 'holder', send: sendPassMail, now: NOW, tz: TZ })).ok).toBe(false);
  });

  it('not after the 5th business day, and not once it was used (any hold), for the holder', async () => {
    const id = await activePass();
    const late = new Date('2027-03-09T08:00:00Z'); // still Mar 9 in LA: past cancel_by (Mar 8)
    expect((await cp.refundQuote(db(), (await cp.getPass(db(), id))!, late, TZ)).coolingOff).toBe(false);
    expect(await refundPass(db(), id, { by: 'holder', send: sendPassMail, now: late, tz: TZ })).toMatchObject({ ok: false, status: 409 });
    const lastDay = new Date('2027-03-09T07:59:00Z'); // 11:59 pm on Mar 8 in LA
    expect((await cp.refundQuote(db(), (await cp.getPass(db(), id))!, lastDay, TZ)).coolingOff).toBe(true);
    const c = await aClass();
    const d = await cl.addDate(db(), c, { start: '2027-03-20T10:00', end: '2027-03-20T12:00' }, TZ, NOW);
    if (!d.ok) throw new Error(d.error);
    passBooking(id, c, d.id);
    expect((await cp.refundQuote(db(), (await cp.getPass(db(), id))!, NOW, TZ)).coolingOff).toBe(false);
    expect(await refundPass(db(), id, { by: 'holder', send: sendPassMail, now: NOW, tz: TZ })).toMatchObject({ ok: false });
    expect(row(id).status).toBe('active');
  });

  it('the client refunds the unused share: a pack pro rata, held classes counted as used, rounded up for the buyer', async () => {
    const id = await activePass({ priceCents: 10001 });
    const c = await aClass();
    const d = await cl.addDate(db(), c, { start: '2027-03-20T10:00', end: '2027-03-20T12:00' }, TZ, NOW);
    if (!d.ok) throw new Error(d.error);
    passBooking(id, c, d.id, 'hold', 2);
    const q = await cp.refundQuote(db(), (await cp.getPass(db(), id))!, NOW, TZ);
    expect(q).toEqual({ cents: Math.ceil((10001 * 3) / 5), unused: 3, coolingOff: false }); // 6000.6 → 6001
    const r = await refundPass(db(), id, { by: 'client', actor: 'owner@testcandles.example', send: sendPassMail, now: NOW, tz: TZ });
    expect(r).toEqual({ ok: true, cents: 6001 });
    expect(moves(id).at(-1)).toMatchObject({ kind: 'close', credits: -3, reason: 'refunded the unused part' });
    expect(await cp.passBalance(db(), id)).toBe(0);
    expect(row(id)).toMatchObject({ status: 'refunded', refunded_cents: 6001 });
  });

  it('a term pass: whole days left after the later of now and its last booked class, rounded up', async () => {
    const id = await activePass({ name: 'Month', kind: 'term', credits: undefined, termDays: 30, priceCents: 15000 });
    sqlite.exec(`UPDATE class_passes SET ends_at = '2027-03-31 20:00:00' WHERE id = ${id}`);
    const at = new Date('2027-03-11T20:00:00Z'); // 20 days left
    expect(await cp.refundQuote(db(), (await cp.getPass(db(), id))!, at, TZ)).toEqual({ cents: 10000, unused: 20, coolingOff: false });
    const c = await aClass();
    const d = await cl.addDate(db(), c, { start: '2027-03-21T10:00', end: '2027-03-21T12:00' }, TZ, NOW);
    if (!d.ok) throw new Error(d.error);
    passBooking(id, c, d.id);
    // Booked until Mar 21 19:00Z: 10.04 days left → 11, 15000 × 11/30 = 5500.
    expect(await cp.refundQuote(db(), (await cp.getPass(db(), id))!, at, TZ)).toEqual({ cents: 5500, unused: 11, coolingOff: false });
    expect(await cp.refundQuote(db(), (await cp.getPass(db(), id))!, new Date('2027-04-01T00:00:00Z'), TZ)).toEqual({ cents: 0, unused: 0, coolingOff: false });
  });

  it('the admin refund must name the amount shown; Stripe refusing leaves it refunding; Try again asks Stripe, then sends under a new attempt', async () => {
    const id = await activePass();
    sqlite.exec(`UPDATE class_passes SET cancel_by = '2020-01-01' WHERE id = ${id}`);
    const call = (body: unknown) => adminPass.POST(new Request(`http://localhost/api/admin/class-passes/${id}`, json(body, { origin: BASE })), { params: Promise.resolve({ id: String(id) }) });
    expect((await call({ action: 'refund', cents: 1 })).status).toBe(409);
    expect(row(id).status).toBe('active');
    stripe.refundFails = 1;
    const quote = (await cp.refundQuote(db(), (await cp.getPass(db(), id))!)).cents;
    const first = await call({ action: 'refund', cents: quote });
    expect(first.status).toBe(502);
    expect(row(id)).toMatchObject({ status: 'refunding', refund_failed: 1, refund_attempt: 1, refund_cents: quote, refunded_cents: 0 });
    // Nothing can be booked against it meanwhile: it isn't active, and what's left is closed.
    expect(await cp.passBalance(db(), id)).toBe(0);
    expect((await call({ action: 'refund', cents: quote })).status).toBe(409);
    // Stripe answered with a refusal: Try again asks Stripe, finds nothing, and sends under a new attempt (a new key).
    const again = await call({ action: 'retry' });
    expect(again.status).toBe(200);
    const keys = stripe.calls.filter((c) => c.kind === 'refund' || c.kind === 'list').map((c) => (c.kind === 'list' ? 'list' : c.arg.idempotencyKey));
    expect(keys).toEqual([`class-pass-refund-testcandles-${id}-1`, 'list', `class-pass-refund-testcandles-${id}-2`]);
    expect(row(id)).toMatchObject({ status: 'refunded', refund_failed: 0, refunded_cents: quote, refund_attempt: 2 });
    expect(sqlite.prepare(`SELECT actor FROM class_pass_moves WHERE pass_id = ${id} AND kind = 'close'`).all()).toEqual([{ actor: 'owner@testcandles.example' }]);
  });

  it('reverses the tax for the amount refunded', async () => {
    await saveTaxSettings(db(), { enabled: true, pickupAddress: { line1: '1 Main St', city: 'Chico', state: 'CA', postal_code: '95926', country: 'US' } } as never);
    const id = await activePass();
    const r = await refundPass(db(), id, { by: 'holder', send: sendPassMail, now: NOW, tz: TZ });
    expect(r).toEqual({ ok: true, cents: 10412 });
    expect(stripe.calls.filter((c) => c.kind === 'reverse').map((c) => c.arg)).toEqual([{ tx: 'tax_tx_1', id, cents: 10412, upTo: 10412 }]);
    expect(row(id).tax_reversed_cents).toBe(10412);
    // The webhook for the same refund doesn't reverse it again.
    await event('charge.refunded', { id: 'ch_1', payment_intent: row(id).payment_intent_id, amount_refunded: 10412 });
    expect(stripe.calls.filter((c) => c.kind === 'reverse')).toHaveLength(1);
  });
});

describe('Stripe’s own word: refunds and disputes', () => {
  it('charge.refunded completes our refund, and a dashboard refund closes an active pass', async () => {
    const t = await makeType();
    const a = await bought(t, 'a@example.com');
    // Our refund goes through at Stripe but its answer is lost: its charge.refunded completes it (Stripe's list backs it).
    stripe.refundLost = 1;
    sqlite.exec(`UPDATE class_passes SET cancel_by = '2020-01-01'`);
    await refundPass(db(), a.id, { by: 'client', send: sendPassMail });
    expect(row(a.id).status).toBe('refunding');
    await event('charge.refunded', { id: 'ch_1', payment_intent: row(a.id).payment_intent_id, amount_refunded: 10000 });
    expect(row(a.id)).toMatchObject({ status: 'refunded', refunded_cents: 10000, refund_failed: 0 });
    const b = await bought(t, 'b@example.com');
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    await dashboard(row(b.id).payment_intent_id as string, 2500);
    err.mockRestore();
    expect(row(b.id)).toMatchObject({ status: 'refunded', refunded_cents: 2500 });
    expect(moves(b.id).at(-1)).toMatchObject({ kind: 'close', credits: -5, reason: 'refunded in Stripe' });
  });

  it('freezes while any dispute is open, per dispute id; a closed one never reopens; lost closes the pass', async () => {
    const t = await makeType();
    const { id } = await bought(t);
    const pi = row(id).payment_intent_id as string;
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const dispute = (type: string, did: string, status: string) => event(type, { id: did, payment_intent: pi, status });
    await dispute('charge.dispute.created', 'dp_inquiry', 'warning_needs_response');
    await dispute('charge.dispute.created', 'dp_full', 'needs_response');
    const p = () => cp.getPass(db(), id).then((x) => x!);
    expect(await cp.passFrozen(db(), await p())).toBe(true);
    expect(await refundPass(db(), id, { by: 'client', send: sendPassMail })).toMatchObject({ ok: false, status: 409, error: expect.stringMatching(/disputed/) });
    // The inquiry closes; the full dispute is still open: still frozen.
    await dispute('charge.dispute.closed', 'dp_inquiry', 'warning_closed');
    expect(await cp.passFrozen(db(), await p())).toBe(true);
    await dispute('charge.dispute.closed', 'dp_full', 'won');
    expect(await cp.passFrozen(db(), await p())).toBe(false);
    // A late or repeated "created" for a closed dispute doesn't freeze it again.
    await dispute('charge.dispute.created', 'dp_full', 'needs_response');
    expect(await cp.passFrozen(db(), await p())).toBe(false);
    // A dispute already lost when first heard of closes the pass.
    await dispute('charge.dispute.created', 'dp_lost', 'lost');
    expect(row(id).status).toBe('closed');
    expect(moves(id).at(-1)).toMatchObject({ kind: 'close', credits: -5, reason: 'dispute lost' });
    err.mockRestore();
  });

  it('a dispute on a payment that is not a pass’s is left for others', async () => {
    expect(await cp.recordPassDispute(db(), { disputeId: 'dp_x', paymentIntentId: 'pi_nope', closed: false })).toBe(false);
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM class_pass_disputes').all()).toEqual([{ n: 0 }]);
  });
});

describe('lost codes, privacy and retention', () => {
  it('the lost-code form answers the same whether or not there is a pass, and is limited per mailbox', async () => {
    const t = await makeType();
    const { id, link } = await bought(t, 'robin@gmail.com');
    sqlite.exec(`UPDATE class_passes SET delivered_at = datetime('now', '-11 minutes')`);
    mail.sent.length = 0;
    const lost = (email: string) =>
      lostRoute.POST(new Request('http://localhost/api/class-passes/lost', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'cf-connecting-ip': `10.1.0.${++ip % 250}` }, body: `email=${encodeURIComponent(email)}` }));
    const none = await lost('nobody@example.com');
    const some = await lost('r.obin@gmail.com');
    expect([none.status, none.headers.get('location')]).toEqual([some.status, some.headers.get('location')]);
    await vi.waitFor(() => expect(mail.sent.map((m) => m.to)).toEqual(['robin@gmail.com']));
    expect(await cp.passForLink(db(), link)).toBeNull();
    sqlite.exec(`UPDATE class_passes SET delivered_at = datetime('now', '-1 hour') WHERE id = ${id}`);
    await lost('robin@gmail.com');
    await lost('robin@gmail.com');
    await lost('robin+x@gmail.com'); // the 4th ask for this mailbox today: answered, nothing sent
    await vi.waitFor(() => expect(mail.sent).toHaveLength(2));
    await new Promise((r) => setTimeout(r, 50));
    expect(mail.sent).toHaveLength(2);
    // One counter for the mailbox, however the address was written.
    expect(sqlite.prepare(`SELECT key, count FROM rate_limits WHERE key LIKE 'passLostMailbox:robin%'`).all()).toEqual([{ key: 'passLostMailbox:robin@gmail.com', count: 4 }]);
  });

  it('a pass still in use blocks deleting its holder; afterwards the holder goes and the sale stays', async () => {
    const t = await makeType();
    const { id } = await bought(t);
    expect(await deleteDataByEmail(db(), 'robin@example.com')).toEqual({ ok: false, reason: 'open_orders' });
    sqlite.exec(`INSERT INTO class_pass_moves (pass_id, kind, credits) VALUES (${id}, 'adjust', -5)`);
    const chosen = await makeType({ name: 'Wheel pack', scope: 'chosen', classIds: [await aClass()] });
    const unpaid = await buy(chosen);
    sqlite.exec(`UPDATE class_passes SET created_at = datetime('now', '-2 days') WHERE id = ${idOf(unpaid.body.data!.viewToken)}`);
    // And one never paid for at all (stopped before a payment was set up): deleted outright.
    sqlite.exec(`INSERT INTO class_passes (name, kind, credits, scope, price_cents, holder_name, holder_email, status, created_at) VALUES ('x', 'pack', 5, 'all', 100, 'Robin', 'robin@example.com', 'cancelled', datetime('now', '-3 days'))`);
    expect(await deleteDataByEmail(db(), 'robin@example.com')).toEqual({ ok: true, kind: 'email_only' });
    // The unpaid one with a payment set up at Stripe stays (never confirmed stopped), without its holder.
    expect(sqlite.prepare('SELECT id, holder_name, holder_email, price_cents FROM class_passes ORDER BY id').all()).toEqual([
      { id, holder_name: 'Deleted customer', holder_email: 'deleted@deleted.invalid', price_cents: 10000 },
      { id: idOf(unpaid.body.data!.viewToken), holder_name: 'Deleted customer', holder_email: 'deleted@deleted.invalid', price_cents: 10000 },
    ]);
  });

  it('retention: purchases surely never paid after 30 days (not one Stripe never answered about, nor one paid late); a holder 2 years after the pass is done', async () => {
    const t = await makeType();
    const keep = await bought(t, 'keep@example.com');
    const used = await bought(t, 'used@example.com');
    // For chosen classes, so its class list (with a foreign key to the pass) has to go first.
    const chosen = await makeType({ name: 'Wheel pack', scope: 'chosen', classIds: [await aClass()] });
    const stopped = await buy(chosen, 'stopped@example.com');
    const stoppedId = idOf(stopped.body.data!.viewToken);
    await event('payment_intent.canceled', { id: row(stoppedId).payment_intent_id, metadata: { classPassId: String(stoppedId) } });
    const unanswered = idOf((await buy(t, 'unanswered@example.com')).body.data!.viewToken);
    const late = idOf((await buy(t, 'late@example.com')).body.data!.viewToken);
    await event('payment_intent.canceled', { id: row(late).payment_intent_id, metadata: { classPassId: String(late) } });
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    await event('payment_intent.succeeded', { id: row(late).payment_intent_id, amount: 10000, metadata: { classPassId: String(late) } });
    err.mockRestore();
    expect(row(late).paid_late_at).not.toBeNull();
    sqlite.exec(`UPDATE class_passes SET created_at = datetime('now', '-31 days')`);
    sqlite.exec(`INSERT INTO class_pass_moves (pass_id, kind, credits, created_at) VALUES (${used.id}, 'adjust', -5, datetime('now', '-3 years'))`);
    sqlite.exec(`UPDATE class_pass_moves SET created_at = datetime('now', '-3 years')`);
    const r = await purgeExpiredData(db());
    expect(r.classPasses).toBe(3);
    expect(row(stoppedId)).toBeUndefined();
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM class_pass_classes').all()).toEqual([{ n: 0 }]);
    // Kept, but its holder goes at 30 days like any purchase never paid (the privacy policy says so).
    expect(row(unanswered)).toMatchObject({ status: 'pending_payment', holder_email: 'deleted@deleted.invalid' });
    // Paid after it was cancelled: kept with its holder for the refund, for as long as a pass done.
    expect(row(late)).toMatchObject({ status: 'cancelled', holder_email: 'late@example.com' });
    sqlite.exec(`UPDATE class_passes SET paid_late_at = datetime('now', '-3 years') WHERE id = ${late}`);
    await purgeExpiredData(db());
    expect(row(late)).toMatchObject({ status: 'cancelled', holder_email: 'deleted@deleted.invalid' });
    expect(row(used.id)).toMatchObject({ holder_email: 'deleted@deleted.invalid' });
    expect(row(keep.id)).toMatchObject({ holder_email: 'keep@example.com' });
  });

  it('the holder’s page link carries no plaintext secret in the database, and a wrong or old token finds nothing', async () => {
    const t = await makeType();
    const { id, link } = await bought(t);
    expect(await cp.passForLink(db(), link.replace(/.$/, (c) => (c === '0' ? '1' : '0')))).toBeNull();
    expect(await cp.passForLink(db(), `${id}.`)).toBeNull();
    expect(await cp.passForLink(db(), 'nonsense')).toBeNull();
    expect(JSON.stringify(row(id))).not.toContain(link.split('.')[1]);
  });

  it('the admin settings keep the daily cap within its bounds', async () => {
    const save = (settings: unknown) => adminRoot.POST(new Request('http://localhost/api/admin/class-passes', json({ settings }, { origin: BASE })));
    expect((await save({ enabled: true, dailyCapCents: 2_000_001 })).status).toBe(400);
    expect((await save({ enabled: true, dailyCapCents: 50_000 })).status).toBe(200);
    expect(await cp.getPassSettings(db())).toEqual({ enabled: true, dailyCapCents: 50_000 });
  });
});

describe('review round 1: the probes, now asserting the fixes', () => {
  const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => {});

  it('H1: a database error answers 500 (Stripe retries) instead of passing for "not a pass"; a missing table still means none', async () => {
    const t = await makeType();
    const { id } = await bought(t);
    const pi = row(id).payment_intent_id as string;
    const err = quiet();
    fault.sql = /FROM class_passes WHERE payment_intent_id/;
    expect((await event('charge.dispute.created', { id: 'dp_1', payment_intent: pi, status: 'needs_response' })).status).toBe(500);
    expect((await event('charge.refunded', { id: 'ch_1', payment_intent: pi, amount_refunded: 2500 })).status).toBe(500);
    fault.sql = null;
    // Retried, they land.
    expect((await event('charge.dispute.created', { id: 'dp_1', payment_intent: pi, status: 'needs_response' })).status).toBe(200);
    expect(await cp.passFrozen(db(), row(id) as never)).toBe(true);
    // A database without 0118 has no passes: the refund goes on to bookings and orders, answered 200.
    fault.sql = /FROM class_passes WHERE payment_intent_id/;
    fault.message = 'D1_ERROR: no such table: class_passes';
    expect((await event('charge.refunded', { id: 'ch_2', payment_intent: 'pi_order', amount_refunded: 100 })).status).toBe(200);
    // passFrozen fails closed.
    fault.sql = /FROM class_pass_disputes/;
    fault.message = 'D1_ERROR: database is locked';
    sqlite.exec(`UPDATE class_pass_disputes SET status = 'won'`);
    expect(await cp.passFrozen(db(), row(id) as never)).toBe(true);
    err.mockRestore();
  });

  it('M1: Try again after a refund that went through but was never recorded records it, and never sends a second one', async () => {
    const t = await makeType();
    const { id } = await bought(t);
    sqlite.exec(`UPDATE class_passes SET cancel_by = '2020-01-01'`);
    const err = quiet();
    stripe.refundLost = 1;
    const quote = (await cp.refundQuote(db(), (await cp.getPass(db(), id))!)).cents;
    expect((await refundPass(db(), id, { by: 'client', send: sendPassMail, expectCents: quote })).ok).toBe(false);
    expect(stripe.refunds).toHaveLength(1);
    // Stripe can't be asked: nothing is sent.
    stripe.listDown = true;
    expect(await retryPassRefund(db(), id, { by: 'client', send: sendPassMail })).toMatchObject({ ok: false, status: 502 });
    stripe.listDown = false;
    expect(await retryPassRefund(db(), id, { by: 'client', send: sendPassMail })).toEqual({ ok: true, cents: quote });
    expect(stripe.refunds).toHaveLength(1);
    expect(stripe.calls.filter((c) => c.kind === 'refund')).toHaveLength(1);
    expect(row(id)).toMatchObject({ status: 'refunded', refunded_cents: quote, refund_attempt: 1 });
    err.mockRestore();
  });

  it('M1: no retry while a dispute is open', async () => {
    const t = await makeType();
    const { id } = await bought(t);
    sqlite.exec(`UPDATE class_passes SET cancel_by = '2020-01-01'`);
    const err = quiet();
    stripe.refundFails = 1;
    await refundPass(db(), id, { by: 'client', send: sendPassMail });
    sqlite.exec(`INSERT INTO class_pass_disputes (dispute_id, payment_intent_id, status) VALUES ('dp_1', '${row(id).payment_intent_id}', 'open')`);
    expect(await retryPassRefund(db(), id, { by: 'client', send: sendPassMail })).toMatchObject({ ok: false, status: 409, error: expect.stringMatching(/disputed/) });
    expect(stripe.calls.filter((c) => c.kind === 'refund' || c.kind === 'list')).toHaveLength(1);
    err.mockRestore();
  });

  it('M2: a booking held while the refund is worked out fails its guard: a used pass is never refunded in full', async () => {
    const t = await makeType();
    const { id } = await bought(t);
    const c = await aClass();
    const d = await cl.addDate(db(), c, { start: '2099-03-20T10:00', end: '2099-03-20T12:00' }, TZ);
    if (!d.ok) throw new Error(d.error);
    // Just before the refund reads its guard, a booking takes a class on the pass.
    fault.before = { sql: /SELECT COUNT\(\*\) AS n FROM class_pass_moves WHERE pass_id/, run: () => void passBooking(id, c, d.id) };
    const r = await refundPass(db(), id, { by: 'holder', send: sendPassMail });
    expect(r.ok).toBe(false);
    expect(row(id).status).toBe('active');
    expect(stripe.calls.filter((c) => c.kind === 'refund')).toHaveLength(0);
    // The admin's amount is the one refunded, or nothing.
    sqlite.exec(`UPDATE class_passes SET cancel_by = '2020-01-01'`);
    expect(await refundPass(db(), id, { by: 'client', send: sendPassMail, expectCents: 10000 })).toMatchObject({ ok: false, status: 409 });
    expect(await refundPass(db(), id, { by: 'client', send: sendPassMail, expectCents: 8000 })).toEqual({ ok: true, cents: 8000 });
  });

  it('M3: settling moves on through the list (never-asked first, none asked twice in 5 minutes), within its budget', async () => {
    const t = await makeType({ priceCents: 1000 });
    const ids: number[] = [];
    for (const e of ['a', 'b', 'c', 'd']) ids.push(idOf((await buy(t, `${e}@example.com`)).body.data!.viewToken));
    // Stripe doesn't know any of them (a rotated key): nothing can be settled, but each is asked only once in 5 minutes.
    for (const i of ids) stripe.pis.delete(row(i).payment_intent_id as string);
    sqlite.exec(`UPDATE class_passes SET created_at = datetime('now', '-20 minutes')`);
    const opts = { base: BASE, lookup: async (pi: string) => stripe.pis.get(pi) ?? ('missing' as const), cancel: async () => true, before: new Date(Date.now() - 15 * 60_000), limit: 2 };
    expect(await cp.settleUnpaidPasses(db(), sendPassMail, opts)).toMatchObject({ asked: 2 });
    expect(await cp.settleUnpaidPasses(db(), sendPassMail, opts)).toMatchObject({ asked: 2 });
    expect(await cp.settleUnpaidPasses(db(), sendPassMail, opts)).toMatchObject({ asked: 0 });
    expect(sqlite.prepare(`SELECT COUNT(*) AS n FROM class_passes WHERE checked_at IS NOT NULL`).all()).toEqual([{ n: 4 }]);
    // `since`: rows no longer counting toward the limits aren't asked about when a buyer hits one.
    sqlite.exec(`UPDATE class_passes SET checked_at = NULL, created_at = datetime('now', '-25 hours')`);
    expect(await cp.settleUnpaidPasses(db(), sendPassMail, { ...opts, since: new Date(Date.now() - 24 * 3_600_000) })).toMatchObject({ asked: 0 });
  });

  it('M3: part-way through 3-D Secure is left alone for 30 minutes, then stopped', async () => {
    const t = await makeType({ priceCents: 1000 });
    const id = idOf((await buy(t)).body.data!.viewToken);
    const pi = stripe.pis.get(row(id).payment_intent_id as string)!;
    pi.status = 'requires_action';
    const opts = { base: BASE, lookup: async (x: string) => stripe.pis.get(x) ?? ('missing' as const), cancel: async (x: string) => ((stripe.pis.get(x)!.status = 'canceled'), true), before: new Date(Date.now() + 1000), limit: 5 };
    sqlite.exec(`UPDATE class_passes SET created_at = datetime('now', '-20 minutes')`);
    expect(await cp.settleUnpaidPasses(db(), sendPassMail, opts)).toMatchObject({ stopped: 0 });
    sqlite.exec(`UPDATE class_passes SET created_at = datetime('now', '-31 minutes'), checked_at = NULL`);
    expect(await cp.settleUnpaidPasses(db(), sendPassMail, opts)).toMatchObject({ stopped: 1 });
    expect(row(id).status).toBe('cancelled');
  });

  it('M5: a database error while checking for a pass in use stops the deletion; the holder stays', async () => {
    const t = await makeType();
    await bought(t);
    fault.sql = /FROM class_passes p WHERE p.holder_email/;
    await expect(deleteDataByEmail(db(), 'robin@example.com')).rejects.toThrow();
    fault.sql = null;
    expect(sqlite.prepare('SELECT holder_email FROM class_passes').all()).toEqual([{ holder_email: 'robin@example.com' }]);
  });

  it('M6: tax is reversed for a dashboard refund, and a tax transaction that failed at payment is recorded by the daily job', async () => {
    await saveTaxSettings(db(), { enabled: true, pickupAddress: { line1: '1 Main St', city: 'Chico', state: 'CA', postal_code: '95926', country: 'US' } } as never);
    const t = await makeType();
    const err = quiet();
    stripe.taxFails = 1;
    const { id } = await bought(t);
    expect(row(id).tax_transaction_id).toBeNull();
    await dashboard(row(id).payment_intent_id as string, 3000);
    // Stripe Tax was down at payment: the refund's sync records the transaction first, then reverses the refund.
    expect(row(id)).toMatchObject({ status: 'refunded', refunded_cents: 3000, tax_transaction_id: 'tax_tx_1', tax_reversed_cents: 3000 });
    expect(stripe.calls.filter((c) => c.kind === 'reverse').map((c) => c.arg)).toEqual([{ tx: 'tax_tx_1', id, cents: 3000, upTo: 3000 }]);
    // A second pass whose transaction fails at payment and again in the webhook's sync: the daily job records it.
    stripe.taxFails = 2;
    const b = await bought(t, 'b@example.com');
    expect(row(b.id).tax_transaction_id).toBeNull();
    stripe.taxFails = 0;
    await cp.classPassesDaily(db(), sendPassMail, { base: BASE, lookup: async () => null, cancel: async () => false });
    expect(row(b.id).tax_transaction_id).toBe('tax_tx_1');
    err.mockRestore();
  });

  it('LOW: no new code while a dispute is open; other charge events carrying the metadata are ignored quietly', async () => {
    const t = await makeType();
    const { id } = await bought(t);
    sqlite.exec(`UPDATE class_passes SET delivered_at = datetime('now', '-1 hour')`);
    sqlite.exec(`INSERT INTO class_pass_disputes (dispute_id, payment_intent_id, status) VALUES ('dp_1', '${row(id).payment_intent_id}', 'open')`);
    expect(await cp.deliverPass(db(), id, sendPassMail, { base: BASE, reissue: true })).toBe('frozen');
    const err = quiet();
    const r = await event('payment_intent.processing', { id: 'pi_elsewhere', metadata: { classPassId: String(id) } });
    expect(await r.json()).toMatchObject({ ignored: 'payment_intent.processing' });
    expect(err.mock.calls.some((c) => String(c[0]).includes('WEBHOOK MISMATCH'))).toBe(false);
    err.mockRestore();
  });

  it('LOW: the page after paying uses its own token, which can neither cancel nor send a new code', async () => {
    const t = await makeType();
    const b = await buy(t);
    const view = b.body.data!.viewToken;
    expect(await cp.passForView(db(), view)).toMatchObject({ status: 'pending_payment' });
    expect(await cp.passForLink(db(), view)).toBeNull();
    await paid(view);
    const res = await cancelRoute.POST(new Request(`http://localhost/api/class-passes/${view}/cancel`, { method: 'POST' }), { params: Promise.resolve({ token: view }) });
    expect(res.headers.get('location')).toBe('/classes/passes/lost?gone=1');
    expect(row(idOf(view)).status).toBe('active');
  });

  it('LOW: a class saved before at /classes/passes moves to its own address', async () => {
    const fresh = openMemoryDb();
    const dir = path.join(process.cwd(), 'migrations');
    const files = readdirSync(dir).filter((n) => n.endsWith('.sql')).sort();
    for (const f of files.filter((n) => n < '0118')) fresh.exec(readFileSync(path.join(dir, f), 'utf8'));
    fresh.exec(`INSERT INTO classes (name, kind, price_cents, pay, seats, slug) VALUES ('Passes', 'class', 0, 'there', 4, 'passes')`);
    for (const f of files.filter((n) => n >= '0118')) fresh.exec(readFileSync(path.join(dir, f), 'utf8'));
    expect(fresh.prepare('SELECT slug FROM classes').all()).toEqual([{ slug: 'passes-class-1' }]);
    // Its old address follows it whenever no passes page answers there.
    expect(fresh.prepare('SELECT from_path, to_path, source FROM page_redirects').all()).toEqual([{ from_path: '/classes/passes', to_path: '/classes/passes-class-1', source: 'move' }]);
  });
});

describe('review round 2: the probes, now asserting the fixes', () => {
  const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => {});
  /** A pass with a refund of 4000 waiting (attempt 1), as left by a refund in flight (failed = 0) or refused (failed = 1). */
  async function waiting(failed: 0 | 1) {
    const t = await makeType();
    const { id } = await bought(t);
    sqlite.exec(
      `UPDATE class_passes SET status = 'refunding', refund_cents = 4000, refund_attempt = 1, refund_failed = ${failed}, refund_failed_at = ${failed ? "datetime('now', '-3 minutes')" : 'NULL'},
         refund_sent_at = datetime('now', '-3 minutes') WHERE id = ${id}`
    );
    return id;
  }

  it('HIGH B: "Check the refund" while one is in flight only asks Stripe: it never sends a second one', async () => {
    const id = await waiting(0);
    expect(await retryPassRefund(db(), id, { by: 'client', send: sendPassMail })).toMatchObject({ ok: false, status: 409, error: expect.stringMatching(/on its way/) });
    expect(stripe.calls.filter((c) => c.kind === 'refund')).toHaveLength(0);
    // Once Stripe shows it, Check the refund records it.
    stripe.refunds.push({ id: 're_x', pi: row(id).payment_intent_id as string, amount: 4000, status: 'succeeded', metadata: {} });
    expect(await retryPassRefund(db(), id, { by: 'client', send: sendPassMail })).toEqual({ ok: true, cents: 4000 });
    expect(row(id)).toMatchObject({ status: 'refunded', refunded_cents: 4000 });
  });

  it('MED C: a refund made in the dashboard (no metadata) counts: Try again records it, or stops when only part went back', async () => {
    const id = await waiting(1);
    stripe.refunds.push({ id: 're_dash', pi: row(id).payment_intent_id as string, amount: 4000, status: 'succeeded', metadata: {} });
    expect(await retryPassRefund(db(), id, { by: 'client', send: sendPassMail })).toEqual({ ok: true, cents: 4000 });
    expect(stripe.calls.filter((c) => c.kind === 'refund')).toHaveLength(0);
    const id2 = await waiting(1);
    stripe.refunds.push({ id: 're_part', pi: row(id2).payment_intent_id as string, amount: 1000, status: 'succeeded', metadata: {} });
    // A failed refund on it doesn't count.
    stripe.refunds.push({ id: 're_failed', pi: row(id2).payment_intent_id as string, amount: 4000, status: 'failed', metadata: {} });
    expect(await retryPassRefund(db(), id2, { by: 'client', send: sendPassMail })).toMatchObject({ ok: false, status: 409, error: expect.stringMatching(/outside/) });
    expect(stripe.calls.filter((c) => c.kind === 'refund')).toHaveLength(0);
  });

  it('LOW: two Try again presses that both find the refund email the holder once', async () => {
    const id = await waiting(1);
    stripe.refunds.push({ id: 're_x', pi: row(id).payment_intent_id as string, amount: 4000, status: 'succeeded', metadata: {} });
    mail.sent.length = 0;
    await Promise.all([retryPassRefund(db(), id, { by: 'client', send: sendPassMail }), retryPassRefund(db(), id, { by: 'client', send: sendPassMail })]);
    expect(mail.sent.filter((m) => m.kind === 'class_pass_refund')).toHaveLength(1);
  });

  it('LOW: a refund the webhook completes emails the holder (once)', async () => {
    const id = await waiting(0);
    stripe.refunds.push({ id: 're_1', pi: row(id).payment_intent_id as string, amount: 4000, status: 'succeeded', metadata: { class_pass_id: String(id), attempt: '1' } });
    mail.sent.length = 0;
    await event('charge.refunded', { id: 'ch_1', payment_intent: row(id).payment_intent_id, amount_refunded: 4000 });
    await event('charge.refunded', { id: 'ch_1', payment_intent: row(id).payment_intent_id, amount_refunded: 4000 });
    expect(row(id).status).toBe('refunded');
    expect(mail.sent.filter((m) => m.kind === 'class_pass_refund')).toHaveLength(1);
  });

  it('HIGH A: a dashboard refund whose close failed is closed by the retry', async () => {
    const t = await makeType();
    const { id } = await bought(t);
    const err = quiet();
    fault.sql = /INSERT INTO class_pass_moves \(pass_id, kind, credits, reason, actor, created_at\)/;
    stripe.refunds.push({ id: 're_dash', pi: row(id).payment_intent_id as string, amount: 2500, status: 'succeeded', metadata: {} });
    expect((await event('charge.refunded', { id: 'ch_1', payment_intent: row(id).payment_intent_id, amount_refunded: 2500 })).status).toBe(500);
    // Nothing half done: the amount wasn't recorded either.
    expect(row(id)).toMatchObject({ status: 'active', refunded_cents: 0 });
    fault.sql = null;
    expect((await event('charge.refunded', { id: 'ch_1', payment_intent: row(id).payment_intent_id, amount_refunded: 2500 })).status).toBe(200);
    expect(row(id)).toMatchObject({ status: 'refunded', refunded_cents: 2500 });
    expect(await cp.passBalance(db(), id)).toBe(0);
    err.mockRestore();
  });

  it('MED D2: two paths reversing tax at once reverse each range once; a failed reversal gives its range back', async () => {
    await saveTaxSettings(db(), { enabled: true, pickupAddress: { line1: '1 Main St', city: 'Chico', state: 'CA', postal_code: '95926', country: 'US' } } as never);
    const t = await makeType();
    const { id } = await bought(t);
    sqlite.exec(`UPDATE class_passes SET refunded_cents = 2500 WHERE id = ${id}`);
    await Promise.all([cp.syncPassTax(db(), id), cp.syncPassTax(db(), id)]);
    sqlite.exec(`UPDATE class_passes SET refunded_cents = 5000 WHERE id = ${id}`);
    const err = quiet();
    stripe.reverseFails = 1;
    await cp.syncPassTax(db(), id);
    expect(row(id).tax_reversed_cents).toBe(2500);
    await Promise.all([cp.syncPassTax(db(), id), cp.syncPassTax(db(), id)]);
    err.mockRestore();
    const reversed = stripe.calls.filter((c) => c.kind === 'reverse').map((c) => c.arg);
    // The 2500, the failed attempt at the next 2500, and that 2500 once more: never more than was refunded.
    expect(reversed).toEqual([
      { tx: 'tax_tx_1', id, cents: 2500, upTo: 2500 },
      { tx: 'tax_tx_1', id, cents: 2500, upTo: 5000 },
      { tx: 'tax_tx_1', id, cents: 2500, upTo: 5000 },
    ]);
    expect(row(id).tax_reversed_cents).toBe(5000);
  });

  it('MED M3: one address can start at most 6 purchases an hour (each counts toward the site cap until settled)', async () => {
    const t = await makeType({ priceCents: 1000 });
    const from = { 'cf-connecting-ip': '10.7.7.7' };
    const start = (e: string) => buyRoute.POST(new Request('http://localhost/api/class-passes/buy', json({ typeId: t, holderName: 'R', holderEmail: e }, from)));
    for (const e of ['a', 'b', 'c', 'd', 'e', 'f']) expect((await start(`${e}@example.com`)).status).toBe(200);
    expect((await start('g@example.com')).status).toBe(429);
    expect(sqlite.prepare(`SELECT COUNT(*) AS n FROM class_passes`).all()).toEqual([{ n: 6 }]);
  });

  it('LOW: a counted refund Stripe later reports failed flags the pass for the client', async () => {
    const t = await makeType();
    const { id } = await bought(t);
    await dashboard(row(id).payment_intent_id as string, 2500);
    const err = quiet();
    const r = await event('charge.refund.updated', { id: 're_1', payment_intent: row(id).payment_intent_id, status: 'failed' });
    err.mockRestore();
    expect(r.status).toBe(200);
    expect(row(id)).toMatchObject({ status: 'refunded', refund_failed: 1 });
  });

  it('LOW: the daily tax retry takes the least recently tried first', async () => {
    await saveTaxSettings(db(), { enabled: true, pickupAddress: { line1: '1 Main St', city: 'Chico', state: 'CA', postal_code: '95926', country: 'US' } } as never);
    const t = await makeType();
    const err = quiet();
    stripe.taxFails = 4;
    const a = await bought(t, 'a@example.com');
    const b = await bought(t, 'b@example.com');
    sqlite.exec(`UPDATE class_passes SET tax_checked_at = datetime('now', '-1 hour') WHERE id = ${a.id}`);
    stripe.calls.length = 0;
    stripe.taxFails = 1;
    await cp.classPassesDaily(db(), sendPassMail, { base: BASE, lookup: async () => null, cancel: async () => false });
    err.mockRestore();
    // b (never tried) went first and took the failure; a went through.
    expect(stripe.calls.filter((c) => c.kind === 'taxtx').map((c) => c.arg.id)).toEqual([b.id, a.id]);
    expect(row(a.id).tax_transaction_id).toBe('tax_tx_1');
    expect(row(b.id).tax_checked_at).not.toBeNull();
  });
});

describe('review round 3: the probes, now asserting the fixes', () => {
  const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => {});
  async function refused() {
    const t = await makeType();
    const { id } = await bought(t);
    sqlite.exec(`UPDATE class_passes SET cancel_by = '2020-01-01' WHERE id = ${id}`);
    const quote = (await cp.refundQuote(db(), (await cp.getPass(db(), id))!)).cents;
    stripe.refundFails = 1;
    expect((await refundPass(db(), id, { by: 'client', send: sendPassMail, expectCents: quote })).ok).toBe(false);
    return { id, quote };
  }
  const refundCalls = () => stripe.calls.filter((c) => c.kind === 'refund').map((c) => c.arg.idempotencyKey);

  it('HIGH P1: a late "refund failed" event for an old attempt can’t let Try again send while the next attempt is in flight', async () => {
    const err = quiet();
    const { id } = await refused();
    // Try again: attempt 2 goes out, and Stripe hasn't answered (nor listed it) yet.
    stripe.refundSilent = 1;
    expect(await retryPassRefund(db(), id, { by: 'client', send: sendPassMail })).toMatchObject({ ok: false, status: 502 });
    // Attempt 1's failure event arrives late: a pass still refunding isn't flagged.
    await event('charge.refund.updated', { id: 're_old', payment_intent: row(id).payment_intent_id, status: 'failed' });
    expect(row(id)).toMatchObject({ status: 'refunding', refund_failed: 0, refund_attempt: 2 });
    expect(await retryPassRefund(db(), id, { by: 'client', send: sendPassMail })).toMatchObject({ ok: false, status: 409, error: expect.stringMatching(/on its way/) });
    expect(refundCalls()).toEqual([`class-pass-refund-testcandles-${id}-1`, `class-pass-refund-testcandles-${id}-2`]);
    err.mockRestore();
  });

  it('HIGH: a failure flag without a failure time (no refusal Stripe answered) is not a refusal: nothing is sent', async () => {
    const t = await makeType();
    const { id } = await bought(t);
    sqlite.exec(
      `UPDATE class_passes SET status = 'refunding', refund_cents = 4000, refund_attempt = 1, refund_failed = 1, refund_failed_at = NULL, refund_sent_at = datetime('now', '-1 minute') WHERE id = ${id}`
    );
    expect(await retryPassRefund(db(), id, { by: 'client', send: sendPassMail })).toMatchObject({ ok: false, status: 409, error: expect.stringMatching(/on its way/) });
    expect(refundCalls()).toHaveLength(0);
  });

  it('HIGH P1b: a "refund failed" event during a first refund in flight sends nothing', async () => {
    const t = await makeType();
    const { id } = await bought(t);
    sqlite.exec(`UPDATE class_passes SET cancel_by = '2020-01-01' WHERE id = ${id}`);
    const err = quiet();
    stripe.refundSilent = 1;
    await refundPass(db(), id, { by: 'client', send: sendPassMail });
    await event('charge.refund.updated', { id: 're_x', payment_intent: row(id).payment_intent_id, status: 'canceled' });
    expect(await retryPassRefund(db(), id, { by: 'client', send: sendPassMail })).toMatchObject({ ok: false, status: 409 });
    expect(refundCalls()).toHaveLength(1);
    err.mockRestore();
  });

  it('Hardening: no answer is resent under the SAME key, after 10 silent minutes; a refusal under a new one', async () => {
    const t = await makeType();
    const { id } = await bought(t);
    sqlite.exec(`UPDATE class_passes SET cancel_by = '2020-01-01' WHERE id = ${id}`);
    const err = quiet();
    stripe.refundSilent = 1;
    await refundPass(db(), id, { by: 'client', send: sendPassMail });
    expect(row(id)).toMatchObject({ status: 'refunding', refund_failed: 0 });
    sqlite.exec(`UPDATE class_passes SET refund_sent_at = datetime('now', '-11 minutes') WHERE id = ${id}`);
    expect((await retryPassRefund(db(), id, { by: 'client', send: sendPassMail })).ok).toBe(true);
    expect(refundCalls()).toEqual([`class-pass-refund-testcandles-${id}-1`, `class-pass-refund-testcandles-${id}-1`]);
    expect(row(id)).toMatchObject({ status: 'refunded', refund_attempt: 1 });
    err.mockRestore();
  });

  it('MED P2: a refund whose failure was never written (D1 error) isn’t stuck: a day later it is sent again, once', async () => {
    const t = await makeType();
    const { id } = await bought(t);
    sqlite.exec(`UPDATE class_passes SET cancel_by = '2020-01-01' WHERE id = ${id}`);
    const err = quiet();
    stripe.refundFails = 1;
    fault.sql = /SET refund_failed = 1, refund_failed_at/;
    await expect(refundPass(db(), id, { by: 'client', send: sendPassMail })).rejects.toThrow();
    fault.sql = null;
    expect(row(id)).toMatchObject({ status: 'refunding', refund_failed: 0 });
    sqlite.exec(`UPDATE class_passes SET refund_sent_at = datetime('now', '-1 day') WHERE id = ${id}`);
    expect((await retryPassRefund(db(), id, { by: 'client', send: sendPassMail })).ok).toBe(true);
    expect(stripe.refunds).toHaveLength(1);
    expect(row(id).status).toBe('refunded');
    err.mockRestore();
  });

  it('MED P3: a tax reversal that fails while more is refunded is never lost; a held lease only holds until it ends', async () => {
    await saveTaxSettings(db(), { enabled: true, pickupAddress: { line1: '1 Main St', city: 'Chico', state: 'CA', postal_code: '95926', country: 'US' } } as never);
    const t = await makeType();
    const { id } = await bought(t);
    sqlite.exec(`UPDATE class_passes SET refunded_cents = 2500 WHERE id = ${id}`);
    const err = quiet();
    stripe.reverseFails = 1;
    const a = cp.syncPassTax(db(), id);
    await new Promise((r) => setTimeout(r, 2));
    // A second dashboard refund lands while A's reversal is at Stripe; B finds the lease held and leaves it.
    sqlite.exec(`UPDATE class_passes SET refunded_cents = 5000 WHERE id = ${id}`);
    await cp.syncPassTax(db(), id);
    await a;
    expect(row(id)).toMatchObject({ tax_reversed_cents: 0, tax_sync_until: null });
    await cp.syncPassTax(db(), id);
    expect(row(id).tax_reversed_cents).toBe(5000);
    // The failed 0→2500 is sent again exactly first (its answer may have been lost), then 2500→5000: 5000 in all.
    expect(stripe.calls.filter((c) => c.kind === 'reverse').map((c) => c.arg)).toEqual([
      { tx: 'tax_tx_1', id, cents: 2500, upTo: 2500 },
      { tx: 'tax_tx_1', id, cents: 2500, upTo: 2500 },
      { tx: 'tax_tx_1', id, cents: 2500, upTo: 5000 },
    ]);
    // A crash leaves a lease behind: nothing until it ends, then it goes on.
    sqlite.exec(`UPDATE class_passes SET refunded_cents = 6000, tax_sync_until = datetime('now', '+1 minute') || '#x' WHERE id = ${id}`);
    await cp.syncPassTax(db(), id);
    expect(row(id).tax_reversed_cents).toBe(5000);
    sqlite.exec(`UPDATE class_passes SET tax_sync_until = datetime('now', '-1 minute') || '#x' WHERE id = ${id}`);
    await cp.syncPassTax(db(), id);
    expect(row(id).tax_reversed_cents).toBe(6000);
    err.mockRestore();
  });

  it('MED P5: starts that fail (and cancel themselves) don’t count toward the address’s limit', async () => {
    const t = await makeType({ priceCents: 1000 });
    const from = { 'cf-connecting-ip': '10.8.8.8' };
    const start = (e: string, extra: Record<string, unknown> = {}) =>
      buyRoute.POST(new Request('http://localhost/api/class-passes/buy', json({ typeId: t, holderName: 'R', holderEmail: e, ...extra }, from)));
    const err = quiet();
    // Tax switched on with no pickup address: the payment can't be set up, the purchase cancels itself.
    await saveTaxSettings(db(), { enabled: true, pickupAddress: { line1: '', city: '', state: '', postal_code: '', country: 'US' } } as never);
    for (let i = 0; i < 7; i++) expect((await start(`x${i}@example.com`)).status).toBe(503);
    await saveTaxSettings(db(), { enabled: false, pickupAddress: { line1: '', city: '', state: '', postal_code: '', country: 'US' } } as never);
    expect((await start('ok@example.com')).status).toBe(200);
    err.mockRestore();
  });

  it('MED P5b: a corrected form that replaces this page’s earlier purchase doesn’t count again', async () => {
    const t = await makeType({ priceCents: 1000 });
    const from = { 'cf-connecting-ip': '10.9.1.1' };
    let view: string | undefined;
    for (let i = 0; i < 9; i++) {
      const res = await buyRoute.POST(new Request('http://localhost/api/class-passes/buy', json({ typeId: t, holderName: 'R', holderEmail: `typo${i}@example.com`, replaces: view }, from)));
      expect(res.status).toBe(200);
      view = ((await res.json()) as { data: { viewToken: string } }).data.viewToken;
    }
    expect(sqlite.prepare(`SELECT status, COUNT(*) AS n FROM class_passes GROUP BY status ORDER BY status`).all()).toEqual([
      { status: 'cancelled', n: 8 },
      { status: 'pending_payment', n: 1 },
    ]);
  });

  it('LOW: a failed-refund flag clears when the refund is made again (more refunded), or by the admin', async () => {
    const t = await makeType();
    const { id } = await bought(t);
    const err = quiet();
    const pi = row(id).payment_intent_id as string;
    await dashboard(pi, 2500);
    stripe.refunds[0].status = 'failed';
    await event('charge.refund.updated', { id: stripe.refunds[0].id, payment_intent: pi, status: 'failed' });
    expect(row(id).refund_failed).toBe(1);
    // A stale snapshot of the old total changes nothing: nothing stands.
    await event('charge.refunded', { id: 'ch_1', payment_intent: pi, amount_refunded: 2500 });
    expect(row(id).refund_failed).toBe(1);
    // Refunded again by hand, more than was counted: the flag goes.
    await dashboard(pi, 5000);
    expect(row(id).refund_failed).toBe(0);
    await event('charge.refund.updated', { id: 're_2', payment_intent: row(id).payment_intent_id, status: 'failed' });
    const clear = () => adminPass.POST(new Request(`http://localhost/api/admin/class-passes/${id}`, json({ action: 'cleared' }, { origin: BASE })), { params: Promise.resolve({ id: String(id) }) });
    expect((await clear()).status).toBe(200);
    expect(row(id).refund_failed).toBe(0);
    expect((await clear()).status).toBe(409);
    err.mockRestore();
  });
});

describe('review round 4: the probes, now asserting the fixes', () => {
  const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => {});
  async function startRefund() {
    const t = await makeType();
    const { id } = await bought(t);
    sqlite.exec(`UPDATE class_passes SET cancel_by = '2020-01-01' WHERE id = ${id}`);
    const quote = (await cp.refundQuote(db(), (await cp.getPass(db(), id))!)).cents;
    return { id, quote, go: () => refundPass(db(), id, { by: 'client', send: sendPassMail, expectCents: quote }) };
  }
  const keys = () => stripe.calls.filter((c) => c.kind === 'refund').map((c) => String(c.arg.idempotencyKey).split('-').pop());
  const silentFor = (id: number, minutes: number) => sqlite.exec(`UPDATE class_passes SET refund_sent_at = datetime('now', '-${minutes} minutes') WHERE id = ${id}`);

  it('N1: our refund lands (answer lost) and later fails at Stripe: Check sees it failed and sends a new attempt, never a replay', async () => {
    const err = quiet();
    const { id, quote, go } = await startRefund();
    stripe.refundLost = 1;
    await go();
    stripe.refunds[0].status = 'failed'; // failed at Stripe; its event never reached us
    silentFor(id, 11);
    expect(await retryPassRefund(db(), id, { by: 'client', send: sendPassMail })).toEqual({ ok: true, cents: quote });
    expect(keys()).toEqual(['1', '2']);
    expect(stripe.refunds.filter((r) => r.status === 'succeeded').reduce((n, r) => n + r.amount, 0)).toBe(quote);
    expect(row(id)).toMatchObject({ status: 'refunded', refund_attempt: 2 });
    err.mockRestore();
  });

  it('N1b: a failure event for the current attempt, then an old charge.refunded snapshot: still refused, never "refunded"', async () => {
    const err = quiet();
    const { id, quote, go } = await startRefund();
    stripe.refundSilent = 1;
    await go();
    const pi = row(id).payment_intent_id;
    // An older attempt's failure changes nothing.
    await event('charge.refund.updated', { id: 're_old', payment_intent: pi, status: 'failed', metadata: { class_pass_id: String(id), attempt: '0' } });
    expect(row(id).refund_failed).toBe(0);
    await event('charge.refund.updated', { id: 're_1', payment_intent: pi, status: 'failed', metadata: { class_pass_id: String(id), attempt: '1' } });
    expect(row(id)).toMatchObject({ status: 'refunding', refund_failed: 1 });
    await event('charge.refunded', { id: 'ch_1', payment_intent: pi, amount_refunded: quote });
    expect(row(id)).toMatchObject({ status: 'refunding', refund_failed: 1, refunded_cents: 0 });
    err.mockRestore();
  });

  it('N2: a 5xx, 409 or 429 is no answer (same key later); only another 4xx is a refusal (new key)', async () => {
    const err = quiet();
    for (const status of [500, 502, 409, 429]) {
      const { id, go } = await startRefund();
      stripe.calls.length = 0;
      stripe.refundError = status;
      await go();
      expect(row(id), String(status)).toMatchObject({ status: 'refunding', refund_failed: 0 });
      expect((await retryPassRefund(db(), id, { by: 'client', send: sendPassMail })).ok, String(status)).toBe(false);
      expect(keys(), String(status)).toEqual(['1']);
    }
    const { id, go } = await startRefund();
    stripe.calls.length = 0;
    stripe.refundError = 402;
    await go();
    expect(row(id)).toMatchObject({ refund_failed: 1 });
    expect((await retryPassRefund(db(), id, { by: 'client', send: sendPassMail })).ok).toBe(true);
    expect(keys()).toEqual(['1', '2']);
    err.mockRestore();
  });

  it('N3: a dashboard partial refund while ours is silent is seen as "refunded outside": ours is not sent on top', async () => {
    const err = quiet();
    const { id, go } = await startRefund();
    stripe.refundSilent = 1;
    await go();
    const pi = row(id).payment_intent_id as string;
    stripe.refunds.push({ id: 're_dash', pi, amount: 1000, status: 'succeeded', metadata: {} });
    await event('charge.refunded', { id: 'ch_1', payment_intent: pi, amount_refunded: 1000 });
    expect(row(id)).toMatchObject({ status: 'refunding', refunded_cents: 0 });
    silentFor(id, 11);
    expect(await retryPassRefund(db(), id, { by: 'client', send: sendPassMail })).toMatchObject({ ok: false, status: 409, error: expect.stringMatching(/outside/) });
    expect(keys()).toEqual(['1']);
    err.mockRestore();
  });

  it('N4: a tax reversal whose answer was lost is sent again exactly before a later total; a taken reference counts as done', async () => {
    await saveTaxSettings(db(), { enabled: true, pickupAddress: { line1: '1 Main St', city: 'Chico', state: 'CA', postal_code: '95926', country: 'US' } } as never);
    const t = await makeType();
    const { id } = await bought(t);
    const err = quiet();
    sqlite.exec(`UPDATE class_passes SET refunded_cents = 2500 WHERE id = ${id}`);
    stripe.reverseLost = 1;
    await cp.syncPassTax(db(), id);
    expect(row(id)).toMatchObject({ tax_reversed_cents: 0, tax_reverse_to: 2500 });
    sqlite.exec(`UPDATE class_passes SET refunded_cents = 5000 WHERE id = ${id}`);
    stripe.reverseDup = 1; // a day later: Stripe answers that the reference is taken (it went through)
    await cp.syncPassTax(db(), id);
    expect(row(id)).toMatchObject({ tax_reversed_cents: 5000, tax_reverse_to: null });
    expect(stripe.calls.filter((c) => c.kind === 'reverse').map((c) => c.arg)).toEqual([
      { tx: 'tax_tx_1', id, cents: 2500, upTo: 2500 },
      { tx: 'tax_tx_1', id, cents: 2500, upTo: 2500 },
      { tx: 'tax_tx_1', id, cents: 2500, upTo: 5000 },
    ]);
    err.mockRestore();
  });
});

describe('review round 5: the probes, now asserting the fixes', () => {
  const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => {});
  const tax = () =>
    saveTaxSettings(db(), { enabled: true, pickupAddress: { line1: '1 Main St', city: 'Chico', state: 'CA', postal_code: '95926', country: 'US' } } as never);

  it('HIGH P4: attempt 1 fails late after attempt 2 refunded the money: the pass is not flagged (no manual double refund)', async () => {
    const err = quiet();
    const t = await makeType();
    const { id } = await bought(t);
    sqlite.exec(`UPDATE class_passes SET cancel_by = '2020-01-01' WHERE id = ${id}`);
    stripe.refundLost = 1;
    await refundPass(db(), id, { by: 'client', send: sendPassMail });
    stripe.refunds[0].status = 'failed';
    sqlite.exec(`UPDATE class_passes SET refund_sent_at = datetime('now', '-11 minutes') WHERE id = ${id}`);
    expect((await retryPassRefund(db(), id, { by: 'client', send: sendPassMail })).ok).toBe(true);
    expect(row(id)).toMatchObject({ status: 'refunded', refund_attempt: 2 });
    const pi = row(id).payment_intent_id;
    await event('charge.refund.updated', { id: 're_1', payment_intent: pi, status: 'failed', metadata: { class_pass_id: String(id), attempt: '1' } });
    expect(row(id).refund_failed).toBe(0);
    // The attempt that went through failing, or a refund that isn't ours, is still flagged.
    await event('charge.refund.updated', { id: 're_2', payment_intent: pi, status: 'failed', metadata: { class_pass_id: String(id), attempt: '2' } });
    expect(row(id).refund_failed).toBe(1);
    sqlite.exec(`UPDATE class_passes SET refund_failed = 0 WHERE id = ${id}`);
    await event('charge.refund.updated', { id: 're_dash', payment_intent: pi, status: 'failed' });
    expect(row(id).refund_failed).toBe(1);
    err.mockRestore();
  });

  it('LOW P5: a refusal recorded just before our refund is recorded wins: it stays refunding', async () => {
    const err = quiet();
    const t = await makeType();
    const { id } = await bought(t);
    sqlite.exec(`UPDATE class_passes SET cancel_by = '2020-01-01' WHERE id = ${id}`);
    // Stripe answers yes, but right before finish records it the refusal of this attempt lands.
    fault.before = {
      sql: /SET status = 'refunded', refund_failed = 0, refunded_at/,
      run: () => void sqlite.exec(`UPDATE class_passes SET refund_failed = 1, refund_failed_at = datetime('now') WHERE id = ${id}`),
    };
    expect(await refundPass(db(), id, { by: 'client', send: sendPassMail })).toMatchObject({ ok: false, status: 409 });
    expect(row(id)).toMatchObject({ status: 'refunding', refund_failed: 1 });
    err.mockRestore();
  });

  it('LOW P12: a sync whose lease ran out neither pins a target nor records a reversal; the next one finishes it once', async () => {
    await tax();
    const t = await makeType();
    const { id } = await bought(t);
    const err = quiet();
    sqlite.exec(`UPDATE class_passes SET refunded_cents = 2500 WHERE id = ${id}`);
    // The lease is taken over right before the target would be pinned: nothing is sent.
    fault.before = { sql: /SET tax_reverse_to = \? WHERE id = \? AND tax_sync_until = \?/, run: () => void sqlite.exec(`UPDATE class_passes SET tax_sync_until = 'z#other' WHERE id = ${id}`) };
    await cp.syncPassTax(db(), id);
    expect(stripe.calls.filter((c) => c.kind === 'reverse')).toHaveLength(0);
    expect(row(id)).toMatchObject({ tax_reverse_to: null, tax_reversed_cents: 0 });
    // Taken over while the reversal is at Stripe: it isn't recorded by the stale sync…
    sqlite.exec(`UPDATE class_passes SET tax_sync_until = NULL WHERE id = ${id}`);
    fault.before = { sql: /SET tax_reversed_cents = MAX\(tax_reversed_cents, \?\), tax_reverse_to = NULL/, run: () => void sqlite.exec(`UPDATE class_passes SET tax_sync_until = 'z#other' WHERE id = ${id}`) };
    await cp.syncPassTax(db(), id);
    expect(row(id)).toMatchObject({ tax_reverse_to: 2500, tax_reversed_cents: 0 });
    // …and the next sync resends that same target, which Stripe says is already done.
    sqlite.exec(`UPDATE class_passes SET tax_sync_until = NULL WHERE id = ${id}`);
    stripe.reverseDup = 1;
    await cp.syncPassTax(db(), id);
    expect(row(id)).toMatchObject({ tax_reverse_to: null, tax_reversed_cents: 2500 });
    expect(stripe.calls.filter((c) => c.kind === 'reverse').map((c) => c.arg.upTo)).toEqual([2500, 2500]);
    err.mockRestore();
  });

  it('LOW: "does not exist" from Stripe Tax is not "already done"', async () => {
    await tax();
    const t = await makeType();
    const { id } = await bought(t);
    const err = quiet();
    sqlite.exec(`UPDATE class_passes SET refunded_cents = 2500 WHERE id = ${id}`);
    stripe.reverseError = 'The original transaction reference does not exist.';
    await cp.syncPassTax(db(), id);
    expect(row(id)).toMatchObject({ tax_reversed_cents: 0, tax_reverse_to: 2500 });
    err.mockRestore();
  });
});

describe('master merge: the Stripe account a payment was made under', () => {
  it('records it on the pass; a 404 stops an unpaid purchase only under that same account and mode', async () => {
    const t = await makeType({ priceCents: 1000 });
    const id = idOf((await buy(t)).body.data!.viewToken);
    expect(row(id).stripe_account).toBe('acct_test:test');
    stripe.pis.delete(row(id).payment_intent_id as string);
    sqlite.exec(`UPDATE class_passes SET created_at = datetime('now', '-20 minutes')`);
    const opts = (account: string | null) => ({
      base: BASE,
      lookup: async (pi: string) => stripe.pis.get(pi) ?? ('missing' as const),
      cancel: async () => true,
      account: async () => account,
      before: new Date(Date.now() - 15 * 60_000),
      limit: 5,
    });
    // Another key (rotated, or live instead of test): unknown, left.
    expect(await cp.settleUnpaidPasses(db(), sendPassMail, opts('acct_test:live'))).toMatchObject({ stopped: 0 });
    expect(row(id).status).toBe('pending_payment');
    sqlite.exec(`UPDATE class_passes SET checked_at = NULL`);
    expect(await cp.settleUnpaidPasses(db(), sendPassMail, opts(null))).toMatchObject({ stopped: 0 });
    sqlite.exec(`UPDATE class_passes SET checked_at = NULL`);
    expect(await cp.settleUnpaidPasses(db(), sendPassMail, opts('acct_test:test'))).toMatchObject({ stopped: 1 });
    expect(row(id).status).toBe('cancelled');
  });

  it('a replaced purchase Stripe doesn’t know is stopped only under its own account', async () => {
    const t = await makeType({ priceCents: 1000 });
    const a = await buy(t);
    const ida = idOf(a.body.data!.viewToken);
    stripe.pis.delete(row(ida).payment_intent_id as string);
    stripe.account = 'acct_other:test';
    await buy(t, 'robin@example.com', { replaces: a.body.data!.viewToken });
    expect(row(ida).status).toBe('pending_payment');
    stripe.account = 'acct_test:test';
    await buy(t, 'robin@example.com', { replaces: a.body.data!.viewToken });
    expect(row(ida).status).toBe('cancelled');
  });
});

describe('review round 6: the probes, now asserting the fixes', () => {
  const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => {});

  it('HIGH F2: a stale charge.refunded from a failed attempt can\u2019t complete the next one', async () => {
    const err = quiet();
    const t = await makeType();
    const { id } = await bought(t);
    sqlite.exec(`UPDATE class_passes SET cancel_by = '2020-01-01' WHERE id = ${id}`);
    const quote = (await cp.refundQuote(db(), (await cp.getPass(db(), id))!)).cents;
    // Attempt 1 lands (answer lost), then fails at Stripe, and its failure is recorded.
    stripe.refundLost = 1;
    await refundPass(db(), id, { by: 'client', send: sendPassMail });
    stripe.refunds[0].status = 'failed';
    const pi = row(id).payment_intent_id as string;
    await event('charge.refund.updated', { id: stripe.refunds[0].id, payment_intent: pi, status: 'failed', amount: quote, metadata: { class_pass_id: String(id), attempt: '1' } });
    expect(row(id)).toMatchObject({ status: 'refunding', refund_failed: 1 });
    // Try again: attempt 2 doesn't reach Stripe.
    stripe.refundSilent = 1;
    await retryPassRefund(db(), id, { by: 'client', send: sendPassMail });
    expect(row(id)).toMatchObject({ status: 'refunding', refund_attempt: 2, refund_failed: 0 });
    // Stripe redelivers attempt 1's old charge.refunded with the full amount: nothing stands, so nothing is recorded.
    mail.sent.length = 0;
    expect((await event('charge.refunded', { id: 'ch_1', payment_intent: pi, amount_refunded: quote })).status).toBe(200);
    expect(row(id)).toMatchObject({ status: 'refunding', refunded_cents: 0 });
    expect(mail.sent.filter((m) => m.kind === 'class_pass_refund')).toHaveLength(0);
    // Stripe can't be asked: 500, so it sends the event again.
    stripe.listDown = true;
    expect((await event('charge.refunded', { id: 'ch_1', payment_intent: pi, amount_refunded: quote })).status).toBe(500);
    err.mockRestore();
  });

  it('F1: a refusal recorded after Check read the pass (its refund still pending in the list) wins', async () => {
    const err = quiet();
    const t = await makeType();
    const { id } = await bought(t);
    sqlite.exec(`UPDATE class_passes SET cancel_by = '2020-01-01' WHERE id = ${id}`);
    stripe.refundLost = 1;
    await refundPass(db(), id, { by: 'client', send: sendPassMail });
    stripe.refunds[0].status = 'pending';
    // Right before Check records it, the failure of this attempt lands.
    fault.before = {
      sql: /SET status = 'refunded', refund_failed = 0, refunded_at = COALESCE\(refunded_at, \?\), refunded_cents = MAX\(refunded_cents \+ refund_cents, \?\)/,
      run: () => void sqlite.exec(`UPDATE class_passes SET refund_failed = 1, refund_failed_at = datetime('now') WHERE id = ${id}`),
    };
    expect(await retryPassRefund(db(), id, { by: 'client', send: sendPassMail })).toMatchObject({ ok: false, status: 409 });
    expect(row(id)).toMatchObject({ status: 'refunding', refund_failed: 1 });
    err.mockRestore();
  });

  it('F3: the admin is told which refund failed, and for how much', async () => {
    const err = quiet();
    const t = await makeType();
    const { id } = await bought(t);
    await dashboard(row(id).payment_intent_id as string, 2500);
    await event('charge.refund.updated', { id: 're_abc', payment_intent: row(id).payment_intent_id, status: 'failed', amount: 2500 });
    expect(row(id)).toMatchObject({ refund_failed: 1, refund_failed_ref: 're_abc for $25.00' });
    err.mockRestore();
  });
});

describe('review round 7: the probes, now asserting the fixes', () => {
  const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => {});

  it('HIGH N1 (P10): a failed dashboard refund\u2019s stale charge.refunded neither clears the flag nor counts', async () => {
    await saveTaxSettings(db(), { enabled: true, pickupAddress: { line1: '1 Main St', city: 'Chico', state: 'CA', postal_code: '95926', country: 'US' } } as never);
    const err = quiet();
    const t = await makeType();
    const { id } = await bought(t);
    sqlite.exec(`UPDATE class_passes SET cancel_by = '2020-01-01' WHERE id = ${id}`);
    const c = await aClass();
    const d = await cl.addDate(db(), c, { start: '2099-03-20T10:00', end: '2099-03-20T12:00' }, TZ);
    if (!d.ok) throw new Error(d.error);
    passBooking(id, c, d.id);
    const ours = (await refundPass(db(), id, { by: 'client', send: sendPassMail })) as { ok: true; cents: number };
    expect(row(id)).toMatchObject({ status: 'refunded', refunded_cents: ours.cents });
    const pi = row(id).payment_intent_id as string;
    // A dashboard refund of 1000 is made and fails; its failure arrives first, its stale charge.refunded second.
    stripe.refunds.push({ id: 're_dash', pi, amount: 1000, status: 'failed', metadata: {} });
    await event('charge.refund.updated', { id: 're_dash', payment_intent: pi, status: 'failed', amount: 1000 });
    expect(row(id).refund_failed).toBe(1);
    await event('charge.refunded', { id: 'ch_1', payment_intent: pi, amount_refunded: ours.cents + 1000 });
    expect(row(id)).toMatchObject({ refund_failed: 1, refunded_cents: ours.cents, tax_reversed_cents: ours.cents });
    err.mockRestore();
  });

  it('HIGH N1: an active pass isn\u2019t closed by a dashboard refund that failed (events out of order)', async () => {
    const err = quiet();
    const t = await makeType();
    const { id } = await bought(t);
    const pi = row(id).payment_intent_id as string;
    stripe.refunds.push({ id: 're_dash', pi, amount: 1000, status: 'failed', metadata: {} });
    await event('charge.refund.updated', { id: 're_dash', payment_intent: pi, status: 'failed', amount: 1000 });
    await event('charge.refunded', { id: 'ch_1', payment_intent: pi, amount_refunded: 1000 });
    expect(row(id)).toMatchObject({ status: 'active', refunded_cents: 0 });
    expect(await cp.passBalance(db(), id)).toBe(5);
    err.mockRestore();
  });

  it('MED N2 (P6): ours unanswered and the client refunds more in the dashboard: what really went back is recorded and told', async () => {
    const err = quiet();
    const t = await makeType();
    const { id } = await bought(t);
    sqlite.exec(`UPDATE class_passes SET cancel_by = '2020-01-01' WHERE id = ${id}`);
    const c = await aClass();
    const d = await cl.addDate(db(), c, { start: '2099-03-20T10:00', end: '2099-03-20T12:00' }, TZ);
    if (!d.ok) throw new Error(d.error);
    passBooking(id, c, d.id);
    stripe.refundSilent = 1;
    await refundPass(db(), id, { by: 'client', send: sendPassMail });
    expect(row(id)).toMatchObject({ status: 'refunding', refund_cents: 8000 });
    mail.sent.length = 0;
    await dashboard(row(id).payment_intent_id as string, 10000);
    expect(row(id)).toMatchObject({ status: 'refunded', refunded_cents: 10000 });
    expect(mail.sent.find((m) => m.kind === 'class_pass_refund')?.text).toMatch(/\$100\.00/);
    err.mockRestore();
  });

  it('MED N2: Check finds more refunded in all than ours and records that', async () => {
    const err = quiet();
    const t = await makeType();
    const { id } = await bought(t);
    sqlite.exec(`UPDATE class_passes SET cancel_by = '2020-01-01' WHERE id = ${id}`);
    const c = await aClass();
    const d = await cl.addDate(db(), c, { start: '2099-03-20T10:00', end: '2099-03-20T12:00' }, TZ);
    if (!d.ok) throw new Error(d.error);
    passBooking(id, c, d.id);
    stripe.refundSilent = 1;
    await refundPass(db(), id, { by: 'client', send: sendPassMail });
    stripe.refunds.push({ id: 're_dash', pi: row(id).payment_intent_id as string, amount: 10000, status: 'succeeded', metadata: {} });
    expect(await retryPassRefund(db(), id, { by: 'client', send: sendPassMail })).toEqual({ ok: true, cents: 10000 });
    expect(row(id)).toMatchObject({ status: 'refunded', refunded_cents: 10000 });
    err.mockRestore();
  });

  it('NEW-1: a key that may not read refunds: a dashboard refund on an active pass still closes it (from the event), with a note', async () => {
    await saveTaxSettings(db(), { enabled: true, pickupAddress: { line1: '1 Main St', city: 'Chico', state: 'CA', postal_code: '95926', country: 'US' } } as never);
    const t = await makeType();
    const { id } = await bought(t);
    const err = quiet();
    stripe.listRefused = true;
    const r = await event('charge.refunded', { id: 'ch_1', payment_intent: row(id).payment_intent_id, amount_refunded: 2500 });
    expect(r.status).toBe(200);
    expect(row(id)).toMatchObject({ status: 'refunded', refunded_cents: 2500, tax_reversed_cents: 2500, refund_note: expect.stringMatching(/can\u2019t read refunds/) });
    expect(await cp.passBalance(db(), id)).toBe(0);
    expect(err.mock.calls.some((c) => String(c[0]).includes('CAN\u2019T READ REFUNDS'))).toBe(true);
    // An older, smaller snapshot never lowers it.
    await event('charge.refunded', { id: 'ch_1', payment_intent: row(id).payment_intent_id, amount_refunded: 1000 });
    expect(row(id).refunded_cents).toBe(2500);
    err.mockRestore();
  });

  it('NEW-1: a refund of ours under such a key waits for Check, which explains; nothing is sent', async () => {
    const t = await makeType();
    const { id } = await bought(t);
    const err = quiet();
    sqlite.exec(`UPDATE class_passes SET status = 'refunding', refund_cents = 4000, refund_attempt = 1, refund_sent_at = datetime('now', '-1 hour') WHERE id = ${id}`);
    stripe.listRefused = true;
    expect((await event('charge.refunded', { id: 'ch_1', payment_intent: row(id).payment_intent_id, amount_refunded: 4000 })).status).toBe(200);
    expect(row(id)).toMatchObject({ status: 'refunding', refunded_cents: 0, refund_note: expect.stringMatching(/Not checked/) });
    expect(await retryPassRefund(db(), id, { by: 'client', send: sendPassMail })).toMatchObject({ ok: false, status: 502, error: expect.stringMatching(/permission/) });
    expect(stripe.calls.filter((c) => c.kind === 'refund')).toHaveLength(0);
    err.mockRestore();
  });

  it('NEW-1: listRefunds reads 401, 403 and 404 as refused (an answer), 500, 429 and no answer as "ask again"', async () => {
    const real = await vi.importActual<typeof import('@/lib/stripe')>('@/lib/stripe');
    const spy = vi.spyOn(globalThis, 'fetch');
    for (const [status, want] of [[401, 'refused'], [403, 'refused'], [404, 'refused'], [500, null], [429, null], [409, null]] as const) {
      spy.mockResolvedValueOnce(new Response('{}', { status }));
      expect(await real.listRefunds('pi_x', 'sk_test_x'), String(status)).toBe(want);
    }
    spy.mockRejectedValueOnce(new Error('timeout'));
    expect(await real.listRefunds('pi_x', 'sk_test_x')).toBeNull();
    spy.mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: 're_1', amount: 100, status: 'succeeded' }] }), { status: 200 }));
    expect(await real.listRefunds('pi_x', 'sk_test_x')).toEqual([{ id: 're_1', amount: 100, status: 'succeeded' }]);
    spy.mockRestore();
  });
});

describe('booking with a pass (part B)', () => {
  /** A site-local "YYYY-MM-DDTHH:MM" this many hours from now (LA time; the tests run in UTC). */
  const localIn = (hours: number) => {
    const d = new Date(Date.now() + hours * 3_600_000);
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((x) => [x.type, x.value]));
    return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
  };
  async function classOn(hours: number, over: Record<string, unknown> = {}) {
    const r = await cl.saveClass(db(), { name: `Wheel ${Math.random()}`, price: '45', seats: 8, pay: 'online', ...over }, { isImage: () => true, canPayOnline: true });
    if (!r.ok) throw new Error(r.error);
    const start = localIn(hours);
    const d = await cl.addDate(db(), r.id, { start, end: localIn(hours + 2) }, TZ);
    if (!d.ok) throw new Error(d.error);
    return { id: r.id, dateId: d.id };
  }
  const bookWith = async (c: { id: number; dateId: number | null }, code: string, email = 'robin@example.com', seats = 1) => {
    const res = await bookRoute.POST(new Request('http://localhost/api/classes/book', json({ classId: c.id, dateId: c.dateId, seats, name: 'Robin', email, passCode: code })));
    return { status: res.status, body: (await res.json()) as { success: boolean; error?: string; data?: { token: string; status: string } } };
  };
  const bookingRow = (id: number) => sqlite.prepare('SELECT status, pass_id, amount_cents, pay FROM bookings WHERE id = ?').all(id)[0];
  const lastBooking = () => (sqlite.prepare('SELECT MAX(id) AS id FROM bookings').all()[0] as { id: number }).id;

  it('books with the code and the holder’s email: no payment, the seats held on the pass, the email says so', async () => {
    const t = await makeType();
    const { id, code } = await bought(t, 'robin@gmail.com');
    const c = await classOn(72);
    mail.sent.length = 0;
    const r = await bookWith(c, code.toLowerCase().replace(/-/g, ' '), 'r.obin+classes@gmail.com', 2);
    expect(r).toMatchObject({ status: 201, body: { success: true, data: { status: 'booked' } } });
    const b = lastBooking();
    expect(bookingRow(b)).toEqual({ status: 'booked', pass_id: id, amount_cents: 0, pay: 'online' });
    expect(moves(id).at(-1)).toEqual({ kind: 'hold', credits: -2, booking_id: b, reason: null });
    expect(await cp.passBalance(db(), id)).toBe(3);
    expect(stripe.calls.filter((x) => x.kind === 'pi')).toHaveLength(1); // the pass's own, none for the booking
    expect(mail.sent.find((m) => m.kind === 'booking_confirmation')?.text).toMatch(/With your class pass/);
    // Used now: no more 5-day cancel.
    expect((await cp.refundQuote(db(), (await cp.getPass(db(), id))!)).coolingOff).toBe(false);
  });

  it('a booking is paid with a class pass or a gift card, never both at once', async () => {
    const t = await makeType();
    const { code } = await bought(t);
    const c = await classOn(72);
    const res = await bookRoute.POST(new Request('http://localhost/api/classes/book', json({ classId: c.id, dateId: c.dateId, seats: 1, name: 'Robin', email: 'robin@example.com', passCode: code, giftCode: 'ABCDE-FGHJK-MNPQR-STVWX' })));
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error?: string }).error).toMatch(/not both/);
    expect(sqlite.prepare(`SELECT COUNT(*) AS n FROM bookings`).all()).toEqual([{ n: 0 }]);
  });

  it('a code and email that don’t match answer the same, and 5 misses an hour lock the address out', async () => {
    const t = await makeType();
    const { code } = await bought(t);
    const c = await classOn(72);
    const ip = { 'cf-connecting-ip': '10.9.9.9' };
    const tryIt = async (passCode: string, email: string) => {
      const res = await bookRoute.POST(new Request('http://localhost/api/classes/book', json({ classId: c.id, dateId: c.dateId, seats: 1, name: 'X', email, passCode }, ip)));
      return { status: res.status, error: ((await res.json()) as { error?: string }).error };
    };
    const wrongEmail = await tryIt(code, 'someone@example.com');
    const wrongCode = await tryIt('00000-00000-00000-00000', 'robin@example.com');
    expect(wrongEmail).toEqual(wrongCode);
    expect(wrongEmail.status).toBe(403);
    for (let i = 0; i < 3; i++) await tryIt('00000-00000-00000-00000', 'robin@example.com');
    // Locked out by the misses (not the booking form's own limit): even the right code waits.
    expect(await tryIt(code, 'robin@example.com')).toMatchObject({ status: 429, error: expect.stringMatching(/pass codes that didn’t match/) });
    expect(sqlite.prepare(`SELECT COUNT(*) AS n FROM bookings`).all()).toEqual([{ n: 0 }]);
  });

  it('says why its holder can’t book: classes left, a course, a free class, another class, a disputed payment', async () => {
    const wheel = await classOn(72);
    const t = await makeType({ credits: 2, scope: 'chosen', classIds: [wheel.id] });
    const { id, code } = await bought(t);
    expect((await bookWith(wheel, code, 'robin@example.com', 3)).body.error).toMatch(/2 classes left/);
    const other = await classOn(72);
    expect((await bookWith(other, code)).body.error).toMatch(/isn’t for this class/);
    const free = await classOn(72, { price: '0', pay: 'there' });
    expect((await bookWith(free, code)).body.error).toMatch(/free/);
    const course = await cl.saveClass(db(), { name: 'Six weeks', kind: 'course', price: '200', seats: 8 }, { isImage: () => true, canPayOnline: true });
    if (!course.ok) throw new Error(course.error);
    expect((await bookWith({ id: course.id, dateId: null }, code)).body.error).toMatch(/course/i);
    sqlite.exec(`INSERT INTO class_pass_disputes (dispute_id, payment_intent_id, status) VALUES ('dp_1', '${row(id).payment_intent_id}', 'open')`);
    expect((await bookWith(wheel, code)).body.error).toMatch(/can’t be used right now/);
    sqlite.exec(`UPDATE class_pass_disputes SET status = 'won'`);
    expect((await bookWith(wheel, code, 'robin@example.com', 2)).status).toBe(201);
    expect((await bookWith(wheel, code)).body.error).toMatch(/no classes left/);
    expect(sqlite.prepare(`SELECT COUNT(*) AS n FROM bookings WHERE status = 'booked'`).all()).toEqual([{ n: 1 }]);
  });

  it('an unlimited pass: one seat per date, only dates before it ends', async () => {
    const t = await makeType({ name: 'Month', kind: 'term', credits: undefined, termDays: 30, priceCents: 15000 });
    const { id, code } = await bought(t);
    const soon = await classOn(48);
    expect((await bookWith(soon, code, 'robin@example.com', 2)).body.error).toMatch(/one place on each date/);
    expect((await bookWith(soon, code)).status).toBe(201);
    expect(moves(id).at(-1)).toMatchObject({ kind: 'hold', credits: 0 });
    expect((await bookWith(soon, code)).body.error).toMatch(/already has a place on that date/);
    const late = await classOn(24 * 40);
    expect((await bookWith(late, code)).body.error).toMatch(/ends before that date/);
    // Cancelled, the date can be booked with it again.
    await cl.cancelBooking(db(), lastBooking());
    expect((await bookWith(soon, code)).status).toBe(201);
  });

  it('a pass used up meanwhile never books: the booking is cancelled, the seats free', async () => {
    const t = await makeType({ credits: 1 });
    const { id } = await bought(t);
    const c = await classOn(72);
    const target = { classId: c.id, kind: 'class' as const, priceCents: 4500, dateId: c.dateId, startsAt: null, seats: 1 };
    const r1 = await cl.book(db(), { classId: c.id, dateId: c.dateId, seats: 1, name: 'A', email: 'robin@example.com' });
    const r2 = await cl.book(db(), { classId: c.id, dateId: c.dateId, seats: 1, name: 'A', email: 'robin@example.com' });
    if (!r1.ok || !r2.ok) throw new Error('book');
    expect(await pb.holdPass(db(), id, r1.id, target)).toBe(true);
    expect(await pb.holdPass(db(), id, r2.id, target)).toBe(false);
    expect(bookingRow(r2.id)).toMatchObject({ pass_id: null, status: 'pending_payment' });
    expect(await cp.passBalance(db(), id)).toBe(0);
  });

  it('a pass used up between the check and the hold never books: the route cancels the booking it just made', async () => {
    const t = await makeType({ credits: 1 });
    const { id, code } = await bought(t);
    const c = await classOn(72);
    // Right before the booking row goes in, the pass's last class is used elsewhere.
    fault.before = { sql: /INSERT INTO bookings \(class_id/, run: () => void sqlite.exec(`INSERT INTO class_pass_moves (pass_id, kind, credits, reason) VALUES (${id}, 'adjust', -1, 'used elsewhere')`) };
    const r = await bookWith(c, code);
    expect(r.status).toBe(409);
    expect(sqlite.prepare(`SELECT status, pass_id FROM bookings`).all()).toEqual([{ status: 'cancelled', pass_id: null }]);
  });

  it('the hold itself refuses a pass whose payment is disputed', async () => {
    const t = await makeType();
    const { id } = await bought(t);
    const c = await classOn(72);
    const r = await cl.book(db(), { classId: c.id, dateId: c.dateId, seats: 1, name: 'A', email: 'robin@example.com' });
    if (!r.ok) throw new Error('book');
    sqlite.exec(`INSERT INTO class_pass_disputes (dispute_id, payment_intent_id, status) VALUES ('dp_1', '${row(id).payment_intent_id}', 'open')`);
    expect(await pb.holdPass(db(), id, r.id, { classId: c.id, kind: 'class', priceCents: 4500, dateId: c.dateId, startsAt: null, seats: 1 })).toBe(false);
  });

  it('the client cancelling a booking inside the cut-off still gives the class back', async () => {
    const t = await makeType();
    const { id, code } = await bought(t);
    const near = await classOn(10);
    await bookWith(near, code);
    const c = await cl.cancelBooking(db(), lastBooking(), { byOwner: true });
    expect(c.ok && c.booking.passSettle).toBe('released');
    expect(await cp.passBalance(db(), id)).toBe(5);
  });

  it('cancelling: before the cut-off it goes back, after it counts as used, the client’s cancel always gives it back', async () => {
    const t = await makeType();
    const { id, code } = await bought(t);
    const far = await classOn(72);
    const near = await classOn(10); // inside the 24-hour cut-off
    await bookWith(far, code);
    const farBooking = lastBooking();
    await bookWith(near, code);
    const nearBooking = lastBooking();
    expect(await cp.passBalance(db(), id)).toBe(3);
    // The holder cancels the far one: back on the pass.
    const c1 = await cl.cancelBooking(db(), farBooking);
    expect(c1.ok && c1.booking.passSettle).toBe('released');
    expect(await cp.passBalance(db(), id)).toBe(4);
    // The near one: counts as used.
    const c2 = await cl.cancelBooking(db(), nearBooking);
    expect(c2.ok && c2.booking.passSettle).toBe('used');
    expect(await cp.passBalance(db(), id)).toBe(4);
    expect(moves(id).slice(-2).map((m) => (m as { kind: string }).kind)).toEqual(['release', 'charge']);
    // The client gives the used one back.
    sqlite.exec(`UPDATE bookings SET status = 'booked' WHERE id = ${nearBooking}`);
    const c3 = await cl.cancelBooking(db(), nearBooking, { byOwner: true });
    expect(c3.ok && c3.booking.passSettle).toBe('given back');
    expect(await cp.passBalance(db(), id)).toBe(5);
    // Never twice.
    sqlite.exec(`UPDATE bookings SET status = 'booked' WHERE id = ${nearBooking}`);
    const c4 = await cl.cancelBooking(db(), nearBooking, { byOwner: true });
    expect(c4.ok && c4.booking.passSettle).toBeNull();
    expect(await cp.passBalance(db(), id)).toBe(5);
  });

  it('the cancel email and the client cancelling a date', async () => {
    const t = await makeType();
    const { id, code } = await bought(t);
    const c = await classOn(72);
    const r = await bookWith(c, code);
    mail.sent.length = 0;
    const tok = r.body.data!.token;
    await bookingCancelRoute.POST(new Request(`http://localhost/api/booking/${tok}/cancel`, { method: 'POST', headers: { 'cf-connecting-ip': '10.3.3.3' } }), { params: Promise.resolve({ token: tok }) });
    expect(mail.sent.find((m) => m.kind === 'booking_cancelled')?.text).toMatch(/doesn’t count against your class pass/);
    await bookWith(c, code);
    expect(await cp.passBalance(db(), id)).toBe(4);
    await cl.cancelDate(db(), c.dateId);
    expect(await cp.passBalance(db(), id)).toBe(5);
  });

  it('the daily job charges a pass booking once its class has ended (attended or a no-show)', async () => {
    const t = await makeType();
    const { id, code } = await bought(t);
    const c = await classOn(48);
    await bookWith(c, code);
    const b = lastBooking();
    expect(await pb.chargeEndedPassBookings(db())).toBe(0);
    const later = new Date(Date.now() + 72 * 3_600_000);
    expect(await pb.chargeEndedPassBookings(db(), later)).toBe(1);
    expect(await pb.chargeEndedPassBookings(db(), later)).toBe(0);
    expect(moves(id).at(-1)).toMatchObject({ kind: 'charge', credits: 0, booking_id: b, reason: 'class held' });
    expect(await cp.passBalance(db(), id)).toBe(4);
    // One charged already doesn't stop the next one ending from being charged.
    const c2 = await classOn(96);
    await bookWith(c2, code);
    expect(await pb.chargeEndedPassBookings(db(), new Date(Date.now() + 120 * 3_600_000))).toBe(1);
  });

  it('passes stay usable after the client stops selling, while someone holds one; never where passes can’t be sold', async () => {
    const t = await makeType();
    expect(await cp.passesUsable(db())).toBe(true);
    sqlite.exec('UPDATE class_pass_settings SET enabled = 0');
    expect(await cp.passesUsable(db())).toBe(false);
    sqlite.exec('UPDATE class_pass_settings SET enabled = 1');
    await bought(t);
    sqlite.exec('UPDATE class_pass_settings SET enabled = 0');
    expect(await cp.passesUsable(db())).toBe(true);
    flag.on = false;
    expect(await cp.passesUsable(db())).toBe(false);
  });
});

describe('review of part B (#138): the probes, now asserting the fixes', () => {
  const localIn = (hours: number) => {
    const d = new Date(Date.now() + hours * 3_600_000);
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((x) => [x.type, x.value]));
    return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
  };
  /** A class with one date `hours` from now, `long` hours long. */
  async function classOn(hours: number, long = 2) {
    const r = await cl.saveClass(db(), { name: `Wheel ${Math.random()}`, price: '45', seats: 8, pay: 'online' }, { isImage: () => true, canPayOnline: true });
    if (!r.ok) throw new Error(r.error);
    const d = await cl.addDate(db(), r.id, { start: localIn(hours), end: localIn(hours + long) }, TZ);
    if (!d.ok) throw new Error(d.error);
    return { id: r.id, dateId: d.id };
  }
  const bookWith = async (c: { id: number; dateId: number }, code: string, headers: Record<string, string> = {}) => {
    const res = await bookRoute.POST(new Request('http://localhost/api/classes/book', json({ classId: c.id, dateId: c.dateId, seats: 1, name: 'Robin', email: 'robin@example.com', passCode: code }, headers)));
    return { status: res.status, body: (await res.json()) as { success: boolean; error?: string; data?: { token: string } } };
  };
  const lastBooking = () => (sqlite.prepare('SELECT MAX(id) AS id FROM bookings').all()[0] as { id: number }).id;
  const status = (id: number) => (sqlite.prepare('SELECT status FROM bookings WHERE id = ?').all(id)[0] as { status: string }).status;
  const term = () => makeType({ name: 'Month', kind: 'term', credits: undefined, termDays: 30, priceCents: 15000 });
  /** A plain booking row for a class (not yet with a pass), for holdPass. */
  async function plain(c: { id: number; dateId: number }) {
    const r = await cl.book(db(), { classId: c.id, dateId: c.dateId, seats: 1, name: 'A', email: 'robin@example.com' });
    if (!r.ok) throw new Error('book');
    return r.id;
  }
  const target = (c: { id: number; dateId: number }) => ({ classId: c.id, kind: 'class' as const, priceCents: 4500, dateId: c.dateId, startsAt: null, seats: 1 });

  it('H1: a lost dispute cancels the pass’s classes not yet begun (holder told why); an open one keeps them; a resend does nothing more', async () => {
    const t = await makeType();
    const { id, code } = await bought(t);
    const pi = String(row(id).payment_intent_id);
    const a = await classOn(48);
    const b = await classOn(96);
    const begun = await classOn(10);
    await bookWith(a, code);
    const ba = lastBooking();
    await bookWith(b, code);
    const bb = lastBooking();
    await bookWith(begun, code);
    const bBegun = lastBooking();
    sqlite.exec(`UPDATE class_dates SET starts_at = datetime('now', '-30 minutes') WHERE id = ${begun.dateId}`);
    // Open: the pass is frozen, but what it booked stands.
    expect((await event('charge.dispute.created', { id: 'dp_1', payment_intent: pi, status: 'needs_response' })).status).toBe(200);
    expect([status(ba), status(bb), status(bBegun)]).toEqual(['booked', 'booked', 'booked']);
    mail.sent.length = 0;
    expect((await event('charge.dispute.closed', { id: 'dp_1', payment_intent: pi, status: 'lost' })).status).toBe(200);
    expect(row(id).status).toBe('closed');
    expect([status(ba), status(bb), status(bBegun)]).toEqual(['cancelled', 'cancelled', 'booked']);
    const told = mail.sent.filter((m) => m.kind === 'booking_cancelled');
    expect(told).toHaveLength(2);
    expect(told[0].text).toMatch(/class pass that is now closed/);
    expect(told[0].text).not.toMatch(/had to cancel/);
    // Counted as used on the closed pass: nothing goes back onto it.
    expect(moves(id).filter((m) => (m as { reason: string | null }).reason === 'pass closed').map((m) => (m as { kind: string }).kind)).toEqual(['charge', 'charge']);
    expect(await cp.passBalance(db(), id)).toBe(0);
    mail.sent.length = 0;
    expect((await event('charge.dispute.closed', { id: 'dp_1', payment_intent: pi, status: 'lost' })).status).toBe(200);
    expect(mail.sent).toHaveLength(0);
  });

  it('owner: a pass already refunded, then a dispute lost: its classes not yet begun are cancelled too (once)', async () => {
    const t = await makeType();
    const { id, code } = await bought(t);
    const pi = String(row(id).payment_intent_id);
    const a = await classOn(48);
    await bookWith(a, code);
    const ba = lastBooking();
    const begun = await classOn(10);
    await bookWith(begun, code);
    const bBegun = lastBooking();
    sqlite.exec(`UPDATE class_dates SET starts_at = datetime('now', '-30 minutes') WHERE id = ${begun.dateId}`);
    sqlite.exec(`UPDATE class_passes SET status = 'refunded', refunded_at = CURRENT_TIMESTAMP WHERE id = ${id}`);
    // The client's refund alone keeps them.
    expect([status(ba), status(bBegun)]).toEqual(['booked', 'booked']);
    mail.sent.length = 0;
    expect((await event('charge.dispute.closed', { id: 'dp_9', payment_intent: pi, status: 'lost' })).status).toBe(200);
    expect(row(id).status).toBe('refunded');
    expect([status(ba), status(bBegun)]).toEqual(['cancelled', 'booked']);
    const told = mail.sent.filter((m) => m.kind === 'booking_cancelled');
    expect(told).toHaveLength(1);
    expect(told[0].text).toMatch(/class pass that is now closed/);
    expect(moves(id).filter((m) => (m as { booking_id: number | null }).booking_id === ba).map((m) => (m as { kind: string; reason: string | null }).kind)).toEqual(['hold', 'charge']);
    expect(moves(id).at(-1)).toMatchObject({ kind: 'charge', credits: 0, reason: 'pass closed' });
    mail.sent.length = 0;
    expect((await event('charge.dispute.closed', { id: 'dp_9', payment_intent: pi, status: 'lost' })).status).toBe(200);
    expect(mail.sent).toHaveLength(0);
  });

  it('H1: only a lost dispute cancels: a pass closed otherwise keeps its bookings when a dispute opens', async () => {
    const t = await makeType();
    const { id, code } = await bought(t);
    const pi = String(row(id).payment_intent_id);
    await bookWith(await classOn(48), code);
    sqlite.exec(`UPDATE class_passes SET status = 'closed' WHERE id = ${id}`);
    expect((await event('charge.dispute.created', { id: 'dp_1', payment_intent: pi, status: 'needs_response' })).status).toBe(200);
    expect((await event('charge.dispute.closed', { id: 'dp_1', payment_intent: pi, status: 'won' })).status).toBe(200);
    expect(status(lastBooking())).toBe('booked');
  });

  it('H1: a database error while cancelling answers 500, so Stripe sends the event again', async () => {
    const t = await makeType();
    const { id, code } = await bought(t);
    const pi = String(row(id).payment_intent_id);
    const a = await classOn(48);
    await bookWith(a, code);
    fault.sql = /JOIN class_passes p ON p.id = b.pass_id JOIN class_dates d/;
    expect((await event('charge.dispute.closed', { id: 'dp_1', payment_intent: pi, status: 'lost' })).status).toBe(500);
    fault.sql = null;
    expect((await event('charge.dispute.closed', { id: 'dp_1', payment_intent: pi, status: 'lost' })).status).toBe(200);
    expect(status(lastBooking())).toBe('cancelled');
  });

  it('M2: an unlimited pass holds at most 3 classes still to come; a cancelled or ended one frees a place', async () => {
    const { id, code } = await bought(await term());
    const cs = [await classOn(24), await classOn(48), await classOn(72), await classOn(120)];
    for (const c of cs.slice(0, 3)) expect((await bookWith(c, code)).status).toBe(201);
    const fourth = await bookWith(cs[3], code);
    expect(fourth).toMatchObject({ status: 409, body: { error: expect.stringMatching(/up to 3 classes still to come/) } });
    expect(pb.TERM_UPCOMING_MAX).toBe(3);
    // The hold itself refuses it too (a race past the check).
    expect(await pb.holdPass(db(), id, await plain(cs[3]), target(cs[3]))).toBe(false);
    // One ends: a place again.
    sqlite.exec(`UPDATE class_dates SET starts_at = datetime('now', '-3 hours'), ends_at = datetime('now', '-1 hours') WHERE id = ${cs[0].dateId}`);
    expect((await bookWith(cs[3], code)).status).toBe(201);
    // Full again; a cancel frees one.
    const extra = await classOn(150);
    expect((await bookWith(extra, code)).status).toBe(409);
    const held = sqlite.prepare(`SELECT id FROM bookings WHERE date_id = ? AND status = 'booked'`).all(cs[1].dateId)[0] as { id: number };
    await cl.cancelBooking(db(), held.id);
    expect((await bookWith(extra, code)).status).toBe(201);
  });

  it('days made by a weekly repeat keep a term pass’s rules: not past its last day, three still to come', async () => {
    const { code } = await bought(await term()); // 30 days
    const c = await classOn(48);
    sqlite.exec(`DELETE FROM class_dates WHERE id = ${c.dateId}`);
    const r = await cl.addWeeklyDates(db(), c.id, { start: localIn(48), end: localIn(50) }, 7, TZ);
    expect(r).toMatchObject({ ok: true, skipped: 0 });
    const days = (sqlite.prepare('SELECT id FROM class_dates WHERE class_id = ? ORDER BY starts_at').all(c.id) as { id: number }[]).map((d) => ({ id: c.id, dateId: d.id }));
    expect(days).toHaveLength(7);
    // The last of them is six weeks on, after the pass is over.
    expect(await bookWith(days[6], code)).toMatchObject({ status: 409, body: { error: 'This pass ends before that date.' } });
    for (const d of days.slice(0, 3)) expect((await bookWith(d, code)).status).toBe(201);
    expect(await bookWith(days[3], code)).toMatchObject({ status: 409, body: { error: expect.stringMatching(/up to 3 classes still to come/) } });
  });

  it('M2: never two classes at the same time; one ending as the next begins is fine (the check and the hold alike)', async () => {
    const { id, code } = await bought(await term());
    const first = await classOn(48, 2); // 48h to 50h
    expect((await bookWith(first, code)).status).toBe(201);
    const overlap = await classOn(49, 2);
    expect(await bookWith(overlap, code)).toMatchObject({ status: 409, body: { error: expect.stringMatching(/same time as another class/) } });
    const inside = await classOn(48.5, 0.5);
    expect((await bookWith(inside, code)).status).toBe(409);
    expect(await pb.holdPass(db(), id, await plain(overlap), target(overlap))).toBe(false);
    const after = await classOn(50, 1); // begins as the first ends
    expect((await bookWith(after, code)).status).toBe(201);
    const before = await classOn(47, 1); // ends as the first begins
    expect((await bookWith(before, code)).status).toBe(201);
    // A pack keeps its own rules: overlapping classes are fine.
    const { code: packCode } = await bought(await makeType());
    expect((await bookWith(first, packCode)).status).toBe(201);
    expect((await bookWith(overlap, packCode)).status).toBe(201);
  });

  it('M1: a term pass’s refund counts from now, not from a cancelled booking’s end', async () => {
    const { id, code } = await bought(await term());
    const now = new Date();
    const before = await cp.refundQuote(db(), (await cp.getPass(db(), id))!, now);
    const late = await classOn(24 * 20);
    await bookWith(late, code);
    const booked = await cp.refundQuote(db(), (await cp.getPass(db(), id))!, now);
    expect(booked.cents).toBeLessThan(before.cents);
    await cl.cancelBooking(db(), lastBooking());
    expect((await cp.refundQuote(db(), (await cp.getPass(db(), id))!, now)).cents).toBe(before.cents);
  });

  it('M3: the cancel and the pass move go in one batch: a failure leaves the booking booked and the pass unmoved', async () => {
    const t = await makeType();
    const { id, code } = await bought(t);
    const c = await classOn(72);
    await bookWith(c, code);
    const b = lastBooking();
    fault.sql = /SELECT \?, \?, \?, \?, \?, \? WHERE/;
    await expect(cl.cancelBooking(db(), b)).rejects.toThrow(/locked/);
    fault.sql = null;
    expect(status(b)).toBe('booked');
    expect(await cp.passBalance(db(), id)).toBe(4);
    const r = await cl.cancelBooking(db(), b);
    expect(r.ok && r.booking.passSettle).toBe('released');
    expect(await cp.passBalance(db(), id)).toBe(5);
  });

  it('NEW-1 (P7): a booking cancelled between book() and the hold is never held: 409, no email, the class kept', async () => {
    const t = await makeType();
    const { id, code } = await bought(t);
    const c = await classOn(72);
    // The booking just made is cancelled (its date cancelled by the client) right before the hold runs.
    fault.before = { sql: /INSERT INTO class_pass_moves \(pass_id, kind, credits, booking_id, created_at\)/, run: () => void sqlite.exec(`UPDATE bookings SET status = 'cancelled', cancelled_at = CURRENT_TIMESTAMP; UPDATE class_dates SET cancelled_at = CURRENT_TIMESTAMP WHERE id = ${c.dateId}`) };
    mail.sent.length = 0;
    const r = await bookWith(c, code);
    expect(r.status).toBe(409);
    expect(mail.sent.filter((m) => m.kind === 'booking_confirmation')).toHaveLength(0);
    expect(await cp.passBalance(db(), id)).toBe(5);
    expect(sqlite.prepare(`SELECT status, pass_id FROM bookings`).all()).toEqual([{ status: 'cancelled', pass_id: null }]);
    // Only the date cancelled (the booking row not yet): still not held.
    const c2 = await classOn(96);
    fault.before = { sql: /INSERT INTO class_pass_moves \(pass_id, kind, credits, booking_id, created_at\)/, run: () => void sqlite.exec(`UPDATE class_dates SET cancelled_at = CURRENT_TIMESTAMP WHERE id = ${c2.dateId}`) };
    expect((await bookWith(c2, code)).status).toBe(409);
    expect(await cp.passBalance(db(), id)).toBe(5);
  });

  it('L1: a hold that fails outright cancels the booking just made and answers 500', async () => {
    const t = await makeType();
    const { code } = await bought(t);
    const c = await classOn(72);
    fault.sql = /INSERT INTO class_pass_moves \(pass_id, kind, credits, booking_id, created_at\)/;
    const r = await bookWith(c, code);
    fault.sql = null;
    expect(r.status).toBe(500);
    expect(sqlite.prepare('SELECT status, pass_id FROM bookings').all()).toEqual([{ status: 'cancelled', pass_id: null }]);
  });

  it('L2: the daily job never charges a booking on a cancelled date', async () => {
    const t = await makeType();
    const { id, code } = await bought(t);
    const c = await classOn(48);
    await bookWith(c, code);
    sqlite.exec(`UPDATE class_dates SET cancelled_at = CURRENT_TIMESTAMP WHERE id = ${c.dateId}`);
    expect(await pb.chargeEndedPassBookings(db(), new Date(Date.now() + 72 * 3_600_000))).toBe(0);
    expect(moves(id).some((m) => (m as { kind: string }).kind === 'charge')).toBe(false);
  });

  it('L3: cancelling on a pass no longer active counts it as used (nothing back), and the email says the pass doesn’t change', async () => {
    const t = await makeType();
    const { id, code } = await bought(t);
    const c = await classOn(72);
    const r = await bookWith(c, code);
    sqlite.exec(`UPDATE class_passes SET status = 'refunded' WHERE id = ${id}`);
    mail.sent.length = 0;
    const tok = r.body.data!.token;
    await bookingCancelRoute.POST(new Request(`http://localhost/api/booking/${tok}/cancel`, { method: 'POST', headers: { 'cf-connecting-ip': '10.3.3.4' } }), { params: Promise.resolve({ token: tok }) });
    expect(moves(id).at(-1)).toMatchObject({ kind: 'charge', credits: 0, reason: 'pass not active' });
    expect(await cp.passBalance(db(), id)).toBe(4);
    const text = mail.sent.find((m) => m.kind === 'booking_cancelled')?.text ?? '';
    expect(text).toMatch(/no longer active, so this doesn’t change it/);
    expect(text).not.toMatch(/less than \d+ hours/);
    // The client cancelling one on an inactive pass: nothing back either.
    const c2 = await classOn(96);
    sqlite.exec(`UPDATE class_passes SET status = 'active' WHERE id = ${id}`);
    await bookWith(c2, code);
    sqlite.exec(`UPDATE class_passes SET status = 'closed' WHERE id = ${id}`);
    const x = await cl.cancelBooking(db(), lastBooking(), { byOwner: true });
    expect(x.ok && x.booking.passSettle).toBe('pass inactive');
    expect(await cp.passBalance(db(), id)).toBe(3);
  });

  it('L4: a database error reading the pass answers 500 and counts no miss', async () => {
    const t = await makeType();
    const { code } = await bought(t);
    const c = await classOn(72);
    const ipH = { 'cf-connecting-ip': '10.8.8.8' };
    fault.sql = /SELECT \* FROM class_passes WHERE code_hash/;
    for (let i = 0; i < 6; i++) expect((await bookWith(c, code, ipH)).status).toBe(500);
    fault.sql = null;
    expect((await bookWith(c, code, ipH)).status).toBe(201);
  });

  it('L5: the privacy policy’s pass date stays put: the first pass, else the first pass type, never a settings save', async () => {
    const { loadPrivacyData } = await import('@/components/policies/PrivacyBody');
    const { getSitePolicy } = await import('@/lib/privacy-policy');
    const { policyDate } = await import('@/lib/privacy-kinds');
    await classOn(72); // the classes part shows only while the site has classes
    await makeType();
    sqlite.exec(`UPDATE class_pass_types SET created_at = '2030-01-05 10:00:00'`);
    sqlite.exec(`UPDATE class_pass_settings SET updated_at = '2030-03-01 10:00:00'`);
    const updated = async () => (await loadPrivacyData(db(), await getSitePolicy(db()), null)).updated;
    expect(await updated()).toBe(policyDate('2030-01-05'));
    sqlite.exec('UPDATE class_pass_settings SET enabled = 0');
    expect(await updated()).not.toBe(policyDate('2030-01-05'));
    // On, but nothing to sell yet (no type, no pass): no part, so no date from a settings save.
    sqlite.exec('DELETE FROM class_pass_types; UPDATE class_pass_settings SET enabled = 1');
    expect(await updated()).not.toBe(policyDate('2030-03-01'));
  });

  it('L6: the lost-code page and form answer only where passes can be used', async () => {
    const lostPage = (await import('@/app/classes/passes/lost/page')).default;
    const ask = () =>
      lostRoute.POST(new Request('http://localhost/api/class-passes/lost', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'cf-connecting-ip': `10.1.1.${++ip % 250}` }, body: 'email=robin%40example.com' }));
    sqlite.exec('UPDATE class_pass_settings SET enabled = 0');
    expect((await ask()).status).toBe(404);
    await expect(lostPage({ searchParams: Promise.resolve({}) })).rejects.toThrow();
    // Selling stopped, but a holder's active pass keeps them working.
    sqlite.exec('UPDATE class_pass_settings SET enabled = 1');
    await bought(await makeType());
    sqlite.exec('UPDATE class_pass_settings SET enabled = 0');
    expect((await ask()).status).toBe(303);
    expect(await lostPage({ searchParams: Promise.resolve({}) })).toBeTruthy();
  });
});
