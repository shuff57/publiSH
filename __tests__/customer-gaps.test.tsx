// Small things a first-time customer trips over: who has to be counted, one way to write a time, the shop's place in the
// menu, one way on after a message, and a booking page that says just enough. Made-up classes and people only.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('next/navigation', async (orig) => ({ ...(await orig<typeof import('next/navigation')>()), useRouter: () => ({ push: () => {}, refresh: () => {} }) }));

const cl = await import('@/lib/classes');
const { beforeYouCome, theRest, whoCanCome } = await import('@/lib/class-words');
const { hoursWords } = await import('@/lib/visit');
const { shopLinkWords } = await import('@/lib/next-stop');
const { navLinkActive } = await import('@/lib/nav-active');
const { otherWay } = await import('@/app/piece/[slug]/PieceBuy');
const { default: BookingPage } = await import('@/app/booking/[token]/page');
const { default: BookForm } = await import('@/app/classes/[slug]/BookForm');
const { bookingConfirmation } = await import('@/lib/email/templates/booking');
const { setSiteKey } = await import('@/lib/site');
const { SITES } = await import('@/lib/sites');

const TZ = 'America/Los_Angeles';
const RULE = 'Children are welcome with a grown-up.';

describe('who has to be counted', () => {
  it('says the owner’s own sentence about children and grown-ups, and makes none up', () => {
    expect(whoCanCome(`Make two candles. ${RULE} Wear old clothes.`)).toBe(RULE);
    expect(whoCanCome('For ages 12 and up.\nBring an apron.')).toBe('For ages 12 and up.');
    expect(whoCanCome('Make two candles. Wear old clothes.')).toBe('');
    expect(whoCanCome('')).toBe('');
    // The class page says the rule on a line of its own, so the story comes without it: nothing is lost or said twice.
    expect(theRest(`Make two candles. ${RULE} Wear old clothes.`)).toBe('Make two candles. Wear old clothes.');
    expect(theRest('For ages 12 and up.\nBring an apron.')).toBe('Bring an apron.');
    expect(theRest('Make two candles. Wear old clothes.')).toBe('Make two candles. Wear old clothes.');
    // After booking: that, and what to bring or wear. Nothing about either: the whole of a short description.
    expect(beforeYouCome(`Make two candles. ${RULE} Wear old clothes.`)).toBe(`${RULE} Wear old clothes.`);
    expect(beforeYouCome('Make two candles.')).toBe('Make two candles.');
    expect(beforeYouCome('Meet new people. Make two candles.')).toBe('Meet new people. Make two candles.');
    expect(beforeYouCome('Meet at the back gate. Make a silver ring. Bring an apron.')).toBe('Meet at the back gate. Bring an apron.');
    expect(beforeYouCome('We melt the wax slowly. '.repeat(30))).toBe('');
    // Not about who can come.
    for (const s of ['Taught by a baker with over 20 years of experience.', 'Done in under 90 minutes.', 'Taste four aged cheeses.']) expect(whoCanCome(s)).toBe('');
  });
  it('stands over the counter, where people are counted', () => {
    const html = renderToStaticMarkup(<BookForm classId={1} kind="class" dates={[{ id: 1, when: '', day: 'Saturday, January 9', time: '10 AM to noon', left: 5, online: false }]} courseLeft={0} open cancelHours={24} pay="there" paid priceCents={4500} who={RULE} />);
    expect(html.indexOf(RULE)).toBeGreaterThan(html.indexOf('How many people?'));
    expect(html.indexOf(RULE)).toBeLessThan(html.indexOf('One person more'));
    expect(html.replace(/<[^>]+>/g, '')).toContain('Count everyone who will be there. Grown-ups count too.');
  });
});

describe('one way to write a time', () => {
  it('an owner’s hours read like every other time; what can’t be read for certain stays', () => {
    expect(hoursWords('10 am – 6 pm')).toBe('10 AM to 6 PM');
    expect(hoursWords('9:30am-1pm, 2pm-5pm')).toBe('9:30 AM to 1 PM, 2 PM to 5 PM');
    for (const asIs of ['Closed', 'By appointment', '10:00 – 18:00']) expect(hoursWords(asIs)).toBe(asIs);
  });
});

describe('the shop', () => {
  it('is marked in the menu on a product’s page, and Home is not', () => {
    const nav = [{ href: '/' }, { href: '/#products' }, { href: '/classes' }];
    const now = { slug: null, shopHref: '/#products', nav };
    expect(nav.map((l) => navLinkActive(l.href, '/piece/pillar', now))).toEqual([false, true, false]);
  });
  it('is the one way on after a message, in the words Home uses', () => {
    const sec = (content: Record<string, unknown>, hidden = false) => ({ id: 'a', type: 'cta', content, layout: {}, hidden }) as never;
    expect(shopLinkWords({ sections: [sec({ primary: { label: 'Hidden', href: '/#products' } }, true), sec({ title: 'Hi', primary: { label: 'See our candles', href: '/#products' } })] })).toBe('See our candles');
    expect(shopLinkWords({ sections: [sec({ primary: { label: 'Book', href: '/classes' } })] })).toBeNull();
  });
  it('the second way to ask reads as another way to do the same', () => {
    expect(otherWay('https://ig.me/m/example')).toBe('Or ask us on Instagram');
    expect(otherWay('mailto:shop@example.test')).toBe('Or ask us by email');
    expect(otherWay('https://example.test/order')).toBeNull();
  });
});

describe('the booking page', () => {
  beforeEach(() => {
    sqlite = openMemoryDb();
    const dir = path.join(process.cwd(), 'migrations');
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
    setSiteKey('3d4u');
  });
  afterEach(() => setSiteKey(undefined));

  async function booked(description = RULE) {
    const db = d1(sqlite);
    const c = await cl.saveClass(db, { name: 'Candle making', kind: 'class', price: '45', seats: 5, pay: 'there', description }, { isImage: () => true, canPayOnline: true });
    if (!c.ok) throw new Error(c.error);
    const y = new Date().getUTCFullYear() + 1;
    const d = await cl.addDate(db, c.id, { start: `${y}-01-09T10:00`, end: `${y}-01-09T12:00` }, TZ);
    if (!d.ok) throw new Error(d.error);
    const r = await cl.book(db, { classId: c.id, dateId: d.id, seats: 2, name: 'Alex', email: 'alex@example.test' });
    if (!r.ok) throw new Error(r.error);
    return r;
  }
  const page = async (token: string, q: Record<string, string>) => renderToStaticMarkup(await BookingPage({ params: Promise.resolve({ token }), searchParams: Promise.resolve(q) }));

  it('offers another day under both answers, not between the question and them', async () => {
    sqlite.exec('UPDATE shop_settings SET live = 1');
    const r = await booked();
    const c = sqlite.prepare('SELECT id FROM classes').all()[0] as { id: number };
    const y = new Date().getUTCFullYear() + 1;
    expect((await cl.addDate(d1(sqlite), c.id, { start: `${y}-01-16T10:00`, end: `${y}-01-16T12:00` }, TZ)).ok).toBe(true);
    const html = await page(r.token, {});
    const [keep, cancel, other] = ['No, keep my booking', 'Yes, cancel my booking', 'Change the day instead'].map((w) => html.indexOf(w));
    expect(keep).toBeGreaterThan(0);
    expect(cancel).toBeGreaterThan(keep);
    expect(other).toBeGreaterThan(cancel);
    expect(html.split('Change the day instead')).toHaveLength(2);
  });
  it('a class with a short line and a longer text says one of them before the days, unless the text says what to bring', async () => {
    const { default: ClassPage } = await import('@/app/classes/[slug]/page');
    setSiteKey('testcandles');
    const testSite = SITES['testcandles' as keyof typeof SITES] as { classes?: boolean };
    const had = testSite.classes;
    testSite.classes = true;
    sqlite.exec('UPDATE shop_settings SET live = 1');
    const draw = async (description: string, summary: string) => {
      sqlite.exec('DELETE FROM classes');
      const c = await cl.saveClass(d1(sqlite), { name: 'Candle making', kind: 'class', price: '45', seats: 5, pay: 'there', summary, description }, { isImage: () => true, canPayOnline: true });
      if (!c.ok) throw new Error(c.error);
      const { slug } = sqlite.prepare('SELECT slug FROM classes WHERE id = ?').all(c.id)[0] as { slug: string };
      const html = renderToStaticMarkup(await ClassPage({ params: Promise.resolve({ slug }), searchParams: Promise.resolve({}) }));
      // What a site without its own CSS shows, before the photo and the form, and after.
      const shown = html.replace(/<p class="[^"]*own-css-only[^"]*">[\s\S]*?<\/p>/g, '');
      const at = shown.search(/class="[^"]*split/);
      expect(at).toBeGreaterThan(0);
      return [shown.slice(0, at), shown.slice(at)];
    };
    const [before, after] = await draw(`We pour two jars. ${RULE}`, 'Pour two jars to take home.');
    expect(before).toContain('Pour two jars to take home.');
    expect(before).toContain(RULE);
    expect(before).not.toContain('We pour two jars.');
    expect(after).toContain('We pour two jars.');
    const [apron] = await draw(`Bring an apron. ${RULE}`, 'Pour two jars to take home.');
    expect(apron).toContain('Bring an apron.');
    // A rule about children too long for a line of its own, and how to pay: known before booking too.
    const long = `${'Children under 12 are welcome when a parent stays with them for the whole of the class, all evening. '.repeat(3)}${'Children sit with a parent.'}`;
    expect(whoCanCome(long)).toBe('');
    expect((await draw(long, 'Pour two jars to take home.'))[0]).toContain('Children sit with a parent.');
    expect((await draw(`Cash only, please. ${RULE}`, 'Pour two jars to take home.'))[0]).toContain('Cash only, please.');
    const [alone] = await draw(`We pour two jars. ${RULE}`, '');
    expect(alone).toContain('We pour two jars.');
    testSite.classes = had;
  }, 60_000);

  it('booked: one short line, and the class’s own words before they come', async () => {
    const r = await booked();
    const html = await page(r.token, { new: '1' });
    expect(html).toContain('Thank you, Alex. We emailed the details to alex@example.test.</p>');
    expect(html).toMatch(new RegExp(`Before you come</h3><p>${RULE}`));
    expect(html).toContain('10 AM to noon');
  });
  it('a long story is not told twice: only what it says about who can come', async () => {
    const r = await booked(`${'We melt the wax slowly. '.repeat(30)}${RULE}`);
    const html = await page(r.token, {});
    expect(html).toContain(`Before you come</h3><p>${RULE}</p>`);
    expect(html).not.toContain('We melt the wax');
  });
  it('cancelled: calm, one button, and the class and day in quiet words', async () => {
    const r = await booked();
    await cl.cancelBooking(d1(sqlite), r.id);
    const html = await page(r.token, { cancelled: '1' });
    expect(html).toContain('Your booking is cancelled');
    expect(html).not.toMatch(/>Cancelled</);
    expect(html).not.toContain('Before you come');
    expect(html).not.toContain('Nothing to pay');
    // It was to be paid at the class, so nothing is owed now.
    expect(html).toContain('You don’t have to pay anything.');
    expect(html.match(/class="btn"/g)).toHaveLength(1);
    expect(html).toContain('Book another day');
    expect(html).toContain('See all classes');
    expect(html).toContain('10 AM to noon');
  });
  it('the email writes the day and hours the same way', async () => {
    const r = await booked();
    const b = (await cl.bookingById(d1(sqlite), r.id))!;
    expect(bookingConfirmation({ booking: b, bookingUrl: 'https://example.test/b', tz: TZ }).text).toMatch(/January 9, 10 AM to noon/);
  });
});

it('opening hours: plain words, and the owner’s exact text and styling hook on a site with its own CSS', async () => {
  const { default: PageView } = await import('@/components/site-sections/render');
  const { sampleShopData } = await import('@/components/site-sections/sample-shop');
  const doc = { version: 1 as const, sections: [{ id: 'h', type: 'hours', content: { title: 'Hours', hours: [{ days: 'Monday', time: '10 am – 6 pm' }] }, layout: {} }] };
  const html = renderToStaticMarkup(<PageView doc={doc as never} shop={sampleShopData('candles', 'Corner shop')} title="Page" />);
  expect(html).toContain('<span class="plain-only">10 AM to 6 PM</span>');
  expect(html).toContain('<span class="own-css-only" data-part="hours.time">10 am – 6 pm</span>');
});
