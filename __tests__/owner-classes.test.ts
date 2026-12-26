// The owner's Classes screens, the part behind them (lib/classes.ts, lib/class-words.ts, app/api/admin/classes): who is
// coming day by day, a class saved together with its days, and the words after a save.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { role: 'admin' } }) }));

const cl = await import('@/lib/classes');
const words = await import('@/lib/class-words');
const { bookingsOpen } = await import('@/lib/class-booking-open');
const { setSiteKey } = await import('@/lib/site');
const { SITES } = await import('@/lib/sites');
const route = await import('@/app/api/admin/classes/route');
const datesRoute = await import('@/app/api/admin/classes/[id]/dates/route');
const first = SITES['4u3d'] as { classes?: boolean };

const db = () => d1(sqlite);
const TZ = 'America/Los_Angeles';
const NOW = new Date('2026-12-22T18:00:00Z');
const opts = { isImage: () => true, canPayOnline: false, tz: TZ, now: NOW };
const day = (d: string, from = '10:00', to = '12:00') => ({ start: `${d}T${from}`, end: `${d}T${to}` });
const count = (table: string) => Number(sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).all()[0].n);

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  setSiteKey('4u3d');
  first.classes = true;
  delete process.env.PREVIEW;
});
afterEach(() => {
  first.classes = undefined;
  delete process.env.PREVIEW;
  setSiteKey(undefined);
});

async function make(name: string, dates: object[], over: object = {}) {
  const r = await cl.createClass(db(), { name, price: '45', seats: 10, dates, ...over }, opts);
  if (!r.ok) throw new Error(r.error);
  const ids = sqlite.prepare(`SELECT id FROM class_dates WHERE class_id = ${r.id} ORDER BY starts_at`).all().map((d) => Number(d.id));
  return { ...r, ids };
}
async function book(classId: number, dateId: number | null, name: string, seats: number) {
  const r = await cl.book(db(), { classId, dateId, seats, name, email: `${name.split(' ')[0].toLowerCase()}@example.com`, phone: '530 555 0101' }, { now: NOW });
  if (!r.ok) throw new Error(r.error);
  return r.id;
}

describe('who is coming, day by day', () => {
  it('counts each day by itself, never the class’s total, soonest first across classes', async () => {
    const candles = await make('Candle making', [day('2027-01-03'), day('2026-12-27')]);
    const wreaths = await make('Wreaths', [day('2026-12-31')]);
    await book(candles.id, candles.ids[0], 'Mara Ellison', 2);
    await book(candles.id, candles.ids[0], 'Ines Calder', 3);
    await book(candles.id, candles.ids[0], 'Theo Park', 1);
    await book(candles.id, candles.ids[1], 'Joss Reed', 2);
    const gone = await book(candles.id, candles.ids[0], 'Gone Away', 1);
    await cl.cancelBooking(db(), gone, { now: NOW, byOwner: true });

    const up = await cl.adminComingUp(db(), NOW);
    expect(up.map((d) => [d.name, d.coming, d.left])).toEqual([['Candle making', 6, 4], ['Wreaths', 0, 10], ['Candle making', 2, 8]]);
    expect(up[0].people.map((p) => [p.name, p.seats])).toEqual([['Ines Calder', 3], ['Mara Ellison', 2], ['Theo Park', 1]]);
    expect(up[0].people[0]).toMatchObject({ email: 'ines@example.com', phone: '530 555 0101' });
    expect(up[2].people.map((p) => p.name)).toEqual(['Joss Reed']);
    expect(up[1].classId).toBe(wreaths.id);
  });

  it('keeps a class that is going on now, and leaves out days that are over, cancelled, or of a deleted class', async () => {
    const a = await make('Morning', [day('2026-12-23'), day('2026-12-24'), day('2026-12-26')]);
    const b = await make('Deleted', [day('2026-12-25')]);
    await cl.archiveClass(db(), b.id);
    await cl.cancelDate(db(), a.ids[2]);
    const during = new Date('2026-12-24T19:00:00Z');
    expect((await cl.adminComingUp(db(), during)).map((d) => d.id)).toEqual([a.ids[1]]);
  });

  it('a course’s people come to each of its days, and a waiting online payment is nobody yet', async () => {
    const c = await make('Pottery course', [day('2027-01-16'), day('2027-01-09')], { kind: 'course' });
    await book(c.id, null, 'Ines Calder', 2);
    sqlite.exec(`INSERT INTO bookings (class_id, date_id, name, email, seats, status, pay, token_hash) VALUES (${c.id}, NULL, 'Not Paid', 'n@example.com', 4, 'pending_payment', 'online', 'h')`);
    const up = await cl.adminComingUp(db(), NOW);
    expect(up.map((d) => [d.course, d.coming, d.people.length])).toEqual([[{ day: 1, of: 2 }, 2, 1], [{ day: 2, of: 2 }, 2, 1]]);
  });

  it('lists the owner’s classes by their soonest day, those with none last', async () => {
    const at = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
    const o = { ...opts, now: new Date() };
    for (const [name, d] of [['Later', 40], ['Sooner', 9]] as const) await cl.createClass(db(), { name, price: '1', seats: 1, dates: [day(at(d))] }, o);
    await cl.saveClass(db(), { name: 'No day', price: '1', seats: 1 }, opts);
    const list = await cl.adminListClasses(db());
    expect(list.map((c) => c.name)).toEqual(['Sooner', 'Later', 'No day']);
    expect(list[0].next!.endsAt > list[0].next!.startsAt).toBe(true);
    expect(list[2].next).toBeNull();
  });

  it('knows the hours of the class added last, to offer them for the next one', async () => {
    const o = { ...opts, now: new Date() };
    const soon = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
    await cl.createClass(db(), { name: 'Evening', price: '1', seats: 1, dates: [day(soon, '18:30', '20:00')] }, o);
    expect(await cl.lastClassTimes(db(), opts.tz)).toEqual({ starts: '18:30', ends: '20:00' });
  });
});

describe('a class and its first day, saved together', () => {
  it('refuses a missing price, places or day, says which box, and saves nothing', async () => {
    const full = { name: 'Wreath candles', price: '30', seats: 6, dates: [day('2027-01-09')] };
    const tries: [object, string, RegExp][] = [
      [{ name: ' ' }, 'name', /Type a name for the class/],
      [{ price: undefined }, 'price', /Type the price for one person, like 30/],
      [{ price: '' }, 'price', /tick “It’s free”/],
      [{ price: 'thirty' }, 'price', /as a number/],
      [{ seats: undefined }, 'seats', /Type how many people can come/],
      [{ seats: 501 }, 'seats', /1 to 500/],
      [{ dates: undefined }, 'day', /Choose the day/],
      [{ dates: [] }, 'day', /Choose the day/],
      [{ dates: [day('2027-01-09', '10:00', '09:00')] }, 'ends', /ends before it starts/],
      [{ dates: [day('2026-12-01')] }, 'day', /That time has gone/],
      [{ dates: [day('2027-01-09'), { start: '2027-01-16T10:00', end: '' }] }, 'day', /Choose the day/],
    ];
    for (const [over, field, error] of tries) {
      const r = await cl.createClass(db(), { ...full, ...over }, opts);
      expect(r, JSON.stringify(over)).toMatchObject({ ok: false, field });
      expect(!r.ok && r.error, JSON.stringify(over)).toMatch(error);
    }
    expect([count('classes'), count('class_dates')]).toEqual([0, 0]);
    expect(await cl.createClass(db(), full, opts)).toMatchObject({ ok: true, slug: 'wreath-candles' });
    expect((await cl.getPublicClass(db(), 'wreath-candles', NOW))?.dates).toMatchObject([{ startsAt: '2027-01-09 18:00:00', left: 6 }]);
  });

  it('two classes with one name keep their own days', async () => {
    const a = await make('Candles', [day('2027-01-09')]);
    const b = await make('Candles', [day('2027-01-10'), day('2027-01-11')]);
    expect(b.slug).toBe('candles-2');
    expect(a.ids).toHaveLength(1);
    expect(b.ids).toHaveLength(2);
    expect(count('class_dates')).toBe(3);
  });

  it('leaves no class behind when a day can’t be stored', async () => {
    sqlite.exec(`CREATE TRIGGER no_days BEFORE INSERT ON class_dates BEGIN SELECT RAISE(ABORT, 'disk full'); END`);
    await expect(cl.createClass(db(), { name: 'Half', price: '1', seats: 1, dates: [day('2027-01-09')] }, opts)).rejects.toThrow();
    expect(count('classes')).toBe(0);
  });

  it('the route takes it in one request, names the box it refuses, and says the day back in full', async () => {
    const post = (body: object) => route.POST(new Request('http://localhost/api/admin/classes', { method: 'POST', headers: { 'Content-Type': 'application/json', origin: 'http://localhost' }, body: JSON.stringify(body) }));
    const no = await post({ name: 'Wreath candles', seats: 6, dates: [day('2099-01-09')] });
    expect(no.status).toBe(400);
    expect(await no.json()).toMatchObject({ success: false, field: 'price' });
    expect(count('classes')).toBe(0);
    const yes = await post({ name: 'Wreath candles', price: '30', seats: 6, dates: [day('2099-01-09')] });
    expect(await yes.json()).toMatchObject({ success: true, data: { slug: 'wreath-candles', days: ['Friday, January 9, 2099, 10 AM to noon'] } });
    const id = Number(sqlite.prepare('SELECT id FROM classes').all()[0].id);
    const more = await datesRoute.POST(
      new Request('http://localhost/x', { method: 'POST', headers: { 'Content-Type': 'application/json', origin: 'http://localhost' }, body: JSON.stringify(day('2099-01-10', '18:30', '20:00')) }),
      { params: Promise.resolve({ id: String(id) }) }
    );
    expect(await more.json()).toMatchObject({ success: true, data: { when: 'Saturday, January 10, 2099, 6:30 PM to 8 PM' } });
  });
});

describe('the words', () => {
  it('says days and hours the way people do', () => {
    expect(words.plainHours('2026-12-27 18:00:00', '2026-12-27 20:00:00', TZ)).toBe('10 AM to noon');
    expect(words.plainHours('2026-12-27 20:30:00', '2026-12-28 08:00:00', TZ)).toBe('12:30 PM to Monday, December 28, midnight');
    expect(words.plainDay('2026-12-27 18:00:00', TZ, NOW)).toBe('Sunday, December 27');
    expect(words.plainDay('2027-12-26 18:00:00', TZ, NOW)).toBe('Sunday, December 26, 2027');
    expect(words.plainWhen('2026-12-27 18:00:00', '2026-12-27 20:00:00', TZ)).toBe('Sunday, December 27, 10 AM to noon');
    // Home's one line for a class: the day short, the hours whole.
    expect(words.shortWhen('2026-12-27 18:00:00', '2026-12-27 20:00:00', TZ)).toBe('Sun, December 27, 10 AM to noon');
    // More people than places is the owner's own doing ("Add them even if it is full"), and said as it is.
    expect([[0, 10], [0, 1], [6, 10], [10, 10], [12, 10]].map(([n, of]) => words.bookedWords(n, of))).toEqual([
      'Nobody has booked yet, 10 places', 'Nobody has booked yet, 1 place', '6 of 10 places booked', 'Full: 10 of 10 places booked', 'Full: 12 people for 10 places',
    ]);
  });

  it('says what to type for a price, places and a day', () => {
    expect(words.priceProblem('', false)).toMatch(/like 30/);
    expect(words.priceProblem('0', false)).toMatch(/above 0, or tick/);
    expect(words.priceProblem('', true)).toBeNull();
    expect(words.priceProblem('$30', false)).toBeNull();
    expect(words.placesProblem('')).toMatch(/like 8/);
    expect(words.placesProblem('2.5')).toMatch(/whole number/);
    expect(words.placesProblem('6')).toBeNull();
    expect(words.hoursProblem('')).toMatch(/like 24/);
    expect(words.hoursProblem('0')).toBeNull();
    expect(words.dayProblems(words.NO_DAY)).toEqual({ day: 'Choose the day.', starts: 'Choose the time it starts.', ends: 'Choose the time it ends.' });
    const d = { day: '2027-01-09', starts: '10:00', ends: '12:00', endDay: '' };
    expect(words.dayProblems(d, '2026-12-22')).toEqual({});
    expect(words.dayProblems({ ...d, day: '2026-01-09' }, '2026-12-22').day).toMatch(/has gone/);
    expect(words.dayProblems({ ...d, ends: '09:00' }).ends).toMatch(/AM.*PM/);
    expect(words.dayProblems({ ...d, ends: '09:00', endDay: '2027-01-10' })).toEqual({});
    expect(words.dayProblems({ ...d, endDay: '2027-01-08' }).endDay).toMatch(/before the first day/);
    expect(words.dayTimes({ ...d, endDay: '2027-01-10' })).toEqual({ start: '2027-01-09T10:00', end: '2027-01-10T12:00' });
    expect([words.twoHoursOn('10:15'), words.twoHoursOn('23:00'), words.twoHoursOn('')]).toEqual(['12:15', '', '']);
  });

  it('says people can book only when they can', async () => {
    expect(words.classSaved('Wreath candles', { visible: true, open: true })).toBe('Wreath candles is on your site. People can book it now.');
    expect(words.classSaved('Wreath candles', { visible: true, open: false })).toBe('Wreath candles is saved. People can book it as soon as your site opens.');
    expect(words.classSaved('Wreath candles', { visible: false, open: true })).toMatch(/is saved\. It is hidden/);
    expect(words.changesSaved({ visible: true, open: true, bookable: 'yes' })).toBe('Saved. People can book it now.');
    expect(words.changesSaved({ visible: true, open: true, bookable: 'none' })).toMatch(/Add a day/);
    expect(words.changesSaved({ visible: true, open: true, bookable: 'full' })).toBe('Saved.');
    // A new site starts closed.
    expect(await bookingsOpen(db())).toBe(false);
    sqlite.exec('UPDATE shop_settings SET live = 1');
    expect(await bookingsOpen(db())).toBe(true);
    process.env.PREVIEW = 'open';
    expect(await bookingsOpen(db())).toBe(false);
  });
});

describe('adding someone to a class that is full', () => {
  // The owner's screen offers "Add anyway" by reading the booking's own words (components/admin-ui/ClassDates.tsx).
  it('knows both ways a booking says there is no room', () => {
    const screen = readFileSync('components/admin-ui/ClassDates.tsx', 'utf8');
    const rules = readFileSync('lib/classes.ts', 'utf8');
    expect(screen).toContain('/places left|is full/');
    expect(rules).toMatch(/There are not \$\{[^}]+\} places left\./);
    expect(rules).toContain('is full.');
  });
});
