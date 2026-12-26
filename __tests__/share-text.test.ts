// A page's own share text (Page settings → Share title, Share text; migration 0117): what a link preview shows (og:title,
// og:description, and the twitter: tags Next.js fills in from them) instead of the search title and search description.
// Made-up sites only.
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
const { pageMetadata, siteDescription } = await import('@/lib/page-meta');
const { validatePageShare, validatePageSettings, MAX_SHARE_TITLE, MAX_DESCRIPTION } = await import('@/lib/page-settings');
const { getPageInfo, builtInMetadata } = await import('@/lib/site-pages');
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
const before0117 = () => {
  sqlite.exec('ALTER TABLE site_pages DROP COLUMN share_title');
  sqlite.exec('ALTER TABLE site_pages DROP COLUMN share_description');
};
const patch = (key: string, body: object) =>
  settings.PATCH(new Request(`http://localhost/api/admin/pages/${key}/settings`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', origin: 'http://localhost' }, body: JSON.stringify(body) }), { params: Promise.resolve({ key }) });
const og = (m: { openGraph?: unknown }) => m.openGraph as { title?: string; description?: string };

// A share title as long as a real one (71 characters), and share text near the cap.
const LONG_TITLE = 'Test Candles: soy candles poured by hand, small batches, shipped weekly';
const SHARE_TEXT = 'Twenty scents, poured by hand in small batches. Candles for the kitchen, the porch and the long winter, and a few gifts.';

describe('checked on save', () => {
  it('trims both, allows up to 80 and 200 characters, and keeps "left out" apart from "cleared"', () => {
    expect(LONG_TITLE.length).toBe(71);
    expect(validatePageShare({ description: '', shareImage: '', shareTitle: '  Soy  candles ', shareDescription: ' Poured\n by hand. ' })).toEqual({
      ok: true,
      value: { description: '', shareImage: '', shareTitle: 'Soy candles', shareDescription: 'Poured by hand.' },
    });
    expect(validatePageShare({ description: '', shareImage: '', shareTitle: '', shareDescription: '' })).toEqual({ ok: true, value: { description: '', shareImage: '', shareTitle: '', shareDescription: '' } });
    expect(validatePageShare({ description: '', shareImage: '' })).toEqual({ ok: true, value: { description: '', shareImage: '' } });
    expect(MAX_SHARE_TITLE).toBe(80);
    expect(validatePageShare({ description: '', shareImage: '', shareTitle: LONG_TITLE })).toMatchObject({ ok: true, value: { shareTitle: LONG_TITLE } });
    expect(validatePageShare({ description: '', shareImage: '', shareTitle: 'x'.repeat(80) }).ok).toBe(true);
    expect(validatePageShare({ description: '', shareImage: '', shareTitle: 'x'.repeat(81) })).toMatchObject({ ok: false, error: expect.stringMatching(/share title can be at most 80/) });
    expect(validatePageShare({ description: '', shareImage: '', shareDescription: 'x'.repeat(MAX_DESCRIPTION) }).ok).toBe(true);
    expect(validatePageShare({ description: '', shareImage: '', shareDescription: 'x'.repeat(MAX_DESCRIPTION + 1) })).toMatchObject({ ok: false, error: expect.stringMatching(/share text can be at most 200/) });
    expect(validatePageShare({ description: '', shareImage: '', shareTitle: 5 })).toMatchObject({ ok: false, error: 'Invalid share title.' });
    expect(validatePageShare({ description: '', shareImage: '', shareDescription: [] })).toMatchObject({ ok: false, error: 'Invalid share text.' });
    expect(validatePageSettings({ title: 'Gifts', slug: 'gifts', description: '', shareImage: '', shareTitle: 'Gift ideas', shareDescription: 'For everyone.' })).toMatchObject({ ok: true, value: { shareTitle: 'Gift ideas', shareDescription: 'For everyone.' } });
  });
});

describe('what a link preview gets', () => {
  it('its own title and text first, then the search title and description, then the usual ones', () => {
    const both = pageMetadata({ title: 'About', searchTitle: 'About | Test Candles', description: 'Who pours them.', shareTitle: LONG_TITLE, shareDescription: SHARE_TEXT, path: '/about' });
    expect(og(both)).toMatchObject({ title: LONG_TITLE, description: SHARE_TEXT });
    // Search engines still get the search title and description.
    expect(both.title).toEqual({ absolute: 'About | Test Candles' });
    expect(both.description).toBe('Who pours them.');
    // Each on its own.
    expect(og(pageMetadata({ title: 'About', searchTitle: 'About | Test Candles', description: 'Who pours them.', shareTitle: LONG_TITLE, path: '/about' }))).toMatchObject({ title: LONG_TITLE, description: 'Who pours them.' });
    expect(og(pageMetadata({ title: 'About', searchTitle: 'About | Test Candles', description: 'Who pours them.', shareDescription: SHARE_TEXT, path: '/about' }))).toMatchObject({ title: 'About | Test Candles', description: SHARE_TEXT });
    // Neither, and blanks count as neither.
    expect(og(pageMetadata({ title: 'About', searchTitle: 'About | Test Candles', description: 'Who pours them.', shareTitle: '  ', shareDescription: ' ', path: '/about' }))).toMatchObject({ title: 'About | Test Candles', description: 'Who pours them.' });
    expect(og(pageMetadata({ title: 'About', path: '/about' }))).toMatchObject({ title: `About | ${site().name}`, description: siteDescription() });
    expect(og(pageMetadata({ path: '/' }))).toMatchObject({ title: site().name, description: siteDescription() });
    expect(og(pageMetadata({ path: '/', shareDescription: SHARE_TEXT }))).toMatchObject({ title: site().name, description: SHARE_TEXT });
  });
});

describe('Page settings', () => {
  it('a built-in page saves both, keeps each when left out, and clears each with ""', async () => {
    expect((await patch('home', { description: 'Soy candles.', shareImage: '', shareTitle: LONG_TITLE, shareDescription: SHARE_TEXT })).status).toBe(200);
    expect(await getPageInfo(db(), 'home')).toMatchObject({ shareTitle: LONG_TITLE, shareDescription: SHARE_TEXT });
    expect(og(await builtInMetadata(db(), 'home', undefined))).toMatchObject({ title: LONG_TITLE, description: SHARE_TEXT });
    // Left out: kept, and the response says what is saved.
    const kept = await patch('home', { description: 'Soy candles!', shareImage: '' });
    expect(((await kept.json()) as { data: object }).data).toMatchObject({ shareTitle: LONG_TITLE, shareDescription: SHARE_TEXT });
    expect(await store.getShareText(db(), 'home')).toEqual({ title: LONG_TITLE, description: SHARE_TEXT });
    // One cleared, the other kept.
    expect((await patch('home', { description: 'Soy candles!', shareImage: '', shareTitle: '' })).status).toBe(200);
    expect(await store.getShareText(db(), 'home')).toEqual({ title: '', description: SHARE_TEXT });
    expect((await patch('home', { description: 'Soy candles!', shareImage: '', shareDescription: '' })).status).toBe(200);
    expect(await store.getShareText(db(), 'home')).toEqual({ title: '', description: '' });
    expect(og(await builtInMetadata(db(), 'home', undefined))).toMatchObject({ title: site().name, description: 'Soy candles!' });
    // The search title is saved apart and stays.
    expect((await patch('home', { description: 'Soy candles!', shareImage: '', searchTitle: 'Test Candles | Soy candles', shareTitle: 'Come smell these' })).status).toBe(200);
    expect(await store.getSearchTitle(db(), 'home')).toBe('Test Candles | Soy candles');
    const m = await builtInMetadata(db(), 'home', undefined);
    expect(m.title).toEqual({ absolute: 'Test Candles | Soy candles' });
    expect(og(m).title).toBe('Come smell these');
    // A page without search settings has none.
    expect(await getPageInfo(db(), 'cart')).toMatchObject({ shareTitle: '', shareDescription: '' });
  });

  it('a custom page saves both, and its address shows them', async () => {
    expect((await patch('c-gggggg', { title: 'Gift guide', slug: 'gift-guide', description: 'Ideas.', shareImage: '', shareTitle: 'Gifts that smell good', shareDescription: SHARE_TEXT })).status).toBe(200);
    expect(await getPageInfo(db(), 'c-gggggg')).toMatchObject({ shareTitle: 'Gifts that smell good', shareDescription: SHARE_TEXT });
    const m = await customPage.generateMetadata({ params: Promise.resolve({ slug: 'gift-guide' }) });
    expect(og(m)).toMatchObject({ title: 'Gifts that smell good', description: SHARE_TEXT });
    expect(m.title).toBe('Gift guide');
    expect(m.description).toBe('Ideas.');
    expect((await patch('c-gggggg', { title: 'Gift guide', slug: 'gift-guide', description: 'Ideas.', shareImage: '', shareTitle: '', shareDescription: '' })).status).toBe(200);
    expect(og(await customPage.generateMetadata({ params: Promise.resolve({ slug: 'gift-guide' }) }))).toMatchObject({ title: `Gift guide | ${site().name}`, description: 'Ideas.' });
  });

  it('the editor has both fields, shows what is used without them, and sends each only when changed', () => {
    const src = readFileSync('components/site-sections/PageEditor.tsx', 'utf8');
    expect(src).toMatch(/id="ps-sharetitle"[\s\S]*?maxLength=\{MAX_SHARE_TITLE\}[\s\S]*?placeholder=\{resultTitle\(title, siteName, info\.key === 'home', searchTitle\)\}/);
    expect(src).toMatch(/id="ps-sharedesc"[\s\S]*?maxLength=\{MAX_DESCRIPTION\}[\s\S]*?placeholder=\{description\}/);
    expect(src).toMatch(/shareTitle !== \(info\.shareTitle \?\? ''\) \? \{ shareTitle \} : \{\}/);
    expect(src).toMatch(/shareDescription !== \(info\.shareDescription \?\? ''\) \? \{ shareDescription \} : \{\}/);
  });
});

describe('before migration 0117 reaches the database', () => {
  it('reads as none and saves everything else, the search title too; setting one says a site update is needed, and nothing is saved', async () => {
    before0117();
    expect(await store.getShareText(db(), 'home')).toEqual({ title: '', description: '' });
    expect(await getPageInfo(db(), 'home')).toMatchObject({ shareTitle: '', shareDescription: '' });
    expect(og(await builtInMetadata(db(), 'home', undefined))).toMatchObject({ title: site().name });
    expect((await patch('home', { description: 'Soy candles.', shareImage: '', searchTitle: 'Test Candles | Soy candles' })).status).toBe(200);
    expect(await store.getSearchTitle(db(), 'home')).toBe('Test Candles | Soy candles');
    expect((await patch('home', { description: 'Soy candles.', shareImage: '', shareTitle: '', shareDescription: '' })).status).toBe(200);
    for (const body of [{ shareTitle: 'Come smell these' }, { shareDescription: SHARE_TEXT }]) {
      const res = await patch('home', { description: 'Changed.', shareImage: '', searchTitle: 'Changed', ...body });
      expect(res.status).toBe(409);
      expect(((await res.json()) as { error: string }).error).toMatch(/site update/);
    }
    expect((await store.getPageShare(db(), 'home')).description).toBe('Soy candles.');
    expect(await store.getSearchTitle(db(), 'home')).toBe('Test Candles | Soy candles');
    const custom = await patch('c-gggggg', { title: 'Renamed', slug: 'gift-guide', description: 'Ideas.', shareImage: '', shareTitle: 'x' });
    expect(custom.status).toBe(409);
    expect((await store.getCustomPage(db(), 'c-gggggg'))?.title).toBe('Gift guide');
    await expect(store.setShareText(db(), 'home', { title: 'x' })).rejects.toBeInstanceOf(store.ShareTextNotReady);
    await expect(store.setShareText(db(), 'home', { description: 'x' })).rejects.toBeInstanceOf(store.ShareTextNotReady);
    await expect(store.setShareText(db(), 'home', { title: '', description: '' })).resolves.toBeUndefined();
    expect(og(await customPage.generateMetadata({ params: Promise.resolve({ slug: 'gift-guide' }) }))).toMatchObject({ title: `Gift guide | ${site().name}`, description: 'Ideas.' });
  });

  it('before 0114 as well: both read as none, and other settings still save', async () => {
    before0117();
    sqlite.exec('ALTER TABLE site_pages DROP COLUMN search_title');
    expect(await getPageInfo(db(), 'home')).toMatchObject({ searchTitle: '', shareTitle: '', shareDescription: '' });
    expect((await patch('home', { description: 'Soy candles.', shareImage: '', searchTitle: '', shareTitle: '', shareDescription: '' })).status).toBe(200);
    expect((await store.getPageShare(db(), 'home')).description).toBe('Soy candles.');
    expect((await patch('home', { description: 'Changed.', shareImage: '', shareDescription: 'x' })).status).toBe(409);
    expect((await patch('home', { description: 'Changed.', shareImage: '', searchTitle: 'x' })).status).toBe(409);
    expect((await store.getPageShare(db(), 'home')).description).toBe('Soy candles.');
  });
});
