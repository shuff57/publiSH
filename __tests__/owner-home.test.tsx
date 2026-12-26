// @vitest-environment happy-dom
// Admin → Home: one place an owner always comes back to, with the next thing to do, new messages, the next class and
// who is coming, orders to pack and products (lib/admin-home.ts, components/admin-ui/OwnerHomePage.tsx), and the menu
// that names those places (components/AdminTabs.tsx).
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
let session: unknown;
let where = '/admin';
class Redirected extends Error { constructor(public to: string) { super(to); } }
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));
vi.mock('next/navigation', async (orig) => ({
  ...(await orig<typeof import('next/navigation')>()),
  redirect: (to: string) => { throw new Redirected(to); },
  usePathname: () => where,
  useSearchParams: () => new URLSearchParams(),
}));

const { default: AdminPage } = await import('@/app/(admin)/admin/page');
const { default: AdminTabs, AdminNav } = await import('@/components/AdminTabs');
const { nextClasses } = await import('@/lib/admin-home');
const { contactKey } = await import('@/lib/contacts');
const { setSiteKey } = await import('@/lib/site');

const exec = (sql: string) => sqlite.exec(sql);
const db = () => d1(sqlite);
const inDays = (n: number) => new Date(Date.now() + n * 86400_000).toISOString().slice(0, 19).replace('T', ' ');
const render = (el: React.ReactElement) => { document.body.innerHTML = renderToStaticMarkup(el); };
const home = async () => render(await AdminPage({}));
const links = () => [...document.querySelectorAll<HTMLAnchorElement>('a')];
const row = (name: RegExp) => {
  const found = links().filter((a) => name.test(a.textContent!.trim()));
  expect(found, String(name)).toHaveLength(1);
  return found[0];
};
const words = (el: Element = document.body) => el.textContent!.replace(/\s+/g, ' ').trim();
const headings = () => [...document.querySelectorAll('h1, h2')].map((h) => h.textContent);

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  session = { user: { role: 'admin' } };
  where = '/admin';
  setSiteKey('4u3d');
  vi.stubEnv('PREVIEW', '');
});
afterEach(() => { vi.unstubAllEnvs(); setSiteKey(undefined); });

describe('Admin → Home', () => {
  it('is for the signed-in owner only', async () => {
    for (const who of [null, { user: { role: 'customer' } }]) {
      session = who;
      await expect(AdminPage({})).rejects.toMatchObject({ to: '/login?callbackUrl=/admin' });
    }
  });

  it('a quiet live shop: edit the site first, then plain words for nothing new', async () => {
    await home();
    // The bar over the page has the name; the page says how the site is doing.
    expect(document.querySelector('h1')!.textContent).toBe('Your site is not open yet');
    expect(words()).toContain('Visitors see a short note for now.');
    expect(row(/^Edit my site$/).getAttribute('href')).toBe('/admin/pages/home');
    expect(words(row(/^Messages/))).toContain('Nobody is waiting for an answer');
    expect(words(row(/^Orders/))).toContain('Nothing to pack');
    expect(row(/^Phone, address and hours/).getAttribute('href')).toBe('/admin/pages?view=facts');
  });

  it('says how long somebody has waited, from their first words without an answer', async () => {
    exec(`INSERT INTO contact_messages (name, email, message, created_at) VALUES
      ('Max', 'max@example.com', 'First', datetime('now', '-50 hours')), ('Max', 'max@example.com', 'Second', datetime('now', '-1 hours')),
      ('Ann', 'ann@example.com', 'Yes?', datetime('now', '-25 hours')), ('Lee', 'lee@example.com', 'Just now', datetime('now', '-3 hours'))`);
    await home();
    expect(words(row(/^Max:/))).toBe('Max: Second Waiting 2 days');
    expect(words(row(/^Ann:/))).toBe('Ann: Yes? Waiting 1 day');
    expect(words(row(/^Lee:/))).toBe('Lee: Just now New');
  });

  it('puts somebody waiting for an answer first, opened or not: one line per person, longest wait first, and Answer goes to that one', async () => {
    exec(`INSERT INTO contact_messages (name, email, message, created_at, read_at) VALUES
      ('Robin', 'robin@example.com', 'Do you make wedding candles?', '2026-12-01 10:00:00', NULL),
      ('Robin', 'Robin@Example.com', 'And in blue?', '2026-12-02 10:00:00', NULL),
      ('Kai', 'kai@example.com', 'Old news', '2026-12-03 10:00:00', '2026-12-03 11:00:00')`);
    exec(`INSERT INTO contact_messages (name, email, message, created_at) VALUES ('Bo', 'bo@example.com', 'Thanks', '2026-12-04 10:00:00')`);
    exec(`INSERT INTO contact_people (email, status, updated_at) VALUES ('bo@example.com', 'talking', '2026-12-04 11:00:00')`);
    await home();
    expect(headings().slice(1)).toEqual(['Messages 2 to answer']);
    expect(row(/^Answer/).getAttribute('href')).toBe('/admin/contacts/' + contactKey('robin@example.com'));
    expect(words()).toContain('Kai: Old news');
    expect(words()).toContain('Robin: And in blue?');
    expect(words().indexOf('Robin:')).toBeLessThan(words().indexOf('Kai:'));
    // How long each has waited, counted from their first unanswered words: the days that have passed whole.
    expect(words(row(/^Robin:/))).toMatch(/Waiting [1-9][0-9]* days?/);
    // Each line leads to its message.
    expect(row(/^Kai: Old news/).getAttribute('href')).toBe('/admin/contacts/' + contactKey('kai@example.com'));
    expect(words()).not.toContain('Do you make wedding candles?');
    expect(words()).not.toContain('Bo:');
    // One filled button on the screen, and Messages is not said twice.
    expect([...document.querySelectorAll('[class*="main"]')].map((el) => words(el))).toEqual(['Answer Robin']);
    // Changing the site is a row under it.
    expect(row(/^Edit my site/).getAttribute('href')).toBe('/admin/pages/home');
    expect(links().filter((a) => /^Messages/.test(words(a)))).toEqual([]);
  });

  it('counts who is coming to each date by itself, and a course’s people on every one of its dates', async () => {
    exec(`INSERT INTO classes (id, slug, name, kind, seats) VALUES (1, 'pour', 'Candle pouring', 'class', 8), (2, 'clay', 'Clay course', 'course', 6), (3, 'old', 'Old class', 'class', 5);
      UPDATE classes SET archived_at = '2026-01-01 00:00:00' WHERE id = 3;
      INSERT INTO class_dates (id, class_id, starts_at, ends_at, cancelled_at) VALUES
        (1, 1, '${inDays(2)}', '${inDays(2)}', NULL), (2, 1, '${inDays(9)}', '${inDays(9)}', NULL), (3, 2, '${inDays(3)}', '${inDays(3)}', NULL),
        (4, 1, '${inDays(1)}', '${inDays(1)}', '2026-12-01 00:00:00'), (5, 3, '${inDays(1)}', '${inDays(1)}', NULL), (6, 1, '${inDays(-3)}', '${inDays(-3)}', NULL);
      INSERT INTO bookings (class_id, date_id, name, email, seats, status, pay, token_hash) VALUES
        (1, 1, 'A', 'a@example.com', 2, 'booked', 'there', 't1'), (1, 1, 'B', 'b@example.com', 1, 'cancelled', 'there', 't2'),
        (1, 2, 'C', 'c@example.com', 4, 'booked', 'there', 't3'), (2, NULL, 'D', 'd@example.com', 3, 'booked', 'there', 't4');`);
    expect((await nextClasses(db(), 5)).map((c) => [c.name, c.coming, c.seats])).toEqual([
      ['Candle pouring', 2, 8], ['Clay course', 3, 6], ['Candle pouring', 4, 8],
    ]);
  });

  it('a new site before its first version starts with the business’s details', async () => {
    vi.stubEnv('PREVIEW', 'open');
    await home();
    expect(headings()).toContain('Tell us about your business');
    expect(row(/^Start$/).getAttribute('href')).toBe('/admin/get-started');
    expect(words()).toContain('Only you can see your site for now. Publish it, and we open it to visitors.');
  });

  it('when the steps are done, the next thing is asking for the site to be opened; once asked, editing is', async () => {
    vi.stubEnv('PREVIEW', 'open');
    exec(`INSERT INTO site_pages (key, published) VALUES ('home', '{"v":1,"sections":[]}')`);
    exec(`INSERT INTO site_profile (id, data) VALUES (1, '{"tour":{"startedAt":"2026-12-22T10:00:00.000Z","marks":{"look":"done","photos":"skipped","words":"done","add":"skipped"}}}')`);
    await home();
    expect(row(/^Ask to open my site$/).getAttribute('href')).toBe('/admin/open');
    exec(`INSERT INTO email_log (kind, to_email, success) VALUES ('open_site', 'x@example.test', 1)`);
    await home();
    expect(words()).toContain('You asked us to open your site. We usually open it within one business day. Until then, visitors can’t find it.');
    expect(row(/^Edit my site$/).getAttribute('href')).toBe('/admin/pages/home');
  });

  it('once Home has its first version, the guided steps are the next thing', async () => {
    vi.stubEnv('PREVIEW', 'open');
    exec(`INSERT INTO site_pages (key, published) VALUES ('home', '{"v":1,"sections":[]}')`);
    await home();
    expect(headings().slice(0, 2)).toEqual(['Your new site', 'Make it yours']);
    expect(words()).toContain('Only you can see your site for now. After the last step, we open it to visitors.');
    expect(row(/^Start$/).getAttribute('href')).toBe('/admin/get-started');
    // The menu has the way past the steps, so the card doesn't say it again.
    expect(words()).not.toContain('Edit my site');
  });
});

describe('the owner’s menu', () => {
  const places = [
    { href: '/admin', label: 'Home' }, { href: '/admin/pages/home', label: 'Edit my site', short: 'Edit site', unpublished: 1 },
    { href: '/admin/contacts', label: 'Messages', badge: 2, badgeLabel: '2 to answer' }, { href: '/admin/classes', label: 'Classes' },
    { href: '/admin/pieces', label: 'Products' }, { href: '/admin/orders', label: 'Orders' },
  ];

  it('names each place, marks the one that is open, and says what waits', () => {
    where = '/admin/contacts/abc';
    render(<AdminNav places={places} />);
    expect(links().map((a) => a.getAttribute('aria-current'))).toEqual([null, null, 'page', null, null, null]);
    expect(row(/^Messages/).querySelector('[aria-label="2 to answer"]')?.textContent).toBe('2');
    expect(words(row(/^Edit my site/))).toBe('Edit my site, 1 page has changes to publish');
  });

  it('Home is only marked on Home and its guide, never on every page below /admin', () => {
    for (const [at, marked] of [['/admin', 'Home'], ['/admin/get-started', 'Home'], ['/admin/pages', 'Edit site'], ['/admin/menus/3', 'Products']] as const) {
      where = at;
      render(<AdminTabs places={places.slice(0, 5)} />);
      expect(links().filter((a) => a.getAttribute('aria-current')).map((a) => a.textContent)).toEqual([expect.stringContaining(marked)]);
    }
  });

  it('a phone keeps five places; with six, orders stay and products move to the menu', () => {
    render(<AdminTabs places={places} />);
    expect(links()).toHaveLength(5);
    expect(links().map((a) => words(a))).toEqual(['Home', expect.stringMatching(/Edit site$/), expect.stringMatching(/Messages$/), 'Classes', 'Orders']);
  });
});
