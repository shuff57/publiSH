// Moved addresses (lib/redirects.ts, migration 0079): a page's old address sends visitors on after a move,
// the owner chooses where a deleted or unpublished page's visitors go, and can add old addresses by hand.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import type { PageDoc } from '@/lib/builder/types';

let sqlite: DatabaseSync;
let notFound = true;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { role: 'admin' } }) }));
// The Next.js app behind the Worker: every address is "not found" unless a test says otherwise.
vi.mock('./helpers/open-next-worker-stub.js', () => ({ default: { fetch: async () => new Response('app', { status: notFound ? 404 : 200 }) } }));

const store = await import('@/lib/builder/store');
const create = await import('@/app/api/admin/pages/route');
const settings = await import('@/app/api/admin/pages/[key]/settings/route');
const page = await import('@/app/api/admin/pages/[key]/route');
const api = await import('@/app/api/admin/redirects/route');
const r = await import('@/lib/redirects');
const { linksTo, relinkDoc } = await import('@/lib/builder/ops');
const { pageChecks } = await import('@/components/site-sections/checks');

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  notFound = true;
});

const json = (method: string, body?: unknown, url = 'http://localhost/api/admin/pages') =>
  new Request(url, { method, headers: { 'Content-Type': 'application/json', origin: 'http://localhost' }, body: body === undefined ? undefined : JSON.stringify(body) });
const ctx = (key: string) => ({ params: Promise.resolve({ key }) });
const db = () => d1(sqlite);

async function make(title: string, slug: string, publish = true): Promise<string> {
  const res = await create.POST(json('POST', { title, slug }));
  const key = ((await res.json()) as { data: { key: string } }).data.key;
  if (publish) {
    const st = await store.getPageState(db(), key);
    expect((await page.POST(json('POST', { doc: st.draft, revision: st.editRevision }), ctx(key))).status).toBe(200);
  }
  return key;
}
const move = (key: string, title: string, slug: string) => settings.PATCH(json('PATCH', { title, slug, description: '' }), ctx(key));
const owner = (method: 'POST' | 'DELETE', body: unknown) => (method === 'POST' ? api.POST : api.DELETE)(json(method, body, 'http://localhost/api/admin/redirects'));

describe('addresses in one form', () => {
  it('keeps the path only, lower case, without a trailing slash; takes a whole link too', () => {
    expect(r.normalizePath('/About-Us/')).toBe('/about-us');
    expect(r.normalizePath('https://old-site.example/Blog//Our-Story/?ref=x#top')).toBe('/blog/our-story');
    expect(r.normalizePath('/caf%C3%A9')).toBe('/café');
    expect(r.normalizePath('/')).toBe('/');
    expect(r.normalizePath('about')).toBeNull();
    expect(r.normalizePath('/%E0%A4%A')).toBeNull();
    expect(r.normalizePath(`/${'a'.repeat(400)}`)).toBeNull();
  });

  it('only ever sends visitors to a path on this site', () => {
    expect(r.safeLocation('/care')).toBe('/care');
    expect(r.safeLocation('//evil.example')).toBeNull();
    expect(r.safeLocation('https://evil.example')).toBeNull();
    expect(r.safeLocation('/\\evil.example')).toBeNull();
  });
});

describe('a page that moves', () => {
  it('its old address sends visitors to the new one, and moving back drops the row', async () => {
    const key = await make('Care notes', 'care-notes');
    expect((await move(key, 'Care', 'care')).status).toBe(200);
    expect(await r.resolveRedirect(db(), '/care-notes')).toBe('/care');
    expect(await r.resolveRedirect(db(), '/Care-Notes/')).toBe('/care');
    // It moves again: the first address follows it (rows point at the page, not at an address).
    await move(key, 'Care', 'looking-after');
    expect(await r.resolveRedirect(db(), '/care-notes')).toBe('/looking-after');
    expect(await r.resolveRedirect(db(), '/care')).toBe('/looking-after');
    // Back to an old address: that row goes, the page lives there again.
    await move(key, 'Care', 'care-notes');
    expect(await r.resolveRedirect(db(), '/care-notes')).toBeNull();
    expect(await r.resolveRedirect(db(), '/looking-after')).toBe('/care-notes');
  });

  it('a page that was never on the site leaves nothing behind', async () => {
    const key = await make('Draft page', 'draft-page', false);
    await move(key, 'Draft page', 'draft');
    expect((await r.listRedirects(db())).rows).toEqual([]);
  });

  it('a site whose database has no table yet still moves pages, and nothing is found', async () => {
    const key = await make('Care notes', 'care-notes');
    sqlite.exec('DROP TABLE page_redirects');
    expect((await move(key, 'Care', 'care')).status).toBe(200);
    expect(await r.resolveRedirect(db(), '/care-notes')).toBeNull();
    expect(await r.listRedirects(db())).toEqual({ ready: false, rows: [] });
  });
});

describe('a page taken off the site', () => {
  it('unpublish with a place: its address and its old ones go there; publishing again brings the page back', async () => {
    const key = await make('Winter fair', 'winter-fair');
    await move(key, 'Winter fair', 'fair');
    expect((await settings.POST(json('POST', { action: 'unpublish', sendTo: '/' }), ctx(key))).status).toBe(200);
    expect(await r.resolveRedirect(db(), '/fair')).toBe('/');
    expect(await r.resolveRedirect(db(), '/winter-fair')).toBe('/'); // one step: old address → page → its address
    const st = await store.getPageState(db(), key);
    await page.POST(json('POST', { doc: st.draft, revision: st.editRevision }), ctx(key));
    expect(await r.resolveRedirect(db(), '/winter-fair')).toBe('/fair');
    expect((await r.listRedirects(db())).rows.find((x) => x.from === '/fair')?.shadowedBy).toBe('Winter fair');
    // The row left under /fair never takes a visitor away from the live page, however the address is written.
    expect(await r.resolveRedirect(db(), '/Fair')).toBe('/fair');
    expect(await r.resolveRedirect(db(), '/fair/')).toBe('/fair');
    expect(await r.resolveRedirect(db(), '/fair')).toBeNull();
  });

  it('unpublish with nowhere chosen: "Page not found" until it is back', async () => {
    const key = await make('Winter fair', 'winter-fair');
    await move(key, 'Winter fair', 'fair');
    expect((await settings.POST(json('POST', { action: 'unpublish' }), ctx(key))).status).toBe(200);
    expect(await r.resolveRedirect(db(), '/winter-fair')).toBeNull();
    expect(await r.resolveRedirect(db(), '/fair')).toBeNull();
  });

  it('delete with another page chosen: every address of the deleted page goes there', async () => {
    const gone = await make('Old prices', 'old-prices');
    await make('Prices', 'prices');
    await move(gone, 'Old prices', 'price-list');
    const res = await settings.DELETE(json('DELETE', { sendTo: '/prices' }), ctx(gone));
    expect(res.status).toBe(200);
    expect(await r.resolveRedirect(db(), '/price-list')).toBe('/prices');
    expect(await r.resolveRedirect(db(), '/old-prices')).toBe('/prices');
  });

  it('delete with nowhere chosen (or no body at all) drops its old addresses', async () => {
    const gone = await make('Old prices', 'old-prices');
    await move(gone, 'Old prices', 'price-list');
    expect((await settings.DELETE(json('DELETE'), ctx(gone))).status).toBe(200);
    expect((await r.listRedirects(db())).rows).toEqual([]);
  });

  it('"Page not found" chosen for a new page at an old address really is not found', async () => {
    const a = await make('Care notes', 'care-notes');
    await move(a, 'Care', 'care'); // leaves /care-notes → Care
    const b = await make('Care notes again', 'care-notes');
    expect((await settings.DELETE(json('DELETE', { sendTo: '' }), ctx(b))).status).toBe(200);
    expect(await r.resolveRedirect(db(), '/care-notes')).toBeNull();
  });

  it('a delete with no choice at all keeps the place chosen when the page was unpublished', async () => {
    const key = await make('Winter fair', 'winter-fair');
    await settings.POST(json('POST', { action: 'unpublish', sendTo: '/' }), ctx(key));
    expect((await settings.DELETE(json('DELETE'), ctx(key))).status).toBe(200);
    expect(await r.resolveRedirect(db(), '/winter-fair')).toBe('/');
  });

  it('a site not updated yet says so plainly when a place is chosen, and changes nothing', async () => {
    const key = await make('Winter fair', 'winter-fair');
    sqlite.exec('DROP TABLE page_redirects');
    const res = await settings.DELETE(json('DELETE', { sendTo: '/' }), ctx(key));
    expect(res.status).toBe(409);
    expect(await store.getPublishedBySlug(db(), 'winter-fair')).not.toBeNull();
    expect((await settings.DELETE(json('DELETE', { sendTo: '' }), ctx(key))).status).toBe(200);
  });

  it('refuses a place that is not a page of this site, or the page itself', async () => {
    const key = await make('Old prices', 'old-prices');
    expect((await settings.DELETE(json('DELETE', { sendTo: 'https://evil.example' }), ctx(key))).status).toBe(400);
    expect((await settings.DELETE(json('DELETE', { sendTo: '//evil.example' }), ctx(key))).status).toBe(400);
    expect((await settings.DELETE(json('DELETE', { sendTo: '/old-prices' }), ctx(key))).status).toBe(400);
    expect((await settings.POST(json('POST', { action: 'unpublish', sendTo: '/nope' }), ctx(key))).status).toBe(400);
    expect(await store.getPublishedBySlug(db(), 'old-prices')).not.toBeNull(); // nothing happened
  });
});

describe('addresses the owner adds', () => {
  it('an old site’s address, even a long one, sends visitors to a page here', async () => {
    await make('Classes', 'workshops');
    expect((await owner('POST', { from: 'https://old-site.example/Services/Pottery-Classes.html?x=1', to: '/workshops' })).status).toBe(200);
    expect(await r.resolveRedirect(db(), '/services/pottery-classes.html')).toBe('/workshops');
    expect((await owner('POST', { from: '/about-us', to: '/maker' })).status).toBe(200);
    expect(await r.resolveRedirect(db(), '/about-us')).toBe('/maker');
    expect((await owner('DELETE', { from: '/about-us' })).status).toBe(200);
    expect(await r.resolveRedirect(db(), '/about-us')).toBeNull();
  });

  it('an address with % ? or # in it once decoded is refused, so every row can be removed again', async () => {
    expect(r.normalizePath('/100%25-off')).toBeNull();
    expect(r.normalizePath('/a%3Fb')).toBeNull();
    expect((await owner('POST', { from: '/100%25-off', to: '/maker' })).status).toBe(400);
  });

  it('sends visitors only to a page that is on the site', async () => {
    await make('Draft page', 'draft-page', false);
    expect((await owner('POST', { from: '/old', to: '/draft-page' })).status).toBe(400);
  });

  it('refuses the site’s own routes, a page’s own address, home, and places off the site', async () => {
    const key = await make('Classes', 'workshops');
    expect(await owner('POST', { from: '/cart/old', to: '/' }).then((x) => x.json())).toMatchObject({ success: false, error: expect.stringMatching(/used by this site/) });
    expect(await owner('POST', { from: '/workshops', to: '/' }).then((x) => x.json())).toMatchObject({ error: expect.stringMatching(/address of your page/) });
    expect((await owner('POST', { from: '/', to: '/maker' })).status).toBe(400);
    expect((await owner('POST', { from: '/x', to: 'https://evil.example' })).status).toBe(400);
    expect((await owner('POST', { from: '/x', to: '' })).status).toBe(400);
    expect(key).toBeTruthy();
  });

  it('only an admin from this site can change them', async () => {
    const res = await api.POST(new Request('http://localhost/api/admin/redirects', { method: 'POST', headers: { 'Content-Type': 'application/json', origin: 'https://evil.example' }, body: JSON.stringify({ from: '/a', to: '/' }) }));
    expect(res.status).toBe(403);
  });
});

describe('the Worker', () => {
  const env = () => ({ SITE: '4u3d', PREVIEW: 'open', DB: db(), ASSETS: { fetch: async () => new Response(null, { status: 404 }) } });
  const get = async (url: string, e: unknown = env(), method = 'GET') => {
    const { default: worker } = await import('../custom-worker.js');
    return worker.fetch(new Request(url, { method }), e, { waitUntil: () => {} }) as Promise<Response>;
  };

  it('turns a "not found" at a moved address into a 301, keeping the visitor’s query', async () => {
    const key = await make('Care notes', 'care-notes');
    await move(key, 'Care', 'care');
    const res = await get('https://4u3d.lefthanddev.com/care-notes?code=SPRING');
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('https://4u3d.lefthanddev.com/care?code=SPRING');
  });

  it('a live page always wins, and POSTs, the admin and the API are never sent on', async () => {
    await owner('POST', { from: '/about-us', to: '/maker' });
    notFound = false;
    expect((await get('https://4u3d.lefthanddev.com/about-us')).status).toBe(200);
    notFound = true;
    expect((await get('https://4u3d.lefthanddev.com/about-us', env(), 'POST')).status).toBe(404);
    expect((await get('https://4u3d.lefthanddev.com/about-us')).status).toBe(301);
  });

  it('a database without the table answers 404 as before', async () => {
    expect((await get('https://4u3d.lefthanddev.com/anything', { ...env(), DB: {} })).status).toBe(404);
  });
});

describe('links in pages to a moved address', () => {
  const doc: PageDoc = {
    version: 1,
    sections: [
      { id: 'a', type: 'cta', content: { title: 'Come see', button: { label: 'Our care notes', href: '/care-notes#wood' } }, layout: {} },
      { id: 'b', type: 'text', content: { body: 'Read [how to oil it](/Care-Notes) or [the maker](/maker).' }, layout: {} },
      { id: 'c', type: 'linkList', content: { items: [{ link: { label: 'Elsewhere', href: 'https://care-notes.example/care-notes' } }] }, layout: {} },
    ],
  };

  it('finds them in buttons and text, and points them at the new address, keeping #parts', () => {
    expect(linksTo(doc.sections[0], '/care-notes')).toEqual(['Our care notes']);
    expect(linksTo(doc.sections[1], '/care-notes')).toEqual(['how to oil it']);
    expect(linksTo(doc.sections[2], '/care-notes')).toEqual([]);
    const fixed = relinkDoc(doc, '/care-notes', '/care');
    expect(fixed.sections[0].content.button).toEqual({ label: 'Our care notes', href: '/care#wood' });
    expect(fixed.sections[1].content.body).toBe('Read [how to oil it](/care) or [the maker](/maker).');
    expect(fixed.sections[2]).toEqual(doc.sections[2]);
  });

  it('Checks offers the fix as a tip, never a reason to hold back Publish', () => {
    const relink = vi.fn();
    const checks = pageChecks(doc, undefined, undefined, { list: [{ from: '/care-notes', to: '/care' }], relink }).filter((c) => c.id.includes(':moved:'));
    expect(checks).toHaveLength(2);
    expect(checks.every((c) => c.level === 'tip')).toBe(true);
    expect(checks[0].text).toMatch(/“Our care notes”.*\/care-notes, an old address/);
    checks[0].fix!.run();
    expect(relink).toHaveBeenCalledWith('/care-notes', '/care');
  });
});
