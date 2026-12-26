// Page builder, phase 2: pages the owner makes (/<slug>) and the header and footer menus.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
let session: unknown = { user: { role: 'admin' } };
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));

const { RESERVED_SLUGS, slugFromTitle, slugProblem } = await import('@/lib/page-slugs');
const menus = await import('@/lib/site-menus');
const store = await import('@/lib/builder/store');
const { getPageInfo } = await import('@/lib/site-pages');
const create = await import('@/app/api/admin/pages/route');
const settings = await import('@/app/api/admin/pages/[key]/settings/route');
const page = await import('@/app/api/admin/pages/[key]/route');
const menuApi = await import('@/app/api/admin/site-menus/route');

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  session = { user: { role: 'admin' } };
  menus.resetMenusCache();
});

const json = (method: string, body?: unknown, url = 'http://localhost/api/admin/pages') =>
  new Request(url, { method, headers: { 'Content-Type': 'application/json', origin: 'http://localhost' }, body: body === undefined ? undefined : JSON.stringify(body) });
const ctx = (key: string) => ({ params: Promise.resolve({ key }) });
async function make(title: string, slug?: string) {
  const res = await create.POST(json('POST', { title, slug }));
  const body = (await res.json()) as { success: boolean; error?: string; data?: { key: string; path: string } };
  return { status: res.status, ...body };
}

describe('addresses', () => {
  it('every top-level route in app/ is reserved, so a page can never hide one', () => {
    const app = path.join(process.cwd(), 'app');
    const routes = readdirSync(app).filter((n) => statSync(path.join(app, n)).isDirectory() && !n.startsWith('(') && !n.startsWith('['));
    for (const r of routes) expect(RESERVED_SLUGS.has(r), r).toBe(true);
  });

  it('makes addresses from names and explains what is wrong with a bad one', () => {
    expect(slugFromTitle('Gift Guide & Care Notes!')).toBe('gift-guide-and-care-notes');
    expect(slugFromTitle('Café crème')).toBe('cafe-creme');
    expect(slugProblem('gift-guide')).toBeNull();
    expect(slugProblem('cart')).toMatch(/already used by the shop/);
    expect(slugProblem('Gift_Guide')).toMatch(/small letters/);
    expect(slugProblem('a')).toMatch(/at least 2/);
    expect(slugProblem('../admin')).toMatch(/small letters/);
  });
});

describe('making and managing a page', () => {
  it('a new page is a draft at its own address, and only admins from this site can make one', async () => {
    const r = await make('Gift guide');
    expect(r).toMatchObject({ success: true, data: { path: '/gift-guide' } });
    const info = await getPageInfo(d1(sqlite), r.data!.key);
    expect(info).toMatchObject({ name: 'Gift guide', path: '/gift-guide', custom: true, offline: true });
    expect(await store.getPublishedBySlug(d1(sqlite), 'gift-guide')).toBeNull();
    const st = await store.getPageState(d1(sqlite), r.data!.key);
    expect(st.draft!.sections[0].content.title).toBe('Gift guide');
    session = { user: { role: 'customer' } };
    expect((await create.POST(json('POST', { title: 'X page' }))).status).toBe(401);
  });

  it('refuses shop addresses, taken addresses and empty names', async () => {
    expect(await make('Cart', 'cart')).toMatchObject({ status: 400, error: expect.stringMatching(/already used by the shop/) });
    await make('Questions', 'faq');
    expect(await make('Other questions', 'faq')).toMatchObject({ status: 409 });
    expect(await make('  ')).toMatchObject({ status: 400, error: 'Give the page a name.' });
    expect(await getPageInfo(d1(sqlite), 'c-../../x')).toBeNull();
  });

  it('publishing puts it on the site; moving it keeps menus pointing at it; unpublish and delete take it out of the menus', async () => {
    const db = d1(sqlite);
    const { data } = await make('Care notes');
    const key = data!.key;
    const st = await store.getPageState(db, key);
    expect((await page.POST(json('POST', { doc: st.draft, revision: st.editRevision }), ctx(key))).status).toBe(200);
    expect((await store.getPublishedBySlug(db, 'care-notes'))?.title).toBe('Care notes');

    const m = { header: [{ label: 'Care', href: '/care-notes' }, { label: 'Maker', href: '/maker' }], footer: { heading: 'Studio', items: [{ label: 'Care', href: '/care-notes#wood' }] } };
    expect((await menuApi.PUT(json('PUT', { ...m, revision: (await menus.getEditableMenus(db)).revision }))).status).toBe(200);

    const moved = await settings.PATCH(json('PATCH', { title: 'Caring for pieces', slug: 'care', description: 'How to look after them.' }), ctx(key));
    expect(moved.status).toBe(200);
    expect(await store.getPublishedBySlug(db, 'care-notes')).toBeNull();
    expect(await store.getPublishedBySlug(db, 'care')).toMatchObject({ title: 'Caring for pieces', description: 'How to look after them.' });
    let now = await menus.getSiteMenus(db);
    expect(now.header[0].href).toBe('/care');
    expect(now.footer.items[0].href).toBe('/care#wood');

    expect((await settings.POST(json('POST', { action: 'unpublish' }), ctx(key))).status).toBe(200);
    expect(await store.getPublishedBySlug(db, 'care')).toBeNull();
    const after = await store.getPageState(db, key);
    expect(after.draft).toEqual(st.draft); // kept as the draft
    now = await menus.getSiteMenus(db);
    expect(now.header.map((l) => l.href)).toEqual(['/maker']);
    expect(now.footer.items).toEqual([]);

    expect((await settings.DELETE(json('DELETE'), ctx(key))).status).toBe(200);
    expect(await getPageInfo(db, key)).toBeNull();
  });

  it('built-in pages take only a search description and share picture; their name and address stay', async () => {
    const res = await settings.PATCH(json('PATCH', { title: 'Start', slug: 'start', description: 'Seasonal pieces.', shareImage: '/api/images/a.webp' }), ctx('home'));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { data: unknown }).data).toMatchObject({ title: 'Home', path: '/', description: 'Seasonal pieces.', shareImage: '/api/images/a.webp' });
    expect((await settings.PATCH(json('PATCH', { shareImage: 'javascript:alert(1)' }), ctx('maker'))).status).toBe(400);
    // The cart, sign-in and the piece layout have none.
    expect((await settings.PATCH(json('PATCH', { description: 'x' }), ctx('cart'))).status).toBe(404);
    expect((await settings.DELETE(json('DELETE'), ctx('maker'))).status).toBe(404);
  });
});

describe('menus', () => {
  it('shows the built-in menus until some are saved', async () => {
    expect(await menus.getSiteMenus(d1(sqlite))).toEqual(menus.DEFAULT_MENUS);
  });

  it('checks every link and the limits', () => {
    const ok = { header: [{ label: 'Menu', href: '/' }], footer: { heading: 'Studio', items: [] } };
    expect(menus.validateMenus(ok).ok).toBe(true);
    expect(menus.validateMenus({ ...ok, header: [{ label: 'Bad', href: 'javascript:alert(1)' }] })).toMatchObject({ ok: false, error: expect.stringMatching(/not a link we can use/) });
    expect(menus.validateMenus({ ...ok, header: [] })).toMatchObject({ ok: false });
    expect(menus.validateMenus({ ...ok, header: Array(7).fill({ label: 'A', href: '/' }) })).toMatchObject({ ok: false, error: expect.stringMatching(/at most 6/) });
    expect(menus.validateMenus({ ...ok, footer: { heading: '', items: [] } })).toMatchObject({ ok: false });
    expect(menus.validateMenus({ ...ok, header: [{ label: '', href: '/' }] })).toMatchObject({ ok: false, error: expect.stringMatching(/add the words/) });
  });

  it('saving needs an admin and shows the new menus straight away; a broken table falls back to the built-in menus', async () => {
    const m = { header: [{ label: 'Gifts', href: '/gift-guide' }], footer: { heading: 'More', items: [{ label: 'Care', href: '/care' }] } };
    session = null;
    expect((await menuApi.PUT(json('PUT', m))).status).toBe(401);
    session = { user: { role: 'admin' } };
    expect((await menuApi.PUT(json('PUT', { ...m, revision: (await menus.getEditableMenus(d1(sqlite))).revision }))).status).toBe(200);
    // Saved without a footer line: the built-in one is kept.
    expect(await menus.getSiteMenus(d1(sqlite))).toEqual({ ...m, footer: { ...m.footer, tagline: menus.DEFAULT_MENUS.footer.tagline } });
    expect((await menuApi.PUT(json('PUT', { ...m, revision: (await menus.getEditableMenus(d1(sqlite))).revision, footer: { ...m.footer, tagline: '  Made in Chico.  ' } }))).status).toBe(200);
    expect((await menus.getSiteMenus(d1(sqlite))).footer.tagline).toBe('Made in Chico.');
    expect((await menuApi.PUT(json('PUT', { ...m, footer: { ...m.footer, tagline: 'x'.repeat(201) } }))).status).toBe(400);
    menus.resetMenusCache();
    sqlite.exec('DROP TABLE site_menus');
    expect(await menus.getSiteMenus(d1(sqlite))).toEqual(menus.DEFAULT_MENUS);
  });
});
