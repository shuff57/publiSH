// Classes and courses (lib/classes.ts, migration 0061): times on the site's clock, seats counted as
// they are booked, holds, courses, cancelling and refunds, the calendar file, and what the rest of the
// site does with bookings (privacy, cleanup, Contacts, deletion, the booking API's refusals).
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { role: 'admin' } }) }));
const refunds: { paymentIntentId: string; amountCents: number; idempotencyKey: string }[] = [];
let refundFails = false;
vi.mock('@/lib/stripe', async (orig) => ({
  ...(await orig<typeof import('@/lib/stripe')>()),
  createRefund: async (p: { paymentIntentId: string; amountCents: number; idempotencyKey: string }) => {
    if (refundFails) throw new Error('Stripe 500');
    refunds.push(p);
    return { id: 're_1', status: 'succeeded', amount: p.amountCents };
  },
}));

const cl = await import('@/lib/classes');
const zt = await import('@/lib/zoned-time');
const { cancelWithRefund } = await import('@/lib/class-payments');
const { classesPolicy } = await import('@/lib/classes-policy');
const { purgeExpiredData } = await import('@/lib/retention');
const { listPeople } = await import('@/lib/contacts');
const { deleteDataByEmail } = await import('@/lib/account-deletion');
const { setSiteKey } = await import('@/lib/site');
const { SITES } = await import('@/lib/sites');
// A site with classes switched on, without naming a client: the first site, switched on for these tests.
const first = SITES['3d4u'] as { classes?: boolean };
const bookRoute = await import('@/app/api/classes/book/route');

const db = () => d1(sqlite);
const TZ = 'America/Los_Angeles';
const NOW = new Date('2027-01-05T18:00:00Z');
const img = () => true;

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  refunds.length = 0;
  refundFails = false;
  setSiteKey('3d4u');
  first.classes = true;
  delete process.env.PREVIEW;
});
afterEach(() => {
  first.classes = undefined;
  setSiteKey(undefined);
});

async function makeClass(kind: 'class' | 'course' = 'class', seats = 3, pay: 'there' | 'online' = 'there') {
  const r = await cl.saveClass(db(), { name: 'Candle making', kind, price: '45', seats, pay }, { isImage: img, canPayOnline: true });
  if (!r.ok) throw new Error(r.error);
  return r.id;
}
const addDate = async (id: number, start: string, end: string, url = '') => {
  const r = await cl.addDate(db(), id, { start, end, onlineUrl: url }, TZ, NOW);
  if (!r.ok) throw new Error(r.error);
  return r.id;
};
const who = (n = 1) => ({ name: `Person ${n}`, email: `p${n}@example.com` });

describe('times on the site’s clock', () => {
  it('turns a local time into UTC across the clock change, and back', () => {
    expect(zt.toSql(zt.localToUtc('2027-01-09T10:00', TZ)!)).toBe('2027-01-09 18:00:00');
    expect(zt.toSql(zt.localToUtc('2027-07-09T10:00', TZ)!)).toBe('2027-07-09 17:00:00');
    expect(zt.utcToLocalInput('2027-07-09 17:00:00', TZ)).toBe('2027-07-09T10:00');
    expect(zt.localToUtc('2027-02-30T10:00', TZ)).toBeNull();
    expect(zt.formatWhen('2027-01-09 18:00:00', TZ)).toBe('Saturday, January 9 at 10:00 AM');
  });
});

describe('booking a class', () => {
  it('books up to the seats and no further, per date', async () => {
    const id = await makeClass('class', 3);
    const d = await addDate(id, '2027-01-09T10:00', '2027-01-09T12:00');
    expect(await cl.book(db(), { classId: id, dateId: d, seats: 2, ...who(1) }, { now: NOW })).toMatchObject({ ok: true, status: 'booked', amountCents: 9000 });
    expect(await cl.book(db(), { classId: id, dateId: d, seats: 2, ...who(2) }, { now: NOW })).toMatchObject({ ok: false, status: 409, error: 'There are not 2 seats left.' });
    expect(await cl.book(db(), { classId: id, dateId: d, seats: 1, ...who(2) }, { now: NOW })).toMatchObject({ ok: true });
    expect(await cl.book(db(), { classId: id, dateId: d, seats: 1, ...who(3) }, { now: NOW })).toMatchObject({ ok: false, error: 'It is full.' });
    // The owner may go past the limit for a walk-in.
    expect(await cl.book(db(), { classId: id, dateId: d, seats: 1, ...who(3) }, { now: NOW, source: 'owner', force: true })).toMatchObject({ ok: true });
    const pub = await cl.getPublicClass(db(), 'candle-making', NOW);
    expect(pub?.dates[0].left).toBe(0);
  });

  it('an online booking holds its seats only for a while', async () => {
    const id = await makeClass('class', 1, 'online');
    const d = await addDate(id, '2027-01-09T10:00', '2027-01-09T12:00');
    expect(await cl.book(db(), { classId: id, dateId: d, seats: 1, ...who(1) }, { now: NOW })).toMatchObject({ ok: true, status: 'pending_payment' });
    expect((await cl.book(db(), { classId: id, dateId: d, seats: 1, ...who(2) }, { now: NOW })).ok).toBe(false);
    sqlite.exec(`UPDATE bookings SET created_at = datetime('now', '-${cl.HOLD_MINUTES + 1} minutes')`);
    expect((await cl.book(db(), { classId: id, dateId: d, seats: 1, ...who(2) }, { now: NOW })).ok).toBe(true);
  });

  it('refuses a date that has begun, a bad email, and a hidden class', async () => {
    const id = await makeClass();
    const d = await addDate(id, '2027-01-09T10:00', '2027-01-09T12:00');
    expect(await cl.book(db(), { classId: id, dateId: d, seats: 1, ...who(1) }, { now: new Date('2027-01-09T19:00:00Z') })).toMatchObject({ ok: false, error: 'That date has already begun.' });
    expect((await cl.book(db(), { classId: id, dateId: d, seats: 1, name: 'A', email: 'nope' }, { now: NOW })).ok).toBe(false);
    await cl.saveClass(db(), { name: 'Candle making', price: '45', seats: 3, visible: false }, { id, isImage: img, canPayOnline: true });
    expect(await cl.book(db(), { classId: id, dateId: d, seats: 1, ...who(1) }, { now: NOW })).toMatchObject({ ok: false, status: 404 });
  });

  it('a course is booked once for all its dates, with its own seats, until it begins', async () => {
    const id = await makeClass('course', 2);
    await addDate(id, '2027-01-09T10:00', '2027-01-09T12:00');
    await addDate(id, '2027-01-16T10:00', '2027-01-16T12:00');
    const r = await cl.book(db(), { classId: id, seats: 2, ...who(1) }, { now: NOW });
    expect(r).toMatchObject({ ok: true });
    expect(r.ok && r.dates).toHaveLength(2);
    expect((await cl.book(db(), { classId: id, seats: 1, ...who(2) }, { now: NOW })).ok).toBe(false);
    expect(await cl.addDate(db(), id, { start: '2027-01-23T10:00', end: '2027-01-23T12:00' }, TZ, NOW)).toMatchObject({ ok: false });
    expect(await cl.book(db(), { classId: id, seats: 1, ...who(3) }, { now: new Date('2027-01-12T00:00:00Z') })).toMatchObject({ ok: false, error: 'This course has already begun.' });
  });
});

describe('cancelling', () => {
  it('frees the seats once, refunds a paid booking before the cut-off only, and never twice', async () => {
    const id = await makeClass('class', 1, 'online');
    const d = await addDate(id, '2027-01-09T10:00', '2027-01-09T12:00');
    const r = await cl.book(db(), { classId: id, dateId: d, seats: 1, ...who(1) }, { now: NOW });
    if (!r.ok) throw new Error('book');
    sqlite.exec(`UPDATE bookings SET status = 'booked', payment_intent_id = 'pi_1' WHERE id = ${r.id}`);
    const c = await cl.cancelBooking(db(), r.id, { now: NOW });
    expect(c).toMatchObject({ ok: true, wasPaid: true });
    expect((await cl.cancelBooking(db(), r.id, { now: NOW })).ok).toBe(false);
    if (!c.ok) throw new Error('cancel');
    expect(await cancelWithRefund(db(), c.booking, { wasPaid: true, now: NOW })).toEqual({ refunded: 4500, failed: false });
    expect(refunds).toEqual([{ paymentIntentId: 'pi_1', amountCents: 4500, idempotencyKey: `booking-cancel-${r.id}` }]);
    expect(await cancelWithRefund(db(), c.booking, { wasPaid: true, now: NOW })).toEqual({ refunded: 0, failed: false });
    // The seat is free again.
    expect((await cl.book(db(), { classId: id, dateId: d, seats: 1, ...who(2) }, { now: NOW })).ok).toBe(true);
  });

  it('after the cut-off the customer gets no refund, the owner’s cancel always refunds, and a failed refund is marked', async () => {
    const id = await makeClass('class', 3, 'online');
    const d = await addDate(id, '2027-01-09T10:00', '2027-01-09T12:00');
    const late = new Date('2027-01-09T00:00:00Z');
    const mk = async (n: number) => {
      const r = await cl.book(db(), { classId: id, dateId: d, seats: 1, ...who(n) }, { now: NOW });
      if (!r.ok) throw new Error('book');
      sqlite.exec(`UPDATE bookings SET status = 'booked', payment_intent_id = 'pi_${n}' WHERE id = ${r.id}`);
      return r.id;
    };
    const a = await cl.cancelBooking(db(), await mk(1), { now: late });
    if (!a.ok) throw new Error('a');
    expect(cl.beforeCutoff(a.booking, late)).toBe(false);
    expect(await cancelWithRefund(db(), a.booking, { wasPaid: true, now: late })).toEqual({ refunded: 0, failed: false });
    const b = await cl.cancelBooking(db(), await mk(2), { byOwner: true });
    if (!b.ok) throw new Error('b');
    expect((await cancelWithRefund(db(), b.booking, { wasPaid: true, byOwner: true, now: late })).refunded).toBe(4500);
    refundFails = true;
    const c = await cl.cancelBooking(db(), await mk(3), { byOwner: true });
    if (!c.ok) throw new Error('c');
    expect(await cancelWithRefund(db(), c.booking, { wasPaid: true, byOwner: true })).toEqual({ refunded: 0, failed: true });
    expect(sqlite.prepare(`SELECT refund_failed FROM bookings WHERE id = ${c.booking.id}`).all()[0]).toEqual({ refund_failed: 1 });
  });

  it('cancelling a date cancels everyone on it', async () => {
    const id = await makeClass();
    const d = await addDate(id, '2027-01-09T10:00', '2027-01-09T12:00');
    await cl.book(db(), { classId: id, dateId: d, seats: 1, ...who(1) }, { now: NOW });
    await cl.book(db(), { classId: id, dateId: d, seats: 1, ...who(2) }, { now: NOW });
    expect((await cl.cancelDate(db(), d)).map((x) => x.booking.email)).toEqual(['p1@example.com', 'p2@example.com']);
    expect(await cl.cancelDate(db(), d)).toEqual([]);
  });
});

describe('the calendar file', () => {
  it('has one event per date, in UTC, escaped and folded', async () => {
    const id = await makeClass('course', 2);
    await addDate(id, '2027-01-09T10:00', '2027-01-09T12:00', 'https://zoom.us/j/123');
    await addDate(id, '2027-01-16T10:00', '2027-01-16T12:00');
    const r = await cl.book(db(), { classId: id, seats: 1, ...who(1) }, { now: NOW });
    if (!r.ok) throw new Error('book');
    const b = await cl.bookingByToken(db(), r.token);
    const ics = cl.bookingIcs(b!, 'example.com', 'Wick; Wax, Co', NOW);
    expect(ics.split('BEGIN:VEVENT')).toHaveLength(3);
    expect(ics).toContain('DTSTART:20270109T180000Z');
    expect(ics).toContain('SUMMARY:Candle making (Wick\\; Wax\\, Co)');
    expect(ics).toContain(`UID:booking-${r.id}-date-`);
    expect(ics.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
  });
});

describe('the rest of the site', () => {
  it('the privacy part is on while classes are offered or bookings held', async () => {
    expect(await classesPolicy(db(), true)).toEqual({ on: false, changedAt: null });
    const id = await makeClass();
    expect((await classesPolicy(db(), true)).on).toBe(true);
    expect((await classesPolicy(db(), false)).on).toBe(false);
    const d = await addDate(id, '2027-01-09T10:00', '2027-01-09T12:00');
    await cl.book(db(), { classId: id, dateId: d, seats: 1, ...who(1) }, { now: NOW });
    expect((await classesPolicy(db(), false)).on).toBe(true);
  });

  it('cleanup scrubs pay-there bookings 90 days after the date, keeps paid ones, and drops a passed waiting list', async () => {
    const id = await makeClass('class', 5);
    sqlite.exec(`INSERT INTO class_dates (class_id, starts_at, ends_at) VALUES (${id}, datetime('now', '-100 days'), datetime('now', '-100 days', '+2 hours'))`);
    const old = Number(sqlite.prepare('SELECT MAX(id) AS id FROM class_dates').all()[0].id);
    sqlite.exec(`INSERT INTO bookings (class_id, date_id, name, email, seats, status, pay, amount_cents, token_hash) VALUES (${id}, ${old}, 'A', 'a@example.com', 1, 'booked', 'there', 4500, 'h1')`);
    sqlite.exec(`INSERT INTO bookings (class_id, date_id, name, email, seats, status, pay, amount_cents, token_hash, payment_intent_id) VALUES (${id}, ${old}, 'B', 'b@example.com', 1, 'booked', 'online', 4500, 'h2', 'pi_x')`);
    sqlite.exec(`INSERT INTO class_waitlist (class_id, date_id, email) VALUES (${id}, ${old}, 'w@example.com')`);
    const r = await purgeExpiredData(db());
    expect(r.bookings).toBe(1);
    expect(r.waitlist).toBe(1);
    expect(sqlite.prepare('SELECT name, email FROM bookings ORDER BY id').all()).toEqual([
      { name: 'Deleted customer', email: 'deleted@deleted.invalid' },
      { name: 'B', email: 'b@example.com' },
    ]);
  });

  it('shows in Contacts, and a deletion request waits for a class still to come', async () => {
    const id = await makeClass();
    const d = await addDate(id, '2099-01-09T10:00', '2099-01-09T12:00');
    await cl.book(db(), { classId: id, dateId: d, seats: 2, ...who(1) }, { now: NOW });
    expect((await listPeople(db())).find((p) => p.email === 'p1@example.com')?.bookings).toBe(1);
    expect(await deleteDataByEmail(db(), 'p1@example.com')).toEqual({ ok: false, reason: 'open_orders' });
    sqlite.exec(`UPDATE class_dates SET starts_at = datetime('now', '-3 days'), ends_at = datetime('now', '-3 days', '+2 hours')`);
    expect(await deleteDataByEmail(db(), 'p1@example.com')).toEqual({ ok: true, kind: 'email_only' });
    expect(sqlite.prepare('SELECT email FROM bookings').all()).toEqual([{ email: 'deleted@deleted.invalid' }]);
  });

  it('the booking API says no on previews and while the site is offline', async () => {
    const id = await makeClass();
    const d = await addDate(id, '2099-01-09T10:00', '2099-01-09T12:00');
    const req = () => new Request('http://localhost/api/classes/book', { method: 'POST', headers: { 'Content-Type': 'application/json', origin: 'http://localhost' }, body: JSON.stringify({ classId: id, dateId: d, seats: 1, ...who(1) }) });
    process.env.PREVIEW = 'open';
    expect((await bookRoute.POST(req())).status).toBe(409);
    delete process.env.PREVIEW;
    sqlite.exec('UPDATE shop_settings SET live = 0');
    expect((await bookRoute.POST(req())).status).toBe(409);
    sqlite.exec('UPDATE shop_settings SET live = 1');
    const ok = await bookRoute.POST(req());
    expect(ok.status).toBe(201);
    first.classes = undefined;
    expect((await bookRoute.POST(req())).status).toBe(404);
  });
});
