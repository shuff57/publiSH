// A visitor moves their booking to another day of the same class (lib/classes.ts moveBooking, the route under
// app/api/booking, the booking page): the new day is taken and the old one given up together, or nothing changes.
// Made-up classes and people only.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
const mail: { to: string; subject: string; text?: string }[] = [];
vi.mock('@/lib/email/transport', async (orig) => ({ ...(await orig<object>()), sendEmail: async (m: { to: string; subject: string; text?: string }) => { mail.push(m); return { success: true }; } }));

const cl = await import('@/lib/classes');
const { formatDay, toSql } = await import('@/lib/zoned-time');
const { siteTimeZone } = await import('@/lib/site');
const route = await import('@/app/api/booking/[token]/move/route');
const { default: BookingPage } = await import('@/app/booking/[token]/page');
const { setSiteKey } = await import('@/lib/site');
const { bookingConfirmation, bookingMoved } = await import('@/lib/email/templates/booking');

const db = () => d1(sqlite);
const DAY = 864e5;
/** A start that many days from now, on the hour. */
const at = (days: number) => toSql(new Date(Math.floor((Date.now() + days * DAY) / 36e5) * 36e5));

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  sqlite.exec('UPDATE shop_settings SET live = 1');
  setSiteKey('4u3d');
  mail.length = 0;
});
afterEach(() => { vi.unstubAllEnvs(); setSiteKey(undefined); delete process.env.PREVIEW; });

async function makeClass(name = 'Candle making', seats = 3, pay: 'there' | 'online' = 'there') {
  const r = await cl.saveClass(db(), { name, kind: 'class', price: '45', seats, pay, cancelHours: 24 }, { isImage: () => true, canPayOnline: true });
  if (!r.ok) throw new Error(r.error);
  return r.id;
}
const addDate = (classId: number, days: number) =>
  Number(sqlite.prepare('INSERT INTO class_dates (class_id, starts_at, ends_at) VALUES (?, ?, ?) RETURNING id').all(classId, at(days), at(days + 0.1))[0].id);
async function book(classId: number, dateId: number, seats = 1, n = 1) {
  const r = await cl.book(db(), { classId, dateId, seats, name: `Person ${n}`, email: `p${n}@example.test` });
  if (!r.ok) throw new Error(r.error);
  return r;
}
const dayOf = async (id: number) => (await cl.bookingById(db(), id))!.dates[0].id;
const post = (token: string, date: number | string, origin = 'http://localhost:3400') =>
  route.POST(new Request(`http://localhost:3400/api/booking/${token}/move`, { method: 'POST', headers: { origin, 'content-type': 'application/x-www-form-urlencoded' }, body: `date=${date}` }), { params: Promise.resolve({ token }) });
const page = async (token: string, q: Record<string, string> = {}) => renderToStaticMarkup(await BookingPage({ params: Promise.resolve({ token }), searchParams: Promise.resolve(q) }));

describe('moving', () => {
  it('takes the new day and gives up the old one; people, price and link stay', async () => {
    const c = await makeClass();
    const [a, b] = [addDate(c, 5), addDate(c, 9)];
    const r = await book(c, a, 2);
    expect(await cl.moveBooking(db(), r.id, b)).toMatchObject({ ok: true, booking: { seats: 2, amountCents: 9000, status: 'booked', dates: [{ id: b }] }, from: { id: a } });
    expect((await cl.bookingByToken(db(), r.token))!.dates[0].id).toBe(b);
    expect((await cl.getPublicClass(db(), 'candle-making'))!.dates.map((d) => d.left)).toEqual([3, 1]);
    // Again: it is there already, and nothing more is done.
    expect(await cl.moveBooking(db(), r.id, b)).toMatchObject({ ok: true, from: null });
  });

  it('a day without room for all of them is refused, and the old place kept', async () => {
    const c = await makeClass();
    const [a, b] = [addDate(c, 5), addDate(c, 9)];
    await book(c, b, 2, 2);
    const r = await book(c, a, 2);
    expect(await cl.moveBooking(db(), r.id, b)).toEqual({ ok: false, error: 'That day has no room for 2 people any more. Your booking has not changed. Pick another day.' });
    expect(await dayOf(r.id)).toBe(a);
    expect(await cl.daysToMoveTo(db(), (await cl.bookingById(db(), r.id))!)).toEqual([]);
  });

  it('two at once for the last place: one moves, the other keeps its day', async () => {
    const c = await makeClass();
    const [a, b] = [addDate(c, 5), addDate(c, 9)];
    await book(c, b, 2, 3);
    const [x, y] = [await book(c, a, 1, 1), await book(c, a, 1, 2)];
    const both = await Promise.all([cl.moveBooking(db(), x.id, b), cl.moveBooking(db(), y.id, b)]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect([await dayOf(x.id), await dayOf(y.id)].sort()).toEqual([a, b].sort());
    expect((await cl.getPublicClass(db(), 'candle-making'))!.dates.map((d) => d.left)).toEqual([2, 0]);
  });

  it('the same press twice at once moves it once', async () => {
    const c = await makeClass();
    const [a, b] = [addDate(c, 5), addDate(c, 9)];
    const r = await book(c, a);
    const both = await Promise.all([cl.moveBooking(db(), r.id, b), cl.moveBooking(db(), r.id, b)]);
    expect(both.every((m) => m.ok)).toBe(true);
    expect(both.filter((m) => m.ok && m.from)).toHaveLength(1);
  });

  it('refuses another class, a day called off or begun, and a class no longer shown', async () => {
    const c = await makeClass();
    const [a, off, begun, fine] = [addDate(c, 5), addDate(c, 7), addDate(c, -1), addDate(c, 9)];
    sqlite.prepare('UPDATE class_dates SET cancelled_at = CURRENT_TIMESTAMP WHERE id = ?').run(off);
    const other = addDate(await makeClass('Soap making'), 9);
    const r = await book(c, a);
    for (const day of [other, off, begun, 9999]) expect((await cl.moveBooking(db(), r.id, day)).ok, String(day)).toBe(false);
    sqlite.prepare('UPDATE classes SET visible = 0 WHERE id = ?').run(c);
    expect((await cl.moveBooking(db(), r.id, fine)).ok).toBe(false);
    expect(await dayOf(r.id)).toBe(a);
  });

  it('refuses inside the class’s own limit, and once it is cancelled', async () => {
    const c = await makeClass();
    const [soon, a, b] = [addDate(c, 0.5), addDate(c, 5), addDate(c, 9)];
    const late = await book(c, soon);
    expect(await cl.moveBooking(db(), late.id, b)).toMatchObject({ ok: false, error: expect.stringMatching(/^It is too late to change the day here\. Your booking has not changed\./) });
    const gone = await book(c, a, 1, 2);
    await cl.cancelBooking(db(), gone.id);
    expect(await cl.moveBooking(db(), gone.id, b)).toEqual({ ok: false, error: 'This booking is cancelled.' });
    expect(await dayOf(late.id)).toBe(soon);
  });

  it('refuses one paid online or booked with a pass', async () => {
    const c = await makeClass('Candle making', 3, 'online');
    const [a, b] = [addDate(c, 5), addDate(c, 9)];
    const r = await book(c, a);
    sqlite.prepare(`UPDATE bookings SET status = 'booked', payment_intent_id = 'pi_x' WHERE id = ?`).run(r.id);
    expect((await cl.moveBooking(db(), r.id, b)).ok).toBe(false);
    expect(await dayOf(r.id)).toBe(a);
    const v = (await cl.bookingById(db(), r.id))!;
    expect(cl.canMove(v)).toBe(false);
    expect(cl.canMove({ ...v, pay: 'there', passId: 4 })).toBe(false);
    expect(cl.canMove({ ...v, pay: 'there' })).toBe(true);
    expect(await page(r.token)).not.toContain('Change the day');
  });

  it('a day called off while someone moves away from it leaves the moved booking alone, and tells nobody it has room', async () => {
    const c = await makeClass();
    const [a, b] = [addDate(c, 5), addDate(c, 9)];
    const [stays, moves] = [await book(c, a, 1, 1), await book(c, a, 1, 2)];
    await cl.joinWaitlist(db(), { classId: c, dateId: a, name: 'Wait', email: 'wait@example.test', seats: 1 }).catch(() => null);
    // The list of bookings is read, then this one moves, then they are cancelled one by one.
    const real = db(); let moved = false;
    const racing = new Proxy(real, { get: (t, k) => k !== 'batch' ? Reflect.get(t, k).bind(t) : async (s: never) => {
      if (!moved) { moved = true; expect((await cl.moveBooking(real, moves.id, b)).ok).toBe(true); }
      return t.batch(s);
    } }) as typeof real;
    const off = await cl.cancelDate(racing, a);
    expect(off.map((o) => o.booking.id)).toEqual([stays.id]);
    expect(await cl.bookingById(real, moves.id)).toMatchObject({ status: 'booked', dates: [{ id: b }] });
    expect(await cl.nextInLine(real, c, a)).toBeNull();
  });

  it('refuses a booking made with a class pass and one a gift card paid, whatever the page showed', async () => {
    const c = await makeClass();
    const [a, b] = [addDate(c, 5), addDate(c, 9)];
    const [pass, gift] = [await book(c, a, 1, 1), await book(c, a, 1, 2)];
    sqlite.exec('PRAGMA foreign_keys = OFF');
    sqlite.prepare('UPDATE bookings SET pass_id = 1 WHERE id = ?').run(pass.id);
    sqlite.prepare(`UPDATE bookings SET pay = 'online' WHERE id = ?`).run(gift.id);
    for (const x of [pass, gift]) {
      expect(await cl.moveBooking(db(), x.id, b)).toEqual({ ok: false, error: 'The day of this booking can’t be changed here. Please write to us.' });
      expect(await dayOf(x.id)).toBe(a);
    }
  });

  it('a reminder already sent for the old day does not stop the one for the new day', async () => {
    const c = await makeClass();
    const [a, b] = [addDate(c, 2), addDate(c, 9)];
    const r = await book(c, a);
    const claim = (d: number) => sqlite.prepare('INSERT OR IGNORE INTO booking_reminders (booking_id, date_id) VALUES (?, ?)').run(r.id, d).changes;
    expect(claim(a)).toBe(1);
    await cl.moveBooking(db(), r.id, b);
    expect(claim(b)).toBe(1);
  });
});

describe('the button', () => {
  it('moves it, emails the person, and tells the first in line for the old day', async () => {
    const c = await makeClass('Candle making', 1);
    const [a, b] = [addDate(c, 5), addDate(c, 9)];
    const r = await book(c, a);
    vi.stubEnv('ADMIN_NOTIFY_EMAIL', 'owner@shop.example');
    expect(await cl.joinWaitlist(db(), { classId: c, dateId: a, name: 'Wait', email: 'wait@example.test', seats: 1 })).toMatchObject({ ok: true });
    const res = await post(r.token, b);
    expect([res.status, res.headers.get('location')]).toEqual([303, `/booking/${r.token}?moved=1`]);
    expect(await dayOf(r.id)).toBe(b);
    const mine = mail.find((m) => m.to === 'p1@example.test')!;
    expect(mine.subject).toBe(`Your booking moved to ${formatDay(at(9), siteTimeZone())}: Candle making`);
    expect(mail.find((m) => m.to === 'wait@example.test')?.subject).toBe('There is room now: Candle making');
    // The owner hears of it once.
    expect(mail.filter((m) => m.to === 'owner@shop.example')).toHaveLength(1);
    // Pressed again: no second round of emails.
    const sent = mail.length;
    expect((await post(r.token, b)).headers.get('location')).toBe(`/booking/${r.token}?moved=1`);
    expect(mail).toHaveLength(sent);
  });

  it('refuses another site, an unknown link and no day, and says what to do', async () => {
    const c = await makeClass();
    const [a, b] = [addDate(c, 5), addDate(c, 9)];
    const r = await book(c, a);
    expect((await post(r.token, b, 'https://elsewhere.example')).status).toBe(403);
    expect((await post('x'.repeat(40), b)).headers.get('location')).toContain('error=gone');
    expect(decodeURIComponent((await post(r.token, 'nonsense')).headers.get('location')!)).toBe(`/booking/${r.token}?day=1&error=Pick a day.`);
    sqlite.exec('UPDATE shop_settings SET live = 0');
    expect(decodeURIComponent((await post(r.token, b)).headers.get('location')!)).toContain('Your booking has not changed.');
    expect(await dayOf(r.id)).toBe(a);
    expect(mail).toEqual([]);
  });
});

describe('the booking page', () => {
  it('offers the days with room for everyone, the one day already chosen, and not the day it is on', async () => {
    const c = await makeClass();
    const [a, full, b] = [addDate(c, 5), addDate(c, 7), addDate(c, 9)];
    await book(c, full, 2, 2);
    const r = await book(c, a, 2);
    const html = await page(r.token);
    expect(html).toContain('Change the day</summary>');
    const days = html.match(/<input[^>]*name="date"[^>]*>/g)!;
    expect(days).toHaveLength(1);
    expect(days[0]).toContain(`value="${b}"`);
    expect(days[0]).toContain('checked');
    expect(html).toContain(`Move my booking to ${formatDay(at(9), siteTimeZone())}`);
    expect(html).toContain('until you press the button');
    // One that asks for its day again after a refusal is open.
    expect(html).not.toMatch(/<details[^>]*open/);
    expect(await page(r.token, { day: '1' })).toMatch(/<details[^>]*open/);
  });

  it('of more days, they choose', async () => {
    const c = await makeClass();
    const a = addDate(c, 5);
    addDate(c, 7); addDate(c, 9);
    const html = await page((await book(c, a)).token);
    expect(html).not.toContain('checked');
    expect(html).toContain('>Move my booking</button>');
  });

  it('one line in place of the button when no day has room, or when it is too late', async () => {
    const c = await makeClass();
    const [soon, a] = [addDate(c, 0.5), addDate(c, 5)];
    await book(c, soon, 2, 5);
    const html = await page((await book(c, a, 2)).token);
    expect(html).toContain('There is no other day with room for 2 people right now.');
    expect(html).not.toContain('Change the day');
    const late = await page((await book(c, soon, 1, 2)).token);
    expect(late).toContain('It is less than 24 hours to the class');
    expect(late).toContain('Contact us');
    expect(late).not.toContain('Change the day</summary>');
  });

  it('says it moved, once, with one place to look', async () => {
    const c = await makeClass();
    const [a, b] = [addDate(c, 5), addDate(c, 9)];
    const r = await book(c, a);
    await cl.moveBooking(db(), r.id, b);
    const html = await page(r.token, { moved: '1' });
    expect(html).toContain(`Moved to ${formatDay(at(9), siteTimeZone())}</h1>`);
    expect(html).toContain('We emailed the new day to p1@example.test.');
  });
});

describe('the emails', () => {
  it('the first one names what its link does; the owner’s says who moved, to when and from when', async () => {
    const c = await makeClass();
    const [a, b] = [addDate(c, 5), addDate(c, 9)];
    const r = await book(c, a, 2);
    const tz = siteTimeZone();
    const before = (await cl.bookingById(db(), r.id))!;
    expect(bookingConfirmation({ booking: before, bookingUrl: 'https://example.test/b', tz }).text).toContain('See, change or cancel: https://example.test/b');
    expect(bookingConfirmation({ booking: { ...before, passId: 3 }, bookingUrl: 'https://example.test/b', tz }).text).toContain('See or cancel: https://example.test/b');
    const m = await cl.moveBooking(db(), r.id, b);
    if (!m.ok || !m.from) throw new Error('not moved');
    const owner = bookingMoved({ booking: m.booking, from: m.from, tz, adminUrl: 'https://example.test/admin/classes/1' });
    expect(owner.subject).toBe(`Moved to ${formatDay(at(9), tz)}: Candle making (2 places)`);
    expect(owner.text).toContain('Person 1 (p1@example.test) moved 2 places for Candle making to another day.');
    expect(owner.text).toContain(`Before: ${formatDay(at(5), tz)}`);
    expect(bookingMoved({ booking: { ...m.booking, name: '<b>x</b>' }, from: m.from, tz, bookingUrl: 'https://example.test/b' }).html).not.toContain('<b>x</b>');
  });
});
