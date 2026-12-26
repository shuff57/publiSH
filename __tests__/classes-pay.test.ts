// Class bookings, part 2 (lib/class-payments.ts, lib/class-reminders.ts): paying online with tax that
// follows the shop's switch, the webhook kept apart from orders, refunds with tax, the waiting list,
// and the day-before reminder. Stripe is stubbed.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { role: 'admin' } }) }));

const calls: { kind: string; arg: Record<string, unknown> }[] = [];
let piStatus = 'succeeded';
vi.mock('@/lib/stripe', async (orig) => ({
  ...(await orig<typeof import('@/lib/stripe')>()),
  getStripeEnv: () => ({ secretKey: 'sk_test_x', publishableKey: 'pk_test_x', webhookSecret: 'whsec_x' }),
  hasStripeKeys: () => true,
  stripeAccount: async () => 'acct_classes:test',
  verifyWebhookSignature: async () => ({ valid: true }),
  createPaymentIntent: async (p: Record<string, unknown>) => {
    calls.push({ kind: 'pi', arg: p });
    return { id: `pi_${calls.length}`, client_secret: 'cs_x', amount: p.amountCents, currency: 'usd', status: 'requires_payment_method', metadata: p.metadata };
  },
  retrievePaymentIntent: async (id: string) => ({ id, status: piStatus, metadata: { bookingId: '1' } }),
  cancelPaymentIntent: async (id: string) => void calls.push({ kind: 'cancel', arg: { id } }),
  createRefund: async (p: Record<string, unknown>) => {
    calls.push({ kind: 'refund', arg: p });
    return { id: 're_1', status: 'succeeded', amount: p.amountCents };
  },
}));
vi.mock('@/lib/tax', async (orig) => ({
  ...(await orig<typeof import('@/lib/tax')>()),
  calculateTax: async (lines: Record<string, unknown>[]) => {
    calls.push({ kind: 'tax', arg: { lines } });
    return { taxCents: 405, calculationId: 'taxcalc_1' };
  },
  recordBookingTax: async () => 'tax_tx_1',
  reverseBookingTax: async (tx: string) => void calls.push({ kind: 'reverse', arg: { tx } }),
}));

const cl = await import('@/lib/classes');
const pay = await import('@/lib/class-payments');
const { sendClassReminders } = await import('@/lib/class-reminders');
const { saveTaxSettings } = await import('@/lib/tax');
const webhook = await import('@/app/api/stripe/webhook/route');
const { setSiteKey } = await import('@/lib/site');
const { SITES } = await import('@/lib/sites');
const first = SITES['4u3d'] as { classes?: boolean };

const db = () => d1(sqlite);
const TZ = 'America/Los_Angeles';
const NOW = new Date('2027-01-05T18:00:00Z');
const who = (n = 1) => ({ name: `Person ${n}`, email: `p${n}@example.com` });

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  calls.length = 0;
  piStatus = 'succeeded';
  setSiteKey('4u3d');
  first.classes = true;
});
afterEach(() => {
  first.classes = undefined;
  setSiteKey(undefined);
});

async function onlineClass(seats = 2, start = '2027-01-09T10:00') {
  const r = await cl.saveClass(db(), { name: 'Wheel class', price: '45', seats, pay: 'online' }, { isImage: () => true, canPayOnline: true });
  if (!r.ok) throw new Error(r.error);
  const d = await cl.addDate(db(), r.id, { start, end: start.replace(/T10/, 'T12') }, TZ, NOW);
  if (!d.ok) throw new Error(d.error);
  return { id: r.id, dateId: d.id };
}
const event = (type: string, object: Record<string, unknown>) =>
  new Request('http://localhost/api/stripe/webhook', { method: 'POST', headers: { 'stripe-signature': 't=1,v1=x' }, body: JSON.stringify({ id: 'evt', type, data: { object } }) });

describe('paying online', () => {
  it('holds the seats, adds tax when the shop’s switch is on, and books once paid (webhook or return, once)', async () => {
    await saveTaxSettings(db(), { enabled: true, pickupAddress: { line1: '1 Main St', line2: null, city: 'Stockton', state: 'CA', postal_code: '95202', country: 'US' } });
    const c = await onlineClass();
    const r = await cl.book(db(), { classId: c.id, dateId: c.dateId, seats: 2, ...who(1) }, { now: NOW });
    if (!r.ok) throw new Error(r.error);
    expect(r.status).toBe('pending_payment');
    const s = await pay.startBookingPayment(db(), r.id, r.token);
    expect(s).toEqual({ ok: true, clientSecret: 'cs_x', taxCents: 405, totalCents: 9405 });
    expect(calls.find((x) => x.kind === 'tax')?.arg.lines).toEqual([{ amountCents: 9000, reference: `class-${c.id}`, taxCode: 'txcd_20060044' }]);
    expect(calls.find((x) => x.kind === 'pi')?.arg).toMatchObject({ amountCents: 9405, metadata: { bookingId: String(r.id) } });
    // The Stripe account and mode the payment was made in (a later 404 is trusted only under the same one).
    await expect(db().prepare('SELECT stripe_account FROM bookings WHERE id = ?').bind(r.id).first()).resolves.toEqual({ stripe_account: 'acct_classes:test' });

    const res = await webhook.POST(event('payment_intent.succeeded', { id: 'pi_2', metadata: { bookingId: String(r.id) } }));
    expect(await res.json()).toEqual({ received: true });
    expect((await webhook.POST(event('payment_intent.succeeded', { id: 'pi_2', metadata: { bookingId: String(r.id) } })).then((x) => x.json()))).toEqual({ received: true, idempotent: true });
    expect(sqlite.prepare(`SELECT status, tax_cents, tax_transaction_id, pending_token FROM bookings WHERE id = ${r.id}`).all()[0]).toEqual({ status: 'booked', tax_cents: 405, tax_transaction_id: 'tax_tx_1', pending_token: null });
    expect(await pay.syncBookingPayment(db(), r.id)).toBeNull();
  });

  it('no tax when the switch is off; a free online class needs no payment', async () => {
    const c = await onlineClass();
    const r = await cl.book(db(), { classId: c.id, dateId: c.dateId, seats: 1, ...who(1) }, { now: NOW });
    if (!r.ok) throw new Error(r.error);
    expect(await pay.startBookingPayment(db(), r.id, r.token)).toMatchObject({ ok: true, taxCents: 0, totalCents: 4500 });
    expect(calls.some((x) => x.kind === 'tax')).toBe(false);
    const free = await cl.saveClass(db(), { name: 'Open studio', price: '0', seats: 5, pay: 'online' }, { isImage: () => true, canPayOnline: true });
    if (!free.ok) throw new Error(free.error);
    const d = await cl.addDate(db(), free.id, { start: '2027-01-10T10:00', end: '2027-01-10T12:00' }, TZ, NOW);
    if (!d.ok) throw new Error(d.error);
    expect(await cl.book(db(), { classId: free.id, dateId: d.id, seats: 1, ...who(2) }, { now: NOW })).toMatchObject({ ok: true, status: 'booked' });
  });

  it('a booking event never touches an order, and Stripe stopping the payment frees the seats', async () => {
    const c = await onlineClass(1);
    const r = await cl.book(db(), { classId: c.id, dateId: c.dateId, seats: 1, ...who(1) }, { now: NOW });
    if (!r.ok) throw new Error(r.error);
    const orders = () => sqlite.prepare('SELECT COUNT(*) AS n FROM orders').all()[0];
    const before = orders();
    await webhook.POST(event('payment_intent.canceled', { id: 'pi_x', metadata: { bookingId: String(r.id) } }));
    expect(orders()).toEqual(before);
    expect(sqlite.prepare(`SELECT status FROM bookings WHERE id = ${r.id}`).all()[0]).toEqual({ status: 'cancelled' });
    expect((await cl.book(db(), { classId: c.id, dateId: c.dateId, seats: 1, ...who(2) }, { now: NOW })).ok).toBe(true);
    // An order's event is not mistaken for a booking.
    const o = await webhook.POST(event('payment_intent.succeeded', { id: 'pi_o', metadata: { orderId: '99999' } }));
    expect(o.status).toBe(200);
  });

  it('refunds price and tax, reverses the tax, and records a refund made in Stripe', async () => {
    await saveTaxSettings(db(), { enabled: true, pickupAddress: { line1: '1 Main St', line2: null, city: 'Stockton', state: 'CA', postal_code: '95202', country: 'US' } });
    const c = await onlineClass();
    const r = await cl.book(db(), { classId: c.id, dateId: c.dateId, seats: 1, ...who(1) }, { now: NOW });
    if (!r.ok) throw new Error(r.error);
    await pay.startBookingPayment(db(), r.id, r.token);
    await pay.markBookingPaid(db(), r.id);
    const x = await cl.cancelBooking(db(), r.id, { now: NOW });
    if (!x.ok) throw new Error(x.error);
    expect(await pay.cancelWithRefund(db(), x.booking, { wasPaid: x.wasPaid, now: NOW })).toEqual({ refunded: 4905, failed: false });
    expect(calls.filter((k) => k.kind === 'reverse')).toEqual([{ kind: 'reverse', arg: { tx: 'tax_tx_1' } }]);
    const piId = String(sqlite.prepare(`SELECT payment_intent_id AS p FROM bookings WHERE id = ${r.id}`).all()[0].p);
    await webhook.POST(event('charge.refunded', { id: 'ch_1', payment_intent: piId, amount_refunded: 4905 }));
    expect(sqlite.prepare(`SELECT refunded_cents FROM bookings WHERE id = ${r.id}`).all()[0]).toEqual({ refunded_cents: 4905 });
  });

  it('cancelling a booking that was never paid stops its payment instead of refunding', async () => {
    const c = await onlineClass();
    const r = await cl.book(db(), { classId: c.id, dateId: c.dateId, seats: 1, ...who(1) }, { now: NOW });
    if (!r.ok) throw new Error(r.error);
    await pay.startBookingPayment(db(), r.id, r.token);
    const x = await cl.cancelBooking(db(), r.id, { now: NOW });
    if (!x.ok) throw new Error(x.error);
    expect(x.wasPaid).toBe(false);
    expect(await pay.cancelWithRefund(db(), x.booking, { wasPaid: false })).toEqual({ refunded: 0, failed: false });
    expect(calls.map((k) => k.kind)).toEqual(['pi', 'cancel']);
  });
});

describe('the waiting list', () => {
  it('is for full dates only, once per address, and tells the first whose seats fit', async () => {
    const r = await cl.saveClass(db(), { name: 'Pour', price: '10', seats: 2, pay: 'there' }, { isImage: () => true, canPayOnline: false });
    if (!r.ok) throw new Error(r.error);
    const d = await cl.addDate(db(), r.id, { start: '2027-01-09T10:00', end: '2027-01-09T12:00' }, TZ, NOW);
    if (!d.ok) throw new Error(d.error);
    expect(await cl.joinWaitlist(db(), { classId: r.id, dateId: d.id, seats: 1, ...who(9) }, NOW)).toMatchObject({ ok: false, error: 'There is room now. Book it instead.' });
    const a = await cl.book(db(), { classId: r.id, dateId: d.id, seats: 2, ...who(1) }, { now: NOW });
    if (!a.ok) throw new Error('book');
    expect((await cl.joinWaitlist(db(), { classId: r.id, dateId: d.id, seats: 2, ...who(2) }, NOW)).ok).toBe(true);
    expect((await cl.joinWaitlist(db(), { classId: r.id, dateId: d.id, seats: 1, ...who(3) }, NOW)).ok).toBe(true);
    expect(await cl.joinWaitlist(db(), { classId: r.id, dateId: d.id, seats: 1, ...who(3) }, NOW)).toMatchObject({ ok: false, error: 'You are already on this waiting list.' });
    expect(await cl.nextInLine(db(), r.id, d.id)).toBeNull();
    // One seat frees up: person 2 wants 2, so person 3 is told, once.
    sqlite.exec(`UPDATE bookings SET seats = 1 WHERE id = ${a.id}`);
    expect((await cl.nextInLine(db(), r.id, d.id))?.email).toBe('p3@example.com');
    expect(await cl.nextInLine(db(), r.id, d.id)).toBeNull();
  });
});

describe('the day-before reminder', () => {
  it('goes once per booking and date, with the online link, only for dates 12 to 36 hours away', async () => {
    const sent: { to: string; text: string }[] = [];
    const env = { EMAIL: { send: async (m: { to: string; text: string }) => void sent.push(m) } };
    const r = await cl.saveClass(db(), { name: 'Pour', price: '10', seats: 5, pay: 'there' }, { isImage: () => true, canPayOnline: false });
    if (!r.ok) throw new Error(r.error);
    sqlite.exec(`INSERT INTO class_dates (class_id, starts_at, ends_at, online_url) VALUES (${r.id}, datetime('now', '+20 hours'), datetime('now', '+22 hours'), 'https://zoom.us/j/1')`);
    sqlite.exec(`INSERT INTO class_dates (class_id, starts_at, ends_at) VALUES (${r.id}, datetime('now', '+5 days'), datetime('now', '+5 days', '+2 hours'))`);
    const [soon, later] = sqlite.prepare('SELECT id FROM class_dates ORDER BY id').all().map((x) => Number(x.id));
    sqlite.exec(`INSERT INTO bookings (class_id, date_id, name, email, seats, status, pay, token_hash) VALUES (${r.id}, ${soon}, 'A', 'a@example.com', 1, 'booked', 'there', 'h1'), (${r.id}, ${later}, 'B', 'b@example.com', 1, 'booked', 'there', 'h2'), (${r.id}, ${soon}, 'C', 'c@example.com', 1, 'cancelled', 'there', 'h3')`);
    expect(await sendClassReminders(db(), env)).toEqual({ sent: 1, failed: 0 });
    expect(sent[0].to).toBe('a@example.com');
    expect(sent[0].text).toContain('Join online: https://zoom.us/j/1');
    expect(await sendClassReminders(db(), env)).toEqual({ sent: 0, failed: 0 });
    first.classes = undefined;
    expect((await sendClassReminders(db(), env)).reason).toBe('classes off');
  });
});
