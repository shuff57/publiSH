// A new logo waits in the page's draft (PageDoc.logo) like everything else, and goes on every page with Publish (owner,
// 2026-12-23). Only the logo of the header's row is written: the menus and the notes beside the logo stay as they are.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import type { PageDoc } from '@/lib/builder/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { role: 'admin' } }) }));

const { validateDoc } = await import('@/lib/builder/validate');
const { SECTION_DEFS } = await import('@/components/site-sections/defs');
const { checkLogo, getEditableMenus, getSiteMenus, resetMenusCache } = await import('@/lib/site-menus');
const { checkLook, getSiteTheme, resetThemeCache } = await import('@/lib/site-theme');
const { logoIsOld, logoKey } = await import('@/lib/builder/logo');
const store = await import('@/lib/builder/store');
const page = await import('@/app/api/admin/pages/[key]/route');
const schedule = await import('@/app/api/admin/pages/[key]/schedule/route');

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  resetMenusCache();
  resetThemeCache();
});

const db = () => d1(sqlite);
const req = (method: string, body: unknown) => new Request('http://localhost/api/admin/pages/home', { method, headers: { 'Content-Type': 'application/json', origin: 'http://localhost' }, body: JSON.stringify(body) });
const ctx = { params: Promise.resolve({ key: 'home' }) };
const logo = { src: '/api/images/products/header-logo/new.png', height: 52, name: true };
const old = { src: '/api/images/products/header-logo/old.png', height: 36 };
const doc = (extra: Record<string, unknown> = {}) => ({
  version: 1,
  sections: [{ id: 'intro', type: 'text', content: { title: 'Hello', body: 'Words.', link: { label: '', href: '' } }, layout: {} }],
  ...extra,
});
const state = () => store.getPageState(db(), 'home');
const save = async (d: unknown) => page.PUT(req('PUT', { doc: d, revision: (await state()).editRevision }), ctx);
const publish = async (d: unknown, more: Record<string, unknown> = {}) => page.POST(req('POST', { doc: d, revision: (await state()).editRevision, ...more }), ctx);
const row = () => (sqlite.prepare("SELECT data FROM site_menus WHERE key = 'header'").all() as { data: string }[])[0]?.data;
const setRow = (data: string) => sqlite.prepare("INSERT INTO site_menus (key, data) VALUES ('header', ?)").run(data);
const visitorsSee = async () => { resetMenusCache(); return (await getSiteMenus(db())).headerInfo?.logo ?? null; };
const HEADER = { items: [{ label: 'Menu', href: '/menu' }], logo: old, fields: [{ label: 'Open', value: 'Daily' }] };

describe('a draft that carries a logo', () => {
  it('is checked like the menus form checks one; "no logo" is a choice of its own', () => {
    const check = (l: unknown) => validateDoc(doc({ logo: l }), SECTION_DEFS, { strict: true, logo: checkLogo });
    const value = (v: ReturnType<typeof check>) => (v.ok ? v.value : null)!;
    expect(value(check(logo)).logo).toEqual(logo);
    expect(value(check(null)).logo).toBeNull();
    expect('logo' in value(validateDoc(doc(), SECTION_DEFS, { strict: true, logo: checkLogo }))).toBe(false);
    for (const bad of [{ src: 'https://elsewhere.example/x.png', height: 52 }, { src: '/api/images/../secret', height: 52 }, { ...logo, height: 9999 }, 'x']) {
      expect(check(bad).ok, JSON.stringify(bad)).toBe(false);
    }
    // Two dots in the name of a file are a name; a step up is not.
    expect(check({ src: '/api/images/products/header-logo/Acme_Co..png', height: 52 }).ok).toBe(true);
    // A site or a demo that does not ask for logos drops it.
    expect('logo' in value(validateDoc(doc({ logo }), SECTION_DEFS, { strict: true }))).toBe(false);
  });

  it('is kept by saving, and visitors still see the old one', async () => {
    setRow(JSON.stringify(HEADER));
    expect((await save(doc({ logo }))).status).toBe(200);
    expect((await state()).draft?.logo).toEqual(logo);
    expect(await visitorsSee()).toEqual(old);
    expect((await save(doc({ logo: null }))).status).toBe(200);
    expect((await state()).draft).toHaveProperty('logo', null);
    expect(await visitorsSee()).toEqual(old);
  });
});

describe('publishing it', () => {
  it('puts it on every page, with the menu and the notes as they were', async () => {
    setRow(JSON.stringify(HEADER));
    const before = await getEditableMenus(db());
    expect(await visitorsSee()).toEqual(old);
    expect((await publish(doc({ logo }))).status).toBe(200);
    // Without waiting for the menus' own short cache.
    expect((await getSiteMenus(db())).headerInfo?.logo).toEqual(logo);
    expect(JSON.parse(row()!)).toEqual({ ...HEADER, logo });
    const after = await getEditableMenus(db());
    expect({ ...after, revision: '', headerInfo: null }).toEqual({ ...before, revision: '', headerInfo: null });
    // A menus form open somewhere else must hear that the menus changed.
    expect(after.revision).not.toBe(before.revision);
  });

  it('the page and its history keep no logo, so an older page never brings an old logo back', async () => {
    await publish(doc({ logo }));
    const s = await state();
    expect(s.published).not.toHaveProperty('logo');
    expect(s.published?.sections[0].id).toBe('intro');
    const [version] = sqlite.prepare("SELECT doc FROM site_page_versions WHERE page_key = 'home'").all() as { doc: string }[];
    expect(JSON.parse(version.doc)).not.toHaveProperty('logo');
    expect((await publish(doc())).status).toBe(200);
    expect(await visitorsSee()).toEqual(logo);
  });

  it('takes the logo away when that was chosen', async () => {
    setRow(JSON.stringify(HEADER));
    expect((await publish(doc({ logo: null }))).status).toBe(200);
    expect(await visitorsSee()).toBeNull();
    expect(JSON.parse(row()!)).toEqual({ ...HEADER, logo: null });
  });

  it('works where the header was never changed, and where its row is broken', async () => {
    const builtIn = (await getEditableMenus(db())).header;
    expect(row()).toBeUndefined();
    await publish(doc({ logo }));
    expect(await visitorsSee()).toEqual(logo);
    expect((await getEditableMenus(db())).header).toEqual(builtIn);
    for (const broken of ['{not json', '[1]', '"x"']) {
      sqlite.prepare("UPDATE site_menus SET data = ? WHERE key = 'header'").run(broken);
      expect((await publish(doc({ logo: old }))).status, broken).toBe(200);
      expect(await visitorsSee(), broken).toEqual(old);
    }
  });

  it('an older one waiting on another page never replaces the one put on the site since', async () => {
    const from = logoKey(null);
    await save(doc({ logo: old, logoFrom: from }));
    expect((await state()).draft?.logoFrom).toBe(from);
    // Another page, or the menus form in another tab, puts a newer one on the site.
    setRow(JSON.stringify({ ...HEADER, logo }));
    resetMenusCache();
    const res = await publish(doc({ logo: old, logoFrom: from }));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: 'logo-changed', error: 'The logo on your site was changed after you picked this one. Try again to use yours, or open Logo to go back to the one on your site.' });
    expect(await visitorsSee()).toEqual(logo);
    expect((await state()).published).toBeNull();
    expect(await (await publish(doc({ logo: null, logoFrom: from + 'x' }))).json()).toMatchObject({ code: 'logo-changed', error: 'The logo on your site was changed after you took it off here. Try again to show your business name instead, or open Logo to go back to the one on your site.' });
    // Taken off meanwhile: there is none to go back to, and it doesn't say so.
    sqlite.prepare("UPDATE site_menus SET data = ? WHERE key = 'header'").run(JSON.stringify({ ...HEADER, logo: null }));
    expect(((await (await publish(doc({ logo, logoFrom: logoKey(old) }))).json()) as { error: string }).error).toBe('The logo was taken off your site after you picked this one. Try again to put yours on every page.');
    sqlite.prepare("UPDATE site_menus SET data = ? WHERE key = 'header'").run(JSON.stringify({ ...HEADER, logo }));
    // An answer that got lost: the same logo is on the site already, and that is no older one.
    expect(logoIsOld({ ...doc(), logo, logoFrom: from } as PageDoc, logo)).toBe(false);
    // Picked with the newer one in sight, it goes out.
    expect((await publish(doc({ logo: old, logoFrom: logoKey(logo) }))).status).toBe(200);
    expect(await visitorsSee()).toEqual(old);
    expect((await state()).published).not.toHaveProperty('logoFrom');
  });

  it('from a page that changed meanwhile writes nothing', async () => {
    setRow(JSON.stringify(HEADER));
    const was = row();
    await save(doc());
    const late = (await state()).editRevision;
    await save(doc({ logo: null }));
    expect((await page.POST(req('POST', { doc: doc({ logo }), revision: late }), ctx)).status).toBe(409);
    expect(row()).toBe(was);
    expect((await state()).published).toBeNull();
  });

  it('goes out with "Home only", while the new colors keep waiting', async () => {
    const look = { palette: 'ivory', accent: null, fonts: 'editorial', buttons: 'pill' };
    expect(checkLook(look).ok).toBe(true);
    await save(doc({ look, logo }));
    expect((await publish(doc({ logo }), { draftLook: look })).status).toBe(200);
    expect(await visitorsSee()).toEqual(logo);
    expect(await getSiteTheme(db())).toBeNull();
    const s = await state();
    expect(s.draft?.look).toEqual(look);
    expect(s.draft).not.toHaveProperty('logo');
  });

  it('cannot be put off to a set time: only the page waits there, so it says what to do', async () => {
    const at = new Date(Date.now() + 86_400_000).toISOString();
    for (const l of [logo, null]) {
      const res = await schedule.PUT(req('PUT', { doc: doc({ logo: l }), at }), ctx);
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBe('This draft also changes your logo. Publish it now, or put the logo back as it was, to schedule it.');
    }
    expect((await schedule.PUT(req('PUT', { doc: doc(), at }), ctx)).status).toBe(200);
  });
});
