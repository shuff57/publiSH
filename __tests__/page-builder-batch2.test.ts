// Page builder: the Map section (lib/map.ts, the "geo" field) and putting pages into the header menu
// or reordering it from the page editor (lib/site-menus.ts moveHeaderLink / setHeaderLink).
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
let session: unknown = { user: { role: 'admin' } };
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));

const map = await import('@/lib/map');
const menus = await import('@/lib/site-menus');
const store = await import('@/lib/builder/store');
const { validateDoc } = await import('@/lib/builder/validate');
const { SECTION_DEFS } = await import('@/components/site-sections/defs');
const { buildCsp } = await import('@/lib/security-headers');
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

describe('the Map section', () => {
  it('reads and writes a pin, and refuses anything that is not a place', () => {
    expect(map.parsePin('39.7285 -121.8375 15')).toEqual({ lat: 39.7285, lng: -121.8375, zoom: 15 });
    expect(map.formatPin({ lat: 39.72851234, lng: -121.83751234, zoom: 15.456 })).toBe('39.728512 -121.837512 15.5');
    for (const bad of ['', 'Chico', '91 0 10', '0 181 10', '0 0 0', '0 0 25', '1 2', '<b> 1 2']) expect(map.parsePin(bad), bad).toBeNull();
    expect(map.osmLink({ lat: 39.7, lng: -121.8, zoom: 15 })).toBe('https://www.openstreetmap.org/?mlat=39.7&mlon=-121.8#map=15/39.7/-121.8');
  });

  it('a map section saves with or without a pin, publishes only with one', () => {
    const doc = (pin: string) => ({ version: 1, sections: [{ id: 'm', type: 'map', content: { title: 'Find us', pin, address: '1 Main St' }, layout: {} }] });
    expect(validateDoc(doc(''), SECTION_DEFS, { strict: false }).ok).toBe(true);
    expect(validateDoc(doc(''), SECTION_DEFS, { strict: true })).toMatchObject({ ok: false, error: expect.stringMatching(/find the place/) });
    const v = validateDoc(doc('39.72851234 -121.8375 15'), SECTION_DEFS, { strict: true });
    expect(v.ok && v.value.sections[0].content.pin).toBe('39.728512 -121.8375 15');
    expect(validateDoc(doc('javascript:1'), SECTION_DEFS, { strict: false })).toMatchObject({ ok: false, error: expect.stringMatching(/not a place on the map/) });
  });

  it('place search asks Photon once, and reads what comes back', async () => {
    const calls: string[] = [];
    const fake = (async (url: string) => {
      calls.push(url);
      return new Response(
        JSON.stringify({
          features: [
            { geometry: { coordinates: [-121.8388816, 39.7287] }, properties: { name: 'City Plaza', city: 'Chico', state: 'California', country: 'United States', type: 'locality' } },
            { geometry: { coordinates: [-121.84, 39.73] }, properties: { housenumber: '1', street: 'Main Street', city: 'Chico', type: 'house' } },
            { geometry: {}, properties: { name: 'Broken' } },
          ],
        })
      );
    }) as unknown as typeof fetch;
    const r = await map.findPlace('  1 Main St, Chico ', fake);
    expect(r).toEqual([
      { name: 'City Plaza, Chico, California, United States', pin: { lat: 39.7287, lng: -121.838882, zoom: 15 } },
      { name: '1 Main Street, Chico', pin: { lat: 39.73, lng: -121.84, zoom: 17 } },
    ]);
    expect(calls).toEqual(['https://photon.komoot.io/api/?limit=5&q=1%20Main%20St%2C%20Chico']);
    expect(await map.findPlace('   ', fake)).toEqual([]);
  });

  it('the map service is allowed by the CSP; nothing else new', () => {
    const csp = buildCsp(false);
    expect(csp).toMatch(/connect-src [^;]*https:\/\/tiles\.openfreemap\.org/);
    expect(csp).toMatch(/connect-src [^;]*https:\/\/photon\.komoot\.io/);
    expect(csp).toMatch(/worker-src 'self' blob:/);
  });

  it('the privacy policy names the map service', () => {
    const p = readFileSync('components/policies/PrivacyBody.tsx', 'utf8');
    expect(p).toContain('OpenFreeMap');
  });
});

describe('the header menu from the page editor', () => {
  it('drags a header link to another place; bad places are refused', async () => {
    const db = d1(sqlite);
    session = null;
    expect((await menuApi.PATCH(json('PATCH', { move: { from: 0, to: 2 } }))).status).toBe(401);
    session = { user: { role: 'admin' } };
    let revision = (await menus.getEditableMenus(db)).revision;
    expect((await menuApi.PATCH(json('PATCH', { move: { from: 0, to: 2 }, revision }))).status).toBe(200);
    revision = (await menus.getEditableMenus(db)).revision;
    expect((await menus.getSiteMenus(db)).header.map((l) => l.label)).toEqual(['Past menus', 'The maker', 'Menu', 'Bespoke']);
    expect((await menuApi.PATCH(json('PATCH', { move: { from: 0, to: 9 }, revision }))).status).toBe(409);
    expect((await menuApi.PATCH(json('PATCH', { move: { from: 'a', to: 1 } }))).status).toBe(400);
  });

  it('Show in the header menu: only for a page on the site, added at the end, and taken out again', async () => {
    const db = d1(sqlite);
    const r = (await (await create.POST(json('POST', { title: 'Gift guide' }))).json()) as { data: { key: string } };
    const key = r.data.key;
    const body = { title: 'Gift guide', slug: 'gift-guide', description: '', shareImage: '' };
    expect((await settings.PATCH(json('PATCH', { ...body, inHeader: true }), ctx(key))).status).toBe(400);
    const st = await store.getPageState(db, key);
    expect((await page.POST(json('POST', { doc: st.draft, revision: st.editRevision }), ctx(key))).status).toBe(200);
    expect((await settings.PATCH(json('PATCH', { ...body, inHeader: true }), ctx(key))).status).toBe(200);
    expect((await menus.getSiteMenus(db)).header.at(-1)).toEqual({ label: 'Gift guide', href: '/gift-guide' });
    // Saving again with it on does not add it twice.
    expect((await settings.PATCH(json('PATCH', { ...body, inHeader: true }), ctx(key))).status).toBe(200);
    expect((await menus.getSiteMenus(db)).header.filter((l) => l.href === '/gift-guide')).toHaveLength(1);
    expect((await settings.PATCH(json('PATCH', { ...body, inHeader: false }), ctx(key))).status).toBe(200);
    expect((await menus.getSiteMenus(db)).header.some((l) => l.href === '/gift-guide')).toBe(false);
  });

  it('a full header menu says so', async () => {
    const db = d1(sqlite);
    const full = Array.from({ length: menus.MAX_HEADER_LINKS }, (_, i) => ({ label: `L${i}`, href: `/l${i}` }));
    await menus.saveSiteMenus(db, { ...menus.DEFAULT_MENUS, header: full });
    expect(await menus.setHeaderLink(db, '/x', 'X', true)).toMatch(/full/);
  });
});
