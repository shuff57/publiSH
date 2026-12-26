// The client's own monthly marketing to-do (owner's direction change, 2026-12-10): a "This month" list on Admin →
// Report, two items ticked by the site itself (worked out, never stored), the rest by the client (per month, a new
// month starts unticked); the report email on the 1st goes to every Live client (no Marketing row: on) unless the
// owner or the client switched it off; the board shows progress read-only and keeps a minutes log for the setup fee.
// Made-up sites only (helpers/test-sites.ts).
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let sqlite: DatabaseSync;
let session: { user: { role: string } } | null = null;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));
let cookieHeader = '';
vi.mock('next/headers', () => ({ headers: async () => new Headers(cookieHeader ? { cookie: cookieHeader } : {}) }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
  redirect: (to: string) => {
    throw Object.assign(new Error('NEXT_REDIRECT'), { to });
  },
}));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));

const items = await import('@/lib/marketing-todo-items');
const todo = await import('@/lib/marketing-todo');
const mk = await import('@/lib/marketing');
const mr = await import('@/lib/monthly-report');
const sr = await import('@/lib/signed-report');
const { sendMonthlyReports } = await import('@/lib/monthly-report-send');
const { monthlyReportEmail } = await import('@/lib/email/templates/monthly-report');
const sf = await import('@/lib/signed-flags');
const { setSiteKey } = await import('@/lib/site');
const { stagingUrl } = await import('@/lib/hosted-stage');
const tickRoute = await import('@/app/api/admin/marketing/route');
const reportRoute = await import('@/app/api/publish/report/route');
const statusRoute = await import('@/app/api/publish/trial-status/route');
const flagsRoute = await import('@/app/api/publish/marketing-flags/route');
const owner = await import('@/lib/publish-owner');
const ownerRoute = await import('@/app/api/publish/owner/marketing/route');
const { default: MarketingTodo } = await import('@/components/admin-ui/MarketingTodo');
const { default: ReportPage } = await import('@/app/(admin)/admin/report/page');
const { default: MarketingPage } = await import('@/app/(admin)/admin/marketing/page');
const rc = await import('@/lib/report-client');

const MASTER = 'm'.repeat(48);
const SESSION = 's'.repeat(48);
const SITE_ORIGIN = 'https://testcandles.lefthanddev.com';
const PUBLISH = 'https://publish.lefthanddev.com';
const rows = (sql: string) => sqlite.prepare(sql).all();
const db = () => d1(sqlite);
// Mid-December 2026 on the site's calendar (Pacific).
const DEC = new Date('2026-12-15T18:00:00Z');
const JAN = new Date('2027-01-02T18:00:00Z');
const NONE = { addons: [], boardReportOff: false };

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  setSiteKey('testcandles');
  session = { user: { role: 'admin' } };
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', SITE_ORIGIN);
  // No real network: a test that wants publiSH to answer says so (boardSays).
  vi.stubGlobal('fetch', async () => {
    throw new Error('offline');
  });
  sf.resetFlagsMemo();
  cookieHeader = '';
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  setSiteKey(undefined);
});

const put = (body: unknown, origin = SITE_ORIGIN) =>
  tickRoute.PUT(new Request(`${SITE_ORIGIN}/api/admin/marketing`, { method: 'PUT', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body) }));
const setGoogle = () => sqlite.exec(`INSERT INTO site_profile (id, data) VALUES (1, '{"googleReview":"https://g.page/r/abc123/review"}')`);
const ids = (t: { lines: { id: string }[] }) => t.lines.map((l) => l.id);
const line = (t: { lines: { id: string; done: boolean }[] }, id: string) => t.lines.find((l) => l.id === id)!;

/** publiSH answers the site's signed flags request, in this same process and database (the site is testcandles). */
const asPublish = async (input: string | URL | Request, init?: RequestInit) => {
  setSiteKey('showcase');
  try {
    return await flagsRoute.GET(new Request(String(input), init));
  } finally {
    setSiteKey('testcandles');
  }
};
/** The owner sets this on the board, and the site (with its report key) can ask for it. */
async function boardSays(patch: Parameters<typeof mk.saveClient>[2]) {
  sqlite.exec(`INSERT OR IGNORE INTO hosted_sites (site_key, client, status) VALUES ('testcandles', 'Test Candle Co', 'customer')`);
  await mk.saveClient(db(), 'testcandles', patch);
  vi.stubEnv('PUBLISH_REPORT_SECRET', MASTER);
  vi.stubEnv('REPORT_KEY', await sr.siteReportKey(MASTER, 'testcandles'));
  vi.stubGlobal('fetch', asPublish);
  sf.resetFlagsMemo();
}

describe('the list on Admin → Report', () => {
  it('shows only the items that apply: always reviews and Checks; Google items with a review link; add-ons when switched on', async () => {
    expect(ids(await todo.buildTodo(db(), DEC, NONE))).toEqual(['reviews', 'checks']);
    setGoogle();
    expect(ids(await todo.buildTodo(db(), DEC, NONE))).toEqual(['reviews', 'checks', 'gposts', 'greplies']);
    expect(ids(await todo.buildTodo(db(), DEC, { addons: ['hashtag', 'newsletters'], boardReportOff: false }))).toEqual(['reviews', 'checks', 'gposts', 'greplies', 'hashtag', 'email']);
    // The own mail server alone no longer brings the email item: sending is the Email newsletters add-on (2026-12-12).
    expect(ids(await todo.buildTodo(db(), DEC, { addons: ['mail'], boardReportOff: false }))).toEqual(['reviews', 'checks', 'gposts', 'greplies']);
    // On the site, from the board over the signed request (lib/signed-flags.ts).
    await boardSays({ newsletters: true });
    expect(ids(await todo.buildTodo(db(), DEC, await todo.ownFlags()))).toEqual(['reviews', 'checks', 'gposts', 'greplies', 'email']);
  });

  it('ticks reviews and Checks itself from what the site sees, and stores neither', async () => {
    vi.useFakeTimers({ now: DEC, toFake: ['Date'] });
    // No reviews this month: done, "No new reviews".
    let t = await todo.buildTodo(db(), DEC, NONE);
    expect(line(t, 'reviews')).toMatchObject({ done: true, count: 0, status: 'No new reviews' });
    sqlite.exec(`
      INSERT INTO customers (email, name) VALUES ('buyer@client.example', 'A Buyer');
      INSERT INTO orders (customer_id, status, total_amount, created_at) VALUES (1, 'delivered', 10, '2026-11-01 10:00:00'), (1, 'delivered', 10, '2026-11-01 10:00:00'), (1, 'delivered', 10, '2026-11-01 10:00:00');
      INSERT INTO guest_book (order_id, customer_id, rating, comment, display_name, created_at) VALUES (1, 1, 5, 'great', 'A.', '2026-12-05 10:00:00');
      INSERT INTO guest_book (order_id, customer_id, rating, comment, display_name, hidden, created_at) VALUES (2, 1, 1, 'spam', 'B.', 1, '2026-12-06 10:00:00');
      INSERT INTO guest_book (order_id, customer_id, rating, comment, display_name, created_at) VALUES (3, 1, 4, 'older', 'C.', '2026-11-20 10:00:00');
    `);
    t = await todo.buildTodo(db(), DEC, NONE);
    expect(line(t, 'reviews')).toMatchObject({ done: false, count: 1, status: '1 review to reply to' });
    sqlite.exec(`UPDATE guest_book SET maker_reply = 'Thank you!' WHERE order_id = 1`);
    // The hidden one and last month's don't count.
    expect(line(await todo.buildTodo(db(), DEC, NONE), 'reviews')).toMatchObject({ done: true, status: '1 new review, all replied to' });

    // A published page with a photo and no description: one thing to fix, linked to that page's Checks.
    const doc = (alt: string) => JSON.stringify({ sections: [{ id: 's1', type: 'photo', content: { image: '/p.jpg', imageAlt: alt } }] });
    sqlite.prepare('INSERT INTO site_pages (key, published) VALUES (?, ?)').run('home', doc(''));
    sqlite.prepare('INSERT INTO site_pages (key, draft) VALUES (?, ?)').run('about', doc(''));
    t = await todo.buildTodo(db(), DEC, NONE);
    expect(line(t, 'checks')).toMatchObject({ done: false, count: 1, href: '/admin/pages/home?panel=checks' });
    sqlite.prepare('UPDATE site_pages SET published = ? WHERE key = ?').run(doc('A candle on a shelf'), 'home');
    expect(line(await todo.buildTodo(db(), DEC, NONE), 'checks')).toMatchObject({ done: true, count: 0 });

    // The client can't tick them: they aren't hand ticks, and (second guard) an item the site ticks is never allowed.
    for (const tick of ['reviews', 'checks']) {
      expect((await put({ tick, done: true })).status).toBe(400);
      expect(items.isHandTick(tick)).toBe(false);
      expect(await todo.tickAllowed(db(), tick as never, { addons: ['hashtag', 'mail'], boardReportOff: false })).toBe(false);
    }
    expect(rows('SELECT * FROM marketing_ticks')).toEqual([]);
  });

  it('keeps hand ticks per month: a new month starts unticked and nothing carries over', async () => {
    setGoogle();
    vi.useFakeTimers({ now: DEC, toFake: ['Date'] });
    expect((await put({ tick: 'gpost1', done: true })).status).toBe(200);
    expect((await put({ tick: 'gpost2', done: true })).status).toBe(200);
    expect((await put({ tick: 'greplies', done: true })).status).toBe(200);
    let t = await todo.buildTodo(db(), DEC, NONE);
    expect(line(t, 'gposts')).toMatchObject({ done: false, count: 2, weeks: [true, true, false, false], status: '2 of 4 weeks' });
    expect(line(t, 'greplies').done).toBe(true);
    await put({ tick: 'gpost3', done: true });
    await put({ tick: 'gpost4', done: true });
    expect(line(await todo.buildTodo(db(), DEC, NONE), 'gposts').done).toBe(true);
    // Unticking works.
    await put({ tick: 'greplies', done: false });
    expect(line(await todo.buildTodo(db(), DEC, NONE), 'greplies').done).toBe(false);
    expect(rows('SELECT DISTINCT month FROM marketing_ticks')).toEqual([{ month: '2026-12' }]);

    // January: everything the client ticks starts again; December's rows are left alone, not carried.
    vi.setSystemTime(JAN);
    t = await todo.buildTodo(db(), JAN, NONE);
    expect(t.month).toBe('2027-01');
    expect(t.lines.filter((l) => !l.auto).every((l) => !l.done)).toBe(true);
    await put({ tick: 'gpost1', done: true });
    expect(rows(`SELECT item FROM marketing_ticks WHERE month = '2027-01'`)).toEqual([{ item: 'gpost1' }]);
    expect(rows(`SELECT COUNT(*) AS n FROM marketing_ticks WHERE month = '2026-12'`)).toEqual([{ n: 4 }]);
  });

  it('asks for reviews only after a month with customers: an order that sold or a class booked, last month', async () => {
    vi.useFakeTimers({ now: DEC, toFake: ['Date'] });
    const has = async () => ids(await todo.buildTodo(db(), DEC, NONE)).includes('askreview');
    expect(await has()).toBe(false);
    expect((await put({ tick: 'askreview', done: true })).status).toBe(400);
    sqlite.exec(`INSERT INTO customers (email, name) VALUES ('buyer@client.example', 'A Buyer')`);
    // Not last month, or never paid: still nothing to ask.
    sqlite.exec(`INSERT INTO orders (customer_id, status, total_amount, created_at) VALUES (1, 'delivered', 10, '2026-12-03 10:00:00'), (1, 'delivered', 10, '2026-10-20 10:00:00'), (1, 'pending_payment', 10, '2026-11-12 10:00:00')`);
    expect(await has()).toBe(false);
    // An order that sold in November.
    sqlite.exec(`INSERT INTO orders (customer_id, status, total_amount, created_at) VALUES (1, 'shipped', 10, '2026-11-12 10:00:00')`);
    expect(await has()).toBe(true);
    setGoogle();
    // After the Google items, linked to Admin → Reviews, ticked by hand.
    const t = await todo.buildTodo(db(), DEC, NONE);
    expect(ids(t)).toEqual(['reviews', 'checks', 'gposts', 'greplies', 'askreview']);
    expect(line(t, 'askreview')).toMatchObject({ done: false, auto: false, href: '/admin/reviews', tick: 'askreview', label: 'Ask last month’s customers for a review' });
    expect((await put({ tick: 'askreview', done: true })).status).toBe(200);
    expect(line(await todo.buildTodo(db(), DEC, NONE), 'askreview').done).toBe(true);
    // January: December's customers (the Dec 3 order) count now, and December's tick doesn't carry over.
    vi.setSystemTime(JAN);
    expect(line(await todo.buildTodo(db(), JAN, NONE), 'askreview').done).toBe(false);
    // February: no January customers, so it isn't on the list.
    expect(ids(await todo.buildTodo(db(), new Date('2027-02-10T18:00:00Z'), NONE))).not.toContain('askreview');
    expect(rows(`SELECT month, item FROM marketing_ticks WHERE item = 'askreview'`)).toEqual([{ month: '2026-12', item: 'askreview' }]);
  });

  it('a class booked last month counts too; a cancelled or unpaid one doesn’t', async () => {
    sqlite.exec(`INSERT INTO classes (slug, name, kind, seats) VALUES ('wheel', 'Wheel throwing', 'class', 10)`);
    const book = (status: string, at: string, h: string) =>
      sqlite.exec(`INSERT INTO bookings (class_id, name, email, seats, status, pay, token_hash, created_at) VALUES (1, 'Pat', 'pat@client.example', 1, '${status}', 'there', '${h}', '${at}')`);
    book('cancelled', '2026-11-05 10:00:00', 'h1');
    book('pending_payment', '2026-11-06 10:00:00', 'h2');
    expect(await todo.hadCustomers(db(), DEC)).toBe(false);
    book('booked', '2026-11-07 10:00:00', 'h3');
    expect(await todo.hadCustomers(db(), DEC)).toBe(true);
    expect(await todo.hadCustomers(db(), JAN)).toBe(false);
    // The month is the site's: on the evening of Dec 31 in California, "last month" is still November.
    expect(await todo.hadCustomers(db(), new Date('2027-01-01T05:00:00Z'))).toBe(true);
    // publiSH keeps the item whatever add-ons the client has: the site decides it.
    const summary = { month: '2026-12', reportOff: false, items: [{ id: 'askreview' as const, done: true }] };
    expect(items.forClient(summary, { hashtag: false, newsletters: false, ownMail: false }).items).toEqual([{ id: 'askreview', done: true }]);
    expect(items.isHandTick('askreview')).toBe(true);
  });

  it('uses the site’s own calendar: the evening of Dec 31 in California is still December', async () => {
    setGoogle();
    const eve = new Date('2027-01-01T05:00:00Z');
    vi.useFakeTimers({ now: eve, toFake: ['Date'] });
    expect(todo.todoMonth(eve)).toBe('2026-12');
    await put({ tick: 'greplies', done: true });
    expect(rows('SELECT month FROM marketing_ticks')).toEqual([{ month: '2026-12' }]);
  });

  it('takes a tick only from a signed-in admin, from this site, for an item that shows here', async () => {
    vi.useFakeTimers({ now: DEC, toFake: ['Date'] });
    // No Google link: the Google items aren't on the list, so they can't be ticked.
    expect((await put({ tick: 'gpost1', done: true })).status).toBe(400);
    expect((await put({ tick: 'hashtag', done: true })).status).toBe(400);
    await boardSays({ hashtag: true });
    expect((await put({ tick: 'hashtag', done: true })).status).toBe(200);
    expect((await put({ tick: 'nope', done: true })).status).toBe(400);
    expect((await put({ tick: 'hashtag', done: 'yes' })).status).toBe(400);
    expect((await put({ tick: 'hashtag', done: true }, 'https://evil.example')).status).toBe(403);
    session = { user: { role: 'customer' } };
    expect((await put({ tick: 'hashtag', done: false })).status).toBe(401);
    expect((await put({ reportOff: true })).status).toBe(401);
    session = null;
    expect((await put({ tick: 'hashtag', done: false })).status).toBe(401);
    expect(rows('SELECT item FROM marketing_ticks')).toEqual([{ item: 'hashtag' }]);
    expect(rows('SELECT * FROM marketing_prefs')).toEqual([]);
  });

  it('lets the client switch the report email off and on', async () => {
    expect((await todo.buildTodo(db(), DEC, NONE)).reportOff).toBe(false);
    expect((await put({ reportOff: true })).status).toBe(200);
    expect((await todo.buildTodo(db(), DEC, NONE)).reportOff).toBe(true);
    await put({ reportOff: false });
    expect((await todo.buildTodo(db(), DEC, NONE)).reportOff).toBe(false);
  });

  it('renders hand items as checkboxes, the site’s own as marks, and the switch (or why it is off)', async () => {
    setGoogle();
    const t = await todo.buildTodo(db(), DEC, { addons: ['hashtag'], boardReportOff: false });
    const html = renderToStaticMarkup(<MarketingTodo todo={t} monthLabel="December 2026" />);
    expect(html).toContain('This month · 2 of 5 done');
    expect(html.match(/type="checkbox"/g)).toHaveLength(4 + 1 + 1 + 1); // four weeks, Google replies, haSHtag, the report switch
    expect(html).toContain('Reply to new reviews on your site');
    expect(html).toContain('ticks itself');
    expect(html).toContain('Email me this report and list on the 1st');
    expect(html).not.toContain('Send an email to your list');
    const off = renderToStaticMarkup(<MarketingTodo todo={{ ...t, flags: { addons: [], boardReportOff: true } }} monthLabel="December 2026" />);
    expect(off).toContain('switched off for your site');
    expect(off).not.toContain('Email me this report');
    expect(renderToStaticMarkup(<MarketingTodo todo={t} monthLabel="December 2026" beforeLive />)).toContain('starts once your site is live');
  });
});

describe('the signed answer carries the to-do as ids, ticks and counts', () => {
  beforeEach(async () => vi.stubEnv('REPORT_KEY', await sr.siteReportKey(MASTER, 'testcandles')));

  it('adds this month’s list (no words) beside the numbers, signed like them', async () => {
    setGoogle();
    vi.useFakeTimers({ now: DEC, toFake: ['Date'] });
    await put({ tick: 'gpost1', done: true });
    const h = await sr.signReportRequest(await sr.siteReportKey(MASTER, 'testcandles'), 'testcandles', '2026-11');
    const res = await reportRoute.GET(new Request(`${SITE_ORIGIN}/api/publish/report?month=2026-11`, { headers: h }));
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(await sr.checkReportResponse(await sr.siteReportKey(MASTER, 'testcandles'), h[sr.H.nonce], body, res.headers.get(sr.H.sig) ?? '')).toBe(true);
    const got = JSON.parse(body);
    expect(got.month).toBe('2026-11');
    expect(got.todo).toEqual({
      month: '2026-12',
      reportOff: false,
      items: [
        { id: 'reviews', done: true, count: 0 },
        { id: 'checks', done: true, count: 0 },
        { id: 'gposts', done: false, count: 1 },
        { id: 'greplies', done: false },
        // Every add-on's item: the site answers without its private flags, and publiSH keeps only what it has on.
        { id: 'hashtag', done: false },
        { id: 'email', done: false },
      ],
    });
    expect(items.forClient(got.todo, { hashtag: false, newsletters: true, ownMail: false }).items.map((i: { id: string }) => i.id)).toEqual(['reviews', 'checks', 'gposts', 'greplies', 'email']);
    expect(items.forClient(got.todo, { hashtag: true, newsletters: false, ownMail: true }).items.map((i: { id: string }) => i.id)).toEqual(['reviews', 'checks', 'gposts', 'greplies', 'hashtag']);
    // A replay is still refused, and an unsigned request gets nothing.
    expect((await reportRoute.GET(new Request(`${SITE_ORIGIN}/api/publish/report?month=2026-11`, { headers: h }))).status).toBe(409);
    expect((await reportRoute.GET(new Request(`${SITE_ORIGIN}/api/publish/report?month=2026-11`))).status).toBe(401);
  });

  it('publiSH keeps only known ids, booleans and small counts; a bad list is dropped, the numbers stay', () => {
    const base = { month: '2026-11', visits: { total: 1, pages: [], sites: [], campaigns: [] }, newContacts: 0, signups: 0, orders: { count: 0, revenue: 0 }, bookings: { count: 0, seats: 0 }, reviews: { count: 0, average: null, asked: 0 } };
    const good = { month: '2026-12', reportOff: false, items: [{ id: 'reviews', done: true, count: 2, label: '<b>x</b>' }, { id: 'gposts', done: false, count: 1 }] };
    expect(mr.readReport({ ...base, todo: good }, '2026-11')).toEqual({ ...base, todo: { month: '2026-12', reportOff: false, items: [{ id: 'reviews', done: true, count: 2 }, { id: 'gposts', done: false, count: 1 }] } });
    for (const bad of [
      { ...good, items: [{ id: 'evil', done: true }] },
      { ...good, items: [{ id: 'reviews', done: true }, { id: 'reviews', done: false }] },
      { ...good, items: [{ id: 'reviews', done: 'yes' }] },
      { ...good, items: [{ id: 'reviews', done: true, count: -1 }] },
      { ...good, items: [{ id: 'reviews', done: true, count: 1.5 }] },
      { ...good, reportOff: 'no' },
      { ...good, month: 'soon' },
      'a string',
    ])
      expect(mr.readReport({ ...base, todo: bad }, '2026-11')).toEqual(base);
  });
});

describe('the add-ons are private: only the site itself reads them, over its signed request', () => {
  const FLAGS = `${PUBLISH}/api/publish/marketing-flags?site=testcandles`;
  const keyOf = (site: string) => sr.siteReportKey(MASTER, site);
  const ask = async (headers: Record<string, string>, url = FLAGS) => {
    setSiteKey('showcase');
    return flagsRoute.GET(new Request(url, { headers }));
  };

  it('the public status check never says which add-ons a site has, or how its report is set', async () => {
    setSiteKey('showcase');
    sqlite.exec(`INSERT INTO hosted_sites (site_key, client, status) VALUES ('testcandles', 'Test Candle Co', 'customer')`);
    await mk.saveClient(db(), 'testcandles', { hashtag: true, ownMail: true, enabled: false });
    const res = await statusRoute.GET(new Request(`${PUBLISH}/api/publish/trial-status?site=testcandles`));
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ state: 'open', stage: 'live' });
    expect(text).not.toMatch(/addon|hashtag|mail|report/i);
  });

  it('publiSH’s Worker lets the signed flags request through (everything else under /api is redirected)', async () => {
    const { showcaseAllows } = await import('@/lib/showcase');
    expect(showcaseAllows('/api/publish/marketing-flags')).toBe(true);
    expect(showcaseAllows('/api/publish/marketing-flags/x')).toBe(false);
  });

  it('publiSH answers only a request signed with that site’s own key, once, and signs the answer', async () => {
    await boardSays({ hashtag: true, ownMail: true, enabled: false });
    const k = await keyOf('testcandles');
    const h = await sf.signFlagsRequest(k, 'testcandles');
    const res = await ask(h);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = await res.text();
    expect(JSON.parse(body)).toEqual({ addons: ['hashtag', 'mail'], report: 'off' });
    expect(res.headers.get(sr.H.sig)).toBe(await sf.signFlagsResponse(k, h[sr.H.nonce], body));
    // Replayed: refused.
    expect((await ask(h)).status).toBe(409);
    // Unsigned, another site's key, a site not on the board, a stale time, an odd query: refused, nothing said.
    expect((await ask({})).status).toBe(401);
    expect((await ask(await sf.signFlagsRequest(await keyOf('testdiner'), 'testcandles'))).status).toBe(401);
    expect((await ask(await sf.signFlagsRequest(await keyOf('madeup-gone'), 'madeup-gone'), `${PUBLISH}/api/publish/marketing-flags?site=madeup-gone`)).status).toBe(401);
    expect((await ask(await sf.signFlagsRequest(k, 'testcandles', Math.floor(Date.now() / 1000) - 120))).status).toBe(401);
    expect((await ask(await sf.signFlagsRequest(k, 'testcandles'), `${FLAGS}&x=1`)).status).toBe(400);
    // The report's own signed request (same key, other words) doesn't open it.
    expect((await ask(await sr.signReportRequest(k, 'testcandles', '2026-11'))).status).toBe(401);
    // Its own words, both ways, so a flags signature never passes as a report one (or back).
    expect(sf.flagsRequestMessage('GET', '/p', 'testcandles', '1', 'n').split('\n')[0]).toBe('publiSH flags request');
    expect(await sf.signFlagsResponse(k, 'n', '{}')).not.toBe(await sr.signReportResponse(k, 'n', '{}'));
    // Each site gets its own settings, never another's.
    await mk.saveClient(db(), 'testdiner', { ownMail: true });
    const other = await ask(await sf.signFlagsRequest(await keyOf('testdiner'), 'testdiner'), `${PUBLISH}/api/publish/marketing-flags?site=testdiner`);
    expect(await other.json()).toEqual({ addons: ['mail'] });
    // Not on a client site, and not before publiSH has its report secret.
    setSiteKey('testcandles');
    expect((await flagsRoute.GET(new Request(FLAGS, { headers: await sf.signFlagsRequest(k, 'testcandles') }))).status).toBe(404);
    vi.stubEnv('PUBLISH_REPORT_SECRET', '');
    expect((await ask(await sf.signFlagsRequest(k, 'testcandles'))).status).toBe(404);
  });

  it('the site takes only an answer signed for its own request, keeps the last one when publiSH can’t answer, and never asks without a key', async () => {
    await boardSays({ hashtag: true });
    const k = await keyOf('testcandles');
    const opts = { key: k, siteKey: 'testcandles' };
    // The Worker's clock for the one-minute memo (requests are signed with the real one).
    const T = Date.now();
    let calls = 0;
    const counted = (async (i: string, init?: RequestInit) => (calls++, asPublish(i, init))) as unknown as typeof fetch;
    expect(await sf.fetchOwnFlags(opts, T, counted)).toEqual({ addons: ['hashtag'], boardReportOff: false });
    // Reused for a minute.
    expect(await sf.fetchOwnFlags(opts, T + 30_000, counted)).toEqual({ addons: ['hashtag'], boardReportOff: false });
    expect(calls).toBe(1);
    // A changed or unsigned answer is not taken: the last good one stays.
    const forged = (async (i: string, init?: RequestInit) => {
      const r = await asPublish(i, init);
      return new Response((await r.text()).replace('"hashtag"', '"mail"'), { headers: r.headers });
    }) as unknown as typeof fetch;
    expect(await sf.fetchOwnFlags(opts, T + 120_000, forged)).toEqual({ addons: ['hashtag'], boardReportOff: false });
    const unsigned = (async () => Response.json({ addons: ['mail'] })) as unknown as typeof fetch;
    sf.resetFlagsMemo();
    expect(await sf.fetchOwnFlags(opts, T, unsigned)).toEqual(items.NO_FLAGS);
    // Offline after a good answer: the last one known.
    expect(await sf.fetchOwnFlags(opts, T, counted)).toEqual(items.NO_FLAGS); // still the memo from the unsigned try
    sf.resetFlagsMemo();
    expect(await sf.fetchOwnFlags(opts, T, counted)).toEqual({ addons: ['hashtag'], boardReportOff: false });
    const offline = (async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    expect(await sf.fetchOwnFlags(opts, T + 120_000, offline)).toEqual({ addons: ['hashtag'], boardReportOff: false });
    // No key: never asks.
    calls = 0;
    sf.resetFlagsMemo();
    expect(await sf.fetchOwnFlags({ key: null, siteKey: 'testcandles' }, 0, counted)).toEqual(items.NO_FLAGS);
    expect(calls).toBe(0);
    // Only known add-on names, once each.
    expect(sf.readFlags({ addons: ['hashtag', 'evil', 'hashtag'], report: 'off' })).toEqual({ addons: ['hashtag'], boardReportOff: true });
    expect(sf.readFlags({ addons: 'hashtag' })).toEqual(items.NO_FLAGS);
  });

  it('the client’s Admin → Report shows an add-on’s item once the board has it on', async () => {
    const page = async () => renderToStaticMarkup((await ReportPage({ searchParams: Promise.resolve({}) })) as React.ReactElement);
    expect(await page()).not.toContain('Plan your social posts in haSHtag');
    await boardSays({ hashtag: true });
    expect(await page()).toContain('Plan your social posts in haSHtag');
    expect(await page()).not.toContain('Send an email to your list');
  });

  it('the board counts only the add-ons it has on for that client (the site lists them all)', async () => {
    vi.useFakeTimers({ now: DEC, toFake: ['Date'] });
    setGoogle();
    await boardSays({ newsletters: true });
    // The owner's saved rate, $40: Site's $45 pays for 68 minutes (not the 77 of the $35 basis).
    await mk.saveHourlyRate(db(), 4000);
    await mk.addMinutes(db(), { key: 'testcandles', day: '2026-12-10', part: 'site', minutes: 60, note: '' });
    setSiteKey('showcase');
    vi.stubEnv('PUBLISH_OWNER_SESSION_SECRET', SESSION);
    cookieHeader = (await owner.ownerSessionCookie({ email: 'owner@example.com', name: 'Owner' }, SESSION)).split(';')[0];
    // publiSH asks the site for its report; the site answers from this same database.
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      setSiteKey('testcandles');
      try {
        return await reportRoute.GET(new Request(input, init));
      } finally {
        setSiteKey('showcase');
      }
    });
    const html = renderToStaticMarkup((await MarketingPage({ searchParams: Promise.resolve({}) })) as React.ReactElement);
    // Reviews, Checks, Google posts, Google replies and the email item: five, not six.
    expect(html).toContain('of 5 done this month');
    expect(html).toContain('its $45 pays for 1 h 8 min');
    const got = { ok: true as const, report: { todo: { month: '2026-12', reportOff: false, items: [{ id: 'hashtag' as const, done: true }, { id: 'email' as const, done: false }] } } } as unknown as Parameters<typeof rc.asClientSees>[0];
    expect(rc.asClientSees(got, { hashtag: true, newsletters: false, ownMail: true })).toMatchObject({ report: { todo: { items: [{ id: 'hashtag' }] } } });
    expect(rc.asClientSees({ ok: false, why: 'busy' }, { hashtag: true, newsletters: true, ownMail: true })).toEqual({ ok: false, why: 'busy' });
  });

  it('the board’s report switch still shows on the client’s Admin → Report', async () => {
    await boardSays({ enabled: false });
    const t = await todo.buildTodo(db(), DEC, await todo.ownFlags());
    expect(t.flags.boardReportOff).toBe(true);
    expect(renderToStaticMarkup(<MarketingTodo todo={t} monthLabel="December 2026" />)).toContain('switched off for your site');
  });
});

describe('the report on the 1st goes to every Live client with the report on', () => {
  const mail = () => {
    const sent: { to: string; subject: string; text: string; html: string }[] = [];
    return { sent, env: { EMAIL: { send: async (m: (typeof sent)[number]) => void sent.push(m) }, PUBLISH_REPORT_SECRET: MASTER } };
  };
  const DAY1 = new Date('2026-12-01T17:00:00Z');
  /** Records which sites were asked; each answers with an error, so nothing is emailed. */
  const asking = () => {
    const asked: string[] = [];
    const f = (async (url: string) => {
      asked.push(new URL(url).host);
      return new Response('no', { status: 500 });
    }) as unknown as typeof fetch;
    return { asked, f };
  };
  beforeEach(() => {
    setSiteKey('showcase');
    sqlite.exec(`
      INSERT INTO hosted_sites (site_key, client, editor_email, status) VALUES ('testcandles', 'Test Candle Co', 'candles@client.example', 'customer');
      INSERT INTO hosted_sites (site_key, client, editor_email, status, trial_ends_at) VALUES ('testdiner', 'Test Beer Garden', 'diner@client.example', 'trial', '2027-02-01T00:00:00Z');
      INSERT INTO hosted_sites (site_key, client, editor_email, status) VALUES ('testclub', 'Test Club', 'club@client.example', 'preview');
      INSERT INTO hosted_sites (site_key, client, editor_email, status, billing) VALUES ('madeup-paused', 'Paused Co', 'paused@client.example', 'paused', 'past_due');
      INSERT INTO hosted_sites (site_key, client, editor_email, status) VALUES ('madeup-live', 'Provisioned Co', 'prov@client.example', 'customer');
    `);
  });

  it('asks only Live, open sites, with no Marketing row counting as on (built-in and provisioned alike)', async () => {
    const { env } = mail();
    const { asked, f } = asking();
    expect(await sendMonthlyReports(db(), env, DAY1, f)).toEqual({ sent: 0, failed: 2 });
    expect(asked.sort()).toEqual([new URL(stagingUrl('madeup-live')).host, 'testcandles.lefthanddev.com']);
    // 4U3D is Live too (seeded as a customer by its migration), but has no email to send to, so it isn't asked.
    const live = (await mk.marketingSites(db(), DAY1)).filter((s) => s.live).map((s) => s.key);
    expect(live.sort()).toEqual(['4u3d', 'madeup-live', 'testcandles']);
  });

  it('skips a client the owner switched off; saving an add-on or an email for a site with no row keeps it on', async () => {
    await mk.saveClient(db(), 'testcandles', { hashtag: true });
    await mk.saveClient(db(), 'madeup-live', { reportEmail: 'other@client.example' });
    expect((await mk.listMarketing(db())).get('testcandles')?.enabled).toBe(true);
    let { asked, f } = asking();
    await sendMonthlyReports(db(), mail().env, DAY1, f);
    expect(asked).toHaveLength(2);
    await mk.saveClient(db(), 'testcandles', { enabled: false });
    sqlite.exec('DELETE FROM marketing_reports');
    ({ asked, f } = asking());
    await sendMonthlyReports(db(), mail().env, DAY1, f);
    expect(asked).toEqual([new URL(stagingUrl('madeup-live')).host]);
  });

  it('sends the numbers and a short “This month” list, or records that the client switched it off', async () => {
    vi.stubEnv('REPORT_KEY', await sr.siteReportKey(MASTER, 'testcandles'));
    sqlite.exec(`DELETE FROM hosted_sites WHERE site_key <> 'testcandles'`);
    setSiteKey('testcandles');
    sqlite.exec(`INSERT INTO site_profile (id, data) VALUES (1, '{"googleReview":"https://g.page/r/abc123/review"}')`);
    setSiteKey('showcase');
    const siteFetch = (async (input: string, init?: RequestInit) => {
      setSiteKey('testcandles');
      try {
        return await reportRoute.GET(new Request(input, init));
      } finally {
        setSiteKey('showcase');
      }
    }) as unknown as typeof fetch;
    const { sent, env } = mail();
    expect(await sendMonthlyReports(db(), env, DAY1, siteFetch)).toEqual({ sent: 1, failed: 0 });
    expect(sent[0].to).toBe('candles@client.example');
    expect(sent[0].text).toContain('This month\n- Reply to new reviews on your site\n- Nothing to fix in Checks\n- Post on your Google profile\n- Reply to your Google reviews\n');
    // The site lists every add-on's item; this client has none on the board, so neither is in the email.
    expect(sent[0].text).not.toContain('haSHtag');
    expect(sent[0].text).not.toContain('Send an email to your list');
    expect(sent[0].text).toContain('Open your to-do list: https://testcandles.lefthanddev.com/admin/report');
    expect(sent[0].html).toContain('Open your to-do list');

    // January: the client has switched it off on their Admin → Report.
    sqlite.exec('INSERT INTO marketing_prefs (id, report_off) VALUES (1, 1)');
    const jan = new Date('2027-01-01T17:00:00Z');
    expect(await sendMonthlyReports(db(), env, jan, siteFetch)).toEqual({ sent: 0, failed: 0 });
    expect(sent).toHaveLength(1);
    expect((await mk.reportRecord(db(), 'testcandles', '2026-12')).error).toBe(mk.CLIENT_OFF);
  });

  it('the email has no operator note, escapes names, and leaves the list out when the site sent none', () => {
    const report = { month: '2026-11', visits: { total: 1, pages: [], sites: [], campaigns: [] }, newContacts: 0, signups: 0, orders: { count: 0, revenue: 0 }, bookings: { count: 0, seats: 0 }, reviews: { count: 0, average: null, asked: 0 } };
    const e = monthlyReportEmail({ siteName: 'A & <B>', report, todo: null, todoUrl: 'https://x.example/admin/report' });
    expect(e.html).toContain('A &amp; &lt;B&gt;');
    expect(e.text).not.toContain('This month');
    expect(e.text).toContain('Open your to-do list: https://x.example/admin/report');
  });
});

describe('the board: minutes log, hourly rate and setup fee', () => {
  const post = (body: Record<string, string>) =>
    ownerRoute.POST(new Request(`${PUBLISH}/api/publish/owner/marketing`, { method: 'POST', headers: { origin: PUBLISH, 'content-type': 'application/x-www-form-urlencoded', cookie: cookie }, body: new URLSearchParams(body) }));
  let cookie = '';
  beforeEach(async () => {
    setSiteKey('showcase');
    vi.stubEnv('PUBLISH_OWNER_SESSION_SECRET', SESSION);
    cookie = (await owner.ownerSessionCookie({ email: 'owner@example.com', name: 'Owner' }, SESSION)).split(';')[0];
  });

  it('has the owner’s flat prices, and works out the minutes each pays for at the rate', () => {
    // Owner, 2026-12-10: Site $45 (Shop $65), Google $15, haSHtag $35, own mail server $35; monthly haSHtag $5, mail $10.
    // Email newsletters and SEO tracking setup, $15 each, in the minutes log since migration 0121.
    expect(Object.fromEntries(mk.SETUP_PARTS.map((p) => [p.id, p.cents]))).toEqual({ site: 4500, shop: 6500, google: 1500, hashtag: 3500, mail: 3500, newsletters: 1500, seo: 1500, help: null });
    // Email newsletters (owner, 2026-12-12): $3 a month.
    // SEO tracking (owner, 2026-12-12): $5 a month.
    expect(mk.ADDON_MONTHLY).toEqual({ hashtag: 500, newsletters: 300, mail: 1000, seo: 500 });
    expect(mk.DEFAULT_RATE_CENTS).toBe(3500);
    // price ÷ rate × 60, to the nearest minute.
    expect(mk.paidMinutes(4500, 3500)).toBe(77); // 77.14
    expect(mk.paidMinutes(6500, 3500)).toBe(111); // 111.43
    expect(mk.paidMinutes(1500, 3500)).toBe(26); // 25.71
    expect(mk.paidMinutes(3500, 3500)).toBe(60);
    expect(mk.paidMinutes(4500, 4000)).toBe(68); // 67.5 rounds up
    const r = (part: (typeof mk.PART_IDS)[number], minutes: number) => ({ part, minutes });
    const t = mk.partTimes([r('help', 30), r('site', 50), r('google', 30), r('site', 40), r('help', 600)], 3500);
    // In the table's order, only parts with rows; minutes summed per part; help has no price and is never "over".
    expect(t).toEqual([
      { id: 'site', label: 'Site setup', logged: 90, cents: 4500, paid: 77, under: true },
      { id: 'google', label: 'Google profile help', logged: 30, cents: 1500, paid: 26, under: true },
      { id: 'help', label: 'General help', logged: 630, cents: null, paid: null, under: false },
    ]);
    // Exactly what the price pays for is not over; a higher rate pays for fewer minutes.
    expect(mk.partTimes([r('site', 77)], 3500)[0].under).toBe(false);
    expect(mk.partTimes([r('site', 77)], 4000)[0]).toMatchObject({ paid: 68, under: true });
    expect(mk.partTimes([], 3500)).toEqual([]);
  });

  it('reads the rate and the minutes as typed, and refuses the rest', () => {
    // The board's one money reader (lib/owner-input.ts readDollars), plus empty = back to the $35 basis.
    expect(mk.cleanRate('$37')).toBe(3700);
    expect(mk.cleanRate(' 42.5 ')).toBe(4250);
    expect(mk.cleanRate('40 dollars')).toBe(4000);
    expect(mk.cleanRate('42.05')).toBe(4205);
    expect(mk.cleanRate('')).toBeNull();
    for (const bad of ['forty', '-5', '0', '42.555', '10000.01', '1e3', '€40']) expect(mk.cleanRate(bad)).toBeUndefined();
    expect(mk.cleanMinutes('45')).toBe(45);
    for (const bad of ['0', '601', '4.5', 'an hour', '']) expect(mk.cleanMinutes(bad)).toBeNull();
  });

  it('saves the rate, adds and removes minutes rows for a site on the board only', async () => {
    // No rate saved: the $35 basis.
    expect(await mk.hourlyRate(db())).toBe(3500);
    expect((await post({ action: 'rate', amount: '$37' })).headers.get('location')).toContain('did=rate');
    expect(await mk.hourlyRate(db())).toBe(3700);
    // Refused: nothing saved, and what was typed comes back to its box.
    expect((await post({ action: 'rate', amount: 'lots' })).headers.get('location')).toContain('error=rate&rate=lots');
    expect(await mk.hourlyRate(db())).toBe(3700);
    expect((await post({ site: 'testcandles', action: 'minutes', day: '2026-12-10', part: 'site', minutes: '45', note: 'First call' })).headers.get('location')).toContain('did=minutes');
    await post({ site: 'testcandles', action: 'minutes', day: '2026-12-11', part: 'help', minutes: '20' });
    for (const bad of [{ day: '12/10/2026' }, { part: 'coffee' }, { part: 'setup' }, { minutes: '0' }, { minutes: '601' }])
      expect((await post({ site: 'testcandles', action: 'minutes', day: '2026-12-10', part: 'site', minutes: '30', ...bad })).headers.get('location')).toContain('error=minutes');
    const logged = await mk.listMinutes(db());
    expect(logged.map((m) => [m.part, m.minutes, m.note])).toEqual([['help', 20, ''], ['site', 45, 'First call']]);
    // At the saved $37: Site's $45 pays for 73 minutes (72.97).
    expect(mk.partTimes(logged, await mk.hourlyRate(db()))[0]).toMatchObject({ id: 'site', logged: 45, paid: 73, under: false });
    // The database refuses a part it doesn't know, whatever the route does.
    expect(() => sqlite.exec(`INSERT INTO marketing_minutes (site_key, day, part, minutes) VALUES ('testcandles', '2026-12-10', 'coffee', 5)`)).toThrow();
    // A row is removed only through its own site.
    const setupId = logged.find((m) => m.part === 'site')!.id;
    await post({ site: 'testdiner', action: 'unminutes', id: String(setupId) });
    expect(await mk.listMinutes(db())).toHaveLength(2);
    await post({ site: 'testcandles', action: 'unminutes', id: String(setupId) });
    expect((await mk.listMinutes(db())).map((m) => m.part)).toEqual(['help']);
    // Clearing the rate: back to the $35 basis.
    await post({ action: 'rate', amount: '' });
    expect(await mk.hourlyRate(db())).toBe(3500);
    // Saving minutes never touched the report switch.
    expect((await mk.clientOf(db(), 'testcandles')).enabled).toBe(true);
  });
});

describe('nothing from Phase 0 is dropped', () => {
  it('keeps the old tables, and the migration turns every existing switch on', () => {
    const tables = rows(`SELECT name FROM sqlite_master WHERE type = 'table'`).map((r) => (r as { name: string }).name);
    for (const t of ['marketing_clients', 'marketing_tasks', 'marketing_reports', 'marketing_ticks', 'marketing_prefs', 'marketing_minutes', 'marketing_settings']) expect(tables).toContain(t);
    const sql = readFileSync('migrations/0085_client_marketing_todo.sql', 'utf8');
    expect(sql).not.toMatch(/DROP\s/i);
    expect(sql).toContain('UPDATE marketing_clients SET enabled = 1;');
  });
});

describe('finding the list', () => {
  it('Report is in the client admin menu, and the menu drawer is never clipped by the header', () => {
    const layout = readFileSync('app/(admin)/admin/layout.tsx', 'utf8');
    const tools = /label: 'More', children: \[([\s\S]*?)\n    \] },/.exec(layout)?.[1];
    expect(tools).toContain("{ href: '/admin/report', label: 'Monthly report' }");
    // A backdrop-filter on the header itself makes it the containing block of the fixed drawer (clipped to 60px).
    const css = readFileSync('app/(admin)/admin/admin-layout.module.css', 'utf8');
    const header = /\n\.header \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(header).toContain('position: sticky');
    expect(header).not.toMatch(/backdrop-filter|transform|filter:/);
  });
});
