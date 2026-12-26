// A template can carry the whole site's look (colours, fonts, buttons). It stays in the draft, shown
// only in the editor's preview, and becomes the site style when the page is published, never before.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { role: 'admin' } }) }));

const { validateDoc } = await import('@/lib/builder/validate');
const { SECTION_DEFS } = await import('@/components/site-sections/defs');
const theme = await import('@/lib/site-theme');
const store = await import('@/lib/builder/store');
const page = await import('@/app/api/admin/pages/[key]/route');
const schedule = await import('@/app/api/admin/pages/[key]/schedule/route');

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  theme.resetThemeCache();
});

const req = (method: string, body: unknown, url = 'http://localhost/api/admin/pages/home') =>
  new Request(url, { method, headers: { 'Content-Type': 'application/json', origin: 'http://localhost' }, body: JSON.stringify(body) });
const ctx = { params: Promise.resolve({ key: 'home' }) };
const look = { palette: 'ivory', accent: null, fonts: 'editorial', buttons: 'pill' };
const doc = (extra: Record<string, unknown> = {}) => ({
  version: 1,
  sections: [{ id: 'intro', type: 'text', content: { title: 'Hello', body: 'Words.', link: { label: '', href: '' } }, layout: {} }],
  ...extra,
});

describe('a page draft that carries a site look', () => {
  it('is checked like a saved site style, and dropped where the site does not ask for looks', () => {
    const v = validateDoc(doc({ look }), SECTION_DEFS, { strict: true, look: theme.checkLook });
    expect(v.ok && v.value.look).toEqual(look);
    expect(validateDoc(doc({ look: { ...look, palette: 'neon' } }), SECTION_DEFS, { strict: true, look: theme.checkLook })).toMatchObject({ ok: false, error: expect.stringMatching(/^Site style: /) });
    const plain = validateDoc(doc({ look }), SECTION_DEFS, { strict: true });
    expect(plain.ok && plain.value.look).toBeUndefined();
  });

  it('saving the draft keeps the look but leaves the site style alone', async () => {
    const res = await page.PUT(req('PUT', { doc: doc({ look }), revision: (await store.getPageState(d1(sqlite), 'home')).editRevision }), ctx);
    expect(res.status).toBe(200);
    expect((await store.getPageState(d1(sqlite), 'home')).draft?.look).toEqual(look);
    expect(await theme.getSiteTheme(d1(sqlite))).toBeNull();
  });

  it('publishing makes it the site style, and the published page keeps no look', async () => {
    const res = await page.POST(req('POST', { doc: doc({ look }), revision: (await store.getPageState(d1(sqlite), 'home')).editRevision }), ctx);
    expect(res.status).toBe(200);
    theme.resetThemeCache();
    expect(await theme.getSiteTheme(d1(sqlite))).toEqual(look);
    const state = await store.getPageState(d1(sqlite), 'home');
    expect(state.published?.look).toBeUndefined();
    expect(state.published?.sections[0].id).toBe('intro');
  });

  it('can publish just Home and keep its new look in the draft and out of history', async () => {
    const db = d1(sqlite);
    await theme.saveSiteTheme(db, { palette: 'forest', accent: null, fonts: 'bold', buttons: 'soft' });
    await page.PUT(req('PUT', { doc: doc({ look }), revision: (await store.getPageState(d1(sqlite), 'home')).editRevision }), ctx);
    const res = await page.POST(req('POST', { doc: doc(), draftLook: look, revision: (await store.getPageState(d1(sqlite), 'home')).editRevision }), ctx);
    expect(res.status).toBe(200);
    theme.resetThemeCache();
    expect((await theme.getSiteTheme(db))?.palette).toBe('forest');
    const state = await store.getPageState(db, 'home');
    expect(state.published?.sections[0].id).toBe('intro');
    expect(state.published?.look).toBeUndefined();
    expect(state.draft).toEqual({ ...state.published, look });
    expect(state.versions).toHaveLength(1);
    const [version] = sqlite.prepare('SELECT doc FROM site_page_versions WHERE page_key = ?').all('home');
    expect(JSON.parse(String(version?.doc))).toEqual(state.published);
    expect((await page.POST(req('POST', { doc: state.draft, revision: state.editRevision }), ctx)).status).toBe(200);
    expect((await store.getPageState(db, 'home')).draft).toBeNull();
    theme.resetThemeCache();
    expect((await theme.getSiteTheme(db))?.palette).toBe('ivory');
  });

  it('rejects invalid or conflicting deferred looks before changing the page or style', async () => {
    for (const payload of [{ doc: doc(), draftLook: { palette: 'invalid' } }, { doc: doc({ look }), draftLook: look }]) {
      expect((await page.POST(req('POST', payload), ctx)).status).toBe(400);
    }
    const db = d1(sqlite);
    expect((await store.getPageState(db, 'home')).published).toBeNull();
    expect(await theme.getSiteTheme(db)).toBeNull();
  });

  it('publishing a page without a look keeps the current style', async () => {
    await theme.saveSiteTheme(d1(sqlite), { palette: 'forest', accent: null, fonts: 'bold', buttons: 'soft' });
    await page.POST(req('POST', { doc: doc(), revision: (await store.getPageState(d1(sqlite), 'home')).editRevision }), ctx);
    theme.resetThemeCache();
    expect((await theme.getSiteTheme(d1(sqlite)))?.palette).toBe('forest');
  });

  it('a draft that changes the style cannot be scheduled (it would restyle the site at an odd time)', async () => {
    const at = new Date(Date.now() + 3_600_000).toISOString();
    const res = await schedule.PUT(req('PUT', { doc: doc({ look }), at }, 'http://localhost/api/admin/pages/home/schedule'), ctx);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(/changes the site style/);
  });
});
