// The photo library ("Photos on this site"): every uploaded photo, where it is used, the description it
// was given on a page, and deleting only what nothing uses.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
let role = 'admin';
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { role } }) }));

/** A stand-in R2 bucket: list (with paging), delete. */
const objects = new Map<string, { uploaded: Date; size: number }>();
const bucket = {
  list: async ({ prefix, cursor, limit = 1000 }: { prefix: string; cursor?: string; limit?: number }) => {
    const all = [...objects.entries()].filter(([k]) => k.startsWith(prefix)).map(([key, o]) => ({ key, ...o }));
    const from = cursor ? Number(cursor) : 0;
    const page = all.slice(from, from + Math.min(limit, 2)); // two per page, so the cursor is followed
    return { objects: page, truncated: from + page.length < all.length, cursor: String(from + page.length) };
  },
  delete: async (key: string) => void objects.delete(key),
};
vi.mock('@/lib/r2', async (orig) => ({ ...(await orig<typeof import('@/lib/r2')>()), getR2Bucket: () => bucket, r2PublicBase: () => '/api/images' }));

const { listLibrary, photoUses, keyFromUrl, isLibraryKey, altsIn } = await import('@/lib/photo-library');
const { altKeyFor } = await import('@/components/builder/Fields');
const route = await import('@/app/api/admin/photos/route');

const day = (d: number) => new Date(Date.UTC(2026, 11, d));
const doc = (sections: unknown[]) => JSON.stringify({ version: 1, sections });

beforeEach(() => {
  role = 'admin';
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  objects.clear();
  objects.set('products/page-home/1-hero.webp', { uploaded: day(3), size: 120_000 });
  objects.set('products/mug/2-mug.jpg', { uploaded: day(1), size: 90_000 });
  objects.set('products/page-about/3-old.webp', { uploaded: day(5), size: 80_000 });
  objects.set('products/temp/4-odd name', { uploaded: day(2), size: 10_000 }); // no extension, URL-encoded where used
  sqlite.exec(`INSERT INTO site_pages (key, draft, published) VALUES ('home', NULL, '${doc([
    { id: 'a', type: 'imageText', content: { title: 'Hi', image: 'https://img.example.com/products/page-home/1-hero.webp', imageAlt: 'The shop window at dusk' }, layout: {} },
    { id: 'b', type: 'gallery', content: { photos: [{ image: '/api/images/products/temp/4-odd%20name', alt: '' }] }, layout: {} },
  ])}')`);
  sqlite.exec(`INSERT INTO products (slug, name, price, images) VALUES ('mug', 'Blue mug', 20, '["/api/images/products/mug/2-mug.jpg"]')`);
});

describe('the photo library', () => {
  it('lists every upload newest first, with where it is used and its description', async () => {
    const { photos, more } = await listLibrary(d1(sqlite), bucket as unknown as R2Bucket);
    expect(more).toBe(false);
    expect(photos.map((p) => p.key)).toEqual(['products/page-about/3-old.webp', 'products/page-home/1-hero.webp', 'products/temp/4-odd name', 'products/mug/2-mug.jpg']);
    const by = Object.fromEntries(photos.map((p) => [p.key, p]));
    expect(by['products/page-home/1-hero.webp']).toMatchObject({ usedIn: ['Page: Home'], alt: 'The shop window at dusk', url: '/api/images/products/page-home/1-hero.webp' });
    expect(by['products/mug/2-mug.jpg'].usedIn).toEqual(['Product: Blue mug']);
    // Matched as written in a URL, whatever its shape, and whichever address serves it.
    expect(by['products/temp/4-odd name'].usedIn).toEqual(['Page: Home']);
    expect(by['products/page-about/3-old.webp'].usedIn).toEqual([]);
  });

  it('counts drafts and page history as uses, so an undo never loses a photo', async () => {
    sqlite.exec(`INSERT INTO site_page_versions (page_key, doc) VALUES ('maker', '${doc([{ id: 'x', type: 'hero', content: { image: '/api/images/products/page-about/3-old.webp' }, layout: {} }])}')`);
    expect((await photoUses(d1(sqlite), ['products/page-about/3-old.webp'])).get('products/page-about/3-old.webp')!.usedIn).toEqual(['Page history: The maker']);
  });

  it('deletes only a photo nothing uses, checked again on the server', async () => {
    const del = (key: unknown) => route.DELETE(new Request('http://x/api/admin/photos', { method: 'DELETE', headers: { 'sec-fetch-site': 'same-origin', 'Content-Type': 'application/json' }, body: JSON.stringify({ key }) }));
    const used = await del('products/mug/2-mug.jpg');
    expect(used.status).toBe(409);
    expect(objects.has('products/mug/2-mug.jpg')).toBe(true);
    expect((await del('products/page-about/3-old.webp')).status).toBe(200);
    expect(objects.has('products/page-about/3-old.webp')).toBe(false);
    // Nothing outside the uploads, and no tricks.
    expect((await del('../secret')).status).toBe(400);
    expect((await del('other/x.jpg')).status).toBe(400);
  });

  it('a site’s own icons (lib/sites.ts icons) are in use, so they are never deleted', async () => {
    const { SITES } = await import('@/lib/sites');
    const { setSiteKey } = await import('@/lib/site');
    await import('./helpers/test-sites');
    const icon = 'products/ti/favicon.svg';
    (SITES as Record<string, unknown>).testiconsphotos = { ...(SITES as Record<string, object>).testclub, key: 'testiconsphotos', icons: { svg: `/api/images/${icon}` } };
    objects.set(icon, { uploaded: day(5), size: 2_000 });
    const del = () => route.DELETE(new Request('http://x/api/admin/photos', { method: 'DELETE', headers: { 'sec-fetch-site': 'same-origin', 'Content-Type': 'application/json' }, body: JSON.stringify({ key: icon }) }));
    try {
      setSiteKey('testiconsphotos');
      expect((await photoUses(d1(sqlite), [icon])).get(icon)?.usedIn).toEqual(['Site icons']);
      expect((await del()).status).toBe(409);
      expect(objects.has(icon)).toBe(true);
      // A site without that icon: just another unused upload.
      setSiteKey('testclub');
      expect((await del()).status).toBe(200);
      expect(objects.has(icon)).toBe(false);
    } finally {
      setSiteKey(undefined);
      delete (SITES as Record<string, unknown>).testiconsphotos;
    }
  });

  it('is for the owner only, and deleting needs the site’s own page', async () => {
    const cross = await route.DELETE(new Request('http://x/api/admin/photos', { method: 'DELETE', headers: { origin: 'https://evil.example', 'Content-Type': 'application/json' }, body: JSON.stringify({ key: 'products/page-about/3-old.webp' }) }));
    expect(cross.status).toBe(403);
    role = 'customer';
    expect((await route.GET()).status).toBe(401);
  });
});

describe('photo keys and descriptions', () => {
  it('reads the key from either address', () => {
    expect(keyFromUrl('/api/images/products/a/1-b.webp?w=384')).toBe('products/a/1-b.webp');
    expect(keyFromUrl('https://images.example.com/products/a/1-b.webp')).toBe('products/a/1-b.webp');
    expect(keyFromUrl('/placeholders/x.jpg')).toBeNull();
    expect(isLibraryKey('products/../x')).toBe(false);
  });

  it('finds a description beside its photo, also in a gallery item', () => {
    const m = altsIn({ sections: [{ content: { cover: '/api/images/products/a/1.webp', coverAlt: 'A cover', photos: [{ image: '/api/images/products/a/2.webp', alt: 'Two' }] } }] });
    expect(Object.fromEntries(m)).toEqual({ 'products/a/1.webp': 'A cover', 'products/a/2.webp': 'Two' });
  });

  it('knows which field holds a photo’s description', () => {
    expect(altKeyFor('image', [{ kind: 'image', key: 'image', label: '' }, { kind: 'text', key: 'imageAlt', label: '', max: 160 }])).toBe('imageAlt');
    expect(altKeyFor('image', [{ kind: 'image', key: 'image', label: '' }, { kind: 'text', key: 'alt', label: '', max: 160 }])).toBe('alt');
    expect(altKeyFor('cover', [{ kind: 'image', key: 'cover', label: '' }])).toBeNull();
  });
});

describe('a photo swapped in the page editor', () => {
  const fields = [{ kind: 'image', key: 'image', label: '' }, { kind: 'text', key: 'imageAlt', label: '', max: 160 }] as const;
  it('never keeps the old photo\u2019s description or crop', async () => {
    const { newPhoto } = await import('@/components/builder/Fields');
    expect(newPhoto('image', fields, '/a.jpg', '/b.jpg')).toEqual({ imageFocus: '', imageAlt: '' });
    // From the library: its own description comes along.
    expect(newPhoto('image', fields, '/a.jpg', '/b.jpg', 'A white jar')).toEqual({ imageFocus: '', imageAlt: 'A white jar' });
    // The same photo again keeps what was written about it.
    expect(newPhoto('image', fields, '/a.jpg', '/a.jpg')).toEqual({ imageFocus: '' });
    expect(newPhoto('cover', [{ kind: 'image', key: 'cover', label: '' }], '', '/b.jpg')).toEqual({ coverFocus: '' });
  });
});
