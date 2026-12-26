// A page's own search title (Page settings → Search title; migration 0114): the whole <title> and share title instead
// of "Page | Site", for the built-in pages that take search settings and for custom pages. Made-up sites only.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { role: 'admin' } }) }));
vi.mock('@/lib/indexnow', () => ({ pingIndexNow: async () => true }));

const store = await import('@/lib/builder/store');
const { pageMetadata } = await import('@/lib/page-meta');
const { validatePageShare, validatePageSettings, MAX_SEARCH_TITLE } = await import('@/lib/page-settings');
const { getPageInfo, builtInMetadata } = await import('@/lib/site-pages');
const { resultPreview, resultTitle } = await import('@/lib/search-preview');
const { setSiteKey, site } = await import('@/lib/site');
const settings = await import('@/app/api/admin/pages/[key]/settings/route');
const customPage = await import('@/app/[slug]/page');

const db = () => d1(sqlite);
const published = JSON.stringify({ version: 1, sections: [] });
beforeEach(() => {
  setSiteKey('testcandles');
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  sqlite.exec(`INSERT INTO site_pages (key, slug, title, description, published, published_at) VALUES ('c-gggggg', 'gift-guide', 'Gift guide', 'Ideas.', '${published}', CURRENT_TIMESTAMP)`);
});
const before0114 = () => sqlite.exec('ALTER TABLE site_pages DROP COLUMN search_title');
const patch = (key: string, body: object) =>
  settings.PATCH(new Request(`http://localhost/api/admin/pages/${key}/settings`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', origin: 'http://localhost' }, body: JSON.stringify(body) }), { params: Promise.resolve({ key }) });

describe('checked on save', () => {
  it('trims it, allows up to 80 characters, and keeps "left out" apart from "cleared"', () => {
    expect(validatePageShare({ description: '', shareImage: '', searchTitle: '  Left Hand Dev  |  Classroom apps ' })).toEqual({ ok: true, value: { description: '', shareImage: '', searchTitle: 'Left Hand Dev | Classroom apps' } });
    expect(validatePageShare({ description: '', shareImage: '', searchTitle: '' })).toEqual({ ok: true, value: { description: '', shareImage: '', searchTitle: '' } });
    expect(validatePageShare({ description: '', shareImage: '' })).toEqual({ ok: true, value: { description: '', shareImage: '' } });
    expect(MAX_SEARCH_TITLE).toBe(80);
    expect(validatePageShare({ description: '', shareImage: '', searchTitle: 'x'.repeat(80) }).ok).toBe(true);
    expect(validatePageShare({ description: '', shareImage: '', searchTitle: 'x'.repeat(81) })).toMatchObject({ ok: false, error: expect.stringMatching(/at most 80/) });
    // A real 72-character title fits whole.
    expect(validatePageShare({ description: '', shareImage: '', searchTitle: 'Left Hand Dev | Classroom apps for math, statistics and computer science' })).toMatchObject({ ok: true, value: { searchTitle: 'Left Hand Dev | Classroom apps for math, statistics and computer science' } });
    expect(validatePageShare({ description: '', shareImage: '', searchTitle: 5 })).toMatchObject({ ok: false });
    expect(validatePageSettings({ title: 'Gifts', slug: 'gifts', description: '', shareImage: '', searchTitle: 'Gift ideas | Test Candles' })).toMatchObject({ ok: true, value: { searchTitle: 'Gift ideas | Test Candles' } });
  });
});

describe('what search engines and shares get', () => {
  it('is the whole title, without the site name added, and the share title', () => {
    const m = pageMetadata({ title: 'About', searchTitle: 'About | Left Hand Dev', path: '/about' });
    expect(m.title).toEqual({ absolute: 'About | Left Hand Dev' });
    expect(m.openGraph).toMatchObject({ title: 'About | Left Hand Dev' });
    const none = pageMetadata({ title: 'About', searchTitle: '  ', path: '/about' });
    expect(none.title).toBe('About');
    expect(none.openGraph).toMatchObject({ title: `About | ${site().name}` });
    expect(pageMetadata({ path: '/' }).title).toBeUndefined();
  });

  it('the result preview in Page settings shows it', () => {
    expect(resultTitle('About', 'Test Candles', false, 'Our story')).toBe('Our story');
    expect(resultTitle('About', 'Test Candles', false, '')).toBe('About | Test Candles');
    expect(resultTitle('', 'Test Candles', true)).toBe('Test Candles');
    expect(resultPreview({ pageTitle: '', siteName: 'Test Candles', home: true, origin: 'https://x.example', path: '/', description: '', searchTitle: 'Test Candles | Soy candles poured by hand' }).title).toBe('Test Candles | Soy candles poured by hand');
  });
});

describe('Page settings', () => {
  it('a built-in page saves it, keeps it when left out, and clears it with ""', async () => {
    expect((await patch('home', { description: 'Soy candles.', shareImage: '', searchTitle: 'Test Candles | Soy candles poured by hand' })).status).toBe(200);
    expect((await getPageInfo(db(), 'home'))?.searchTitle).toBe('Test Candles | Soy candles poured by hand');
    expect((await builtInMetadata(db(), 'home', undefined)).title).toEqual({ absolute: 'Test Candles | Soy candles poured by hand' });
    const kept = await patch('home', { description: 'Soy candles!', shareImage: '' });
    expect(((await kept.json()) as { data: { searchTitle: string } }).data.searchTitle).toBe('Test Candles | Soy candles poured by hand');
    expect(await store.getSearchTitle(db(), 'home')).toBe('Test Candles | Soy candles poured by hand');
    expect((await patch('home', { description: 'Soy candles!', shareImage: '', searchTitle: '' })).status).toBe(200);
    expect(await store.getSearchTitle(db(), 'home')).toBe('');
    expect((await builtInMetadata(db(), 'home', undefined)).title).toBeUndefined();
    // A page without search settings has none.
    expect((await getPageInfo(db(), 'cart'))?.searchTitle ?? '').toBe('');
  });

  it('a custom page saves it, and its address shows it', async () => {
    expect((await patch('c-gggggg', { title: 'Gift guide', slug: 'gift-guide', description: 'Ideas.', shareImage: '', searchTitle: 'Gift ideas for candle lovers' })).status).toBe(200);
    expect((await getPageInfo(db(), 'c-gggggg'))?.searchTitle).toBe('Gift ideas for candle lovers');
    const m = await customPage.generateMetadata({ params: Promise.resolve({ slug: 'gift-guide' }) });
    expect(m.title).toEqual({ absolute: 'Gift ideas for candle lovers' });
    expect(m.openGraph).toMatchObject({ title: 'Gift ideas for candle lovers' });
    expect((await patch('c-gggggg', { title: 'Gift guide', slug: 'gift-guide', description: 'Ideas.', shareImage: '', searchTitle: '' })).status).toBe(200);
    expect((await customPage.generateMetadata({ params: Promise.resolve({ slug: 'gift-guide' }) })).title).toBe('Gift guide');
  });

  it('the editor has the field, previews it, and sends it only when changed', () => {
    const src = readFileSync('components/site-sections/PageEditor.tsx', 'utf8');
    expect(src).toMatch(/id="ps-stitle"[\s\S]*?maxLength=\{MAX_SEARCH_TITLE\}/);
    expect(src).toMatch(/resultPreview\(\{[^\n]*description, searchTitle \}\)/);
    expect(src).toMatch(/searchTitle !== \(info\.searchTitle \?\? ''\) \? \{ searchTitle \} : \{\}/);
  });
});

describe('before migration 0114 reaches the database', () => {
  it('reads as none and saves everything else; setting one says a site update is needed, and nothing is saved', async () => {
    before0114();
    expect(await store.getSearchTitle(db(), 'home')).toBe('');
    expect((await getPageInfo(db(), 'home'))?.searchTitle).toBe('');
    expect((await builtInMetadata(db(), 'home', undefined)).title).toBeUndefined();
    expect((await patch('home', { description: 'Soy candles.', shareImage: '' })).status).toBe(200);
    expect((await patch('home', { description: 'Soy candles.', shareImage: '', searchTitle: '' })).status).toBe(200);
    const res = await patch('home', { description: 'Changed.', shareImage: '', searchTitle: 'Test Candles | Soy candles' });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toMatch(/site update/);
    expect((await store.getPageShare(db(), 'home')).description).toBe('Soy candles.');
    const custom = await patch('c-gggggg', { title: 'Renamed', slug: 'gift-guide', description: 'Ideas.', shareImage: '', searchTitle: 'x' });
    expect(custom.status).toBe(409);
    expect((await store.getCustomPage(db(), 'c-gggggg'))?.title).toBe('Gift guide');
    await expect(store.setSearchTitle(db(), 'home', 'x')).rejects.toBeInstanceOf(store.SearchTitleNotReady);
    await expect(store.setSearchTitle(db(), 'home', '')).resolves.toBeUndefined();
    expect((await customPage.generateMetadata({ params: Promise.resolve({ slug: 'gift-guide' }) })).title).toBe('Gift guide');
  });
});
