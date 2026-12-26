// SEO gaps, items 1 and 2 (owner, 2026-12-12; docs/research/seo-gaps-spec.md): search phrases and the town in
// Get started with a Checks tip on Home, areaServed without an address, the search result preview in Page
// settings, and "Hide this page from search" (noindex + out of the sitemap; migration 0100). Made-up sites only.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { role: 'admin' } }) }));
const pings = vi.hoisted(() => ({ calls: [] as string[][] }));
vi.mock('@/lib/indexnow', () => ({ pingIndexNow: async (_db: unknown, paths: string[]) => (pings.calls.push(paths), true) }));

const { words, hasPhrase, areaName, searchTerms, usesAnyTerm } = await import('@/lib/search-phrases');
const { cleanProfile, EMPTY_PROFILE, PHRASES_MAX, PHRASE_MAX, profileProgress } = await import('@/lib/site-profile');
const { pageChecks } = await import('@/components/site-sections/checks');
const { newSection } = await import('@/lib/builder/ops');
const { SECTION_DEFS } = await import('@/components/site-sections/defs');
const { businessJsonLd } = await import('@/lib/structured-data');
const { cutText, resultAddress, resultPreview, resultTitle, TITLE_CUT, DESCRIPTION_CUT } = await import('@/lib/search-preview');
const { sitemapPaths } = await import('@/lib/sitemap');
const store = await import('@/lib/builder/store');
const { pageMetadata } = await import('@/lib/page-meta');
const { validatePageShare, validatePageSettings } = await import('@/lib/page-settings');
const { getPageInfo } = await import('@/lib/site-pages');
const { setSiteKey } = await import('@/lib/site');
const settings = await import('@/app/api/admin/pages/[key]/settings/route');
const profileRoute = await import('@/app/api/admin/profile/route');
const { getChecklist } = await import('@/lib/site-profile-checklist');
const exportPages = await import('@/app/api/admin/export/pages/route');
const pageRoute = await import('@/app/api/admin/pages/[key]/route');
const sharedRoute = await import('@/app/api/admin/shared/route');
const oneShared = await import('@/app/api/admin/shared/[id]/route');
const sh = await import('@/lib/builder/shared');

import type { PageDoc, Section } from '@/lib/builder/types';

const db = () => d1(sqlite);
beforeEach(() => {
  setSiteKey('testcandles');
  pings.calls = [];
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
});
/** A database the code reaches before migration 0100. */
const before0100 = () => sqlite.exec('ALTER TABLE site_pages DROP COLUMN noindex');

const isImage = (u: string) => u.startsWith('/api/images/');
const page = (...sections: Section[]): PageDoc => ({ version: 1, sections });
const hero = (title: string) => {
  const s = newSection(SECTION_DEFS.hero);
  s.content.title = title;
  s.content.image = '';
  return s;
};
const meta = (description: string, more: object = {}) => ({ description, shareImage: '/api/images/x.webp', openSettings: () => {}, ...more });
const business = (phrases: string[], area: string) => ({ profile: { hours: [{ days: 'Monday', time: '9 am – 5 pm' }], address: '1 Wax Lane, Chico, CA 95926' }, search: { phrases, area } });
const tip = (doc: PageDoc, m: ReturnType<typeof meta> | undefined, b: ReturnType<typeof business>, now?: string) => pageChecks(doc, m, b, undefined, now).find((c) => c.id === 'phrases');

describe('matching a phrase', () => {
  it('is whole words, any case, in order, with no stemming', () => {
    expect(words('Soy Candles, hand-poured in Chico!')).toEqual(['soy', 'candles', 'hand', 'poured', 'in', 'chico']);
    expect(hasPhrase('Hand poured SOY CANDLES from Chico', 'soy candles')).toBe(true);
    expect(hasPhrase('Soy candles', 'soy candle')).toBe(false);
    expect(hasPhrase('Candlesticks and more', 'candles')).toBe(false);
    expect(hasPhrase('candles soy', 'soy candles')).toBe(false);
    expect(hasPhrase('Kate’s café', "kate's cafe")).toBe(true);
    expect(hasPhrase('anything', '  ')).toBe(false);
    // Regex characters are only words to it.
    expect(hasPhrase('a.b', '.*')).toBe(false);
  });

  it('takes the town from the area, and leaves out empty terms', () => {
    expect(areaName('Chico, CA')).toBe('Chico');
    expect(areaName('Butte County')).toBe('Butte County');
    expect(searchTerms(['soy candles', '  ', '—'], 'Chico, CA')).toEqual(['soy candles', 'Chico']);
    expect(searchTerms([], '')).toEqual([]);
    expect(usesAnyTerm(['Candles made in Chico'], ['soy candles', 'Chico'])).toBe(true);
    expect(usesAnyTerm(['', 'Candles'], ['soy candles', 'Chico'])).toBe(false);
  });
});

describe('the phrases in Get started', () => {
  it('are trimmed, squeezed, cut, de-duplicated and capped; older answers have none', () => {
    const p = cleanProfile({ phrases: ['  soy   candles Chico ', 'Soy candles chico', '', 7, 'x'.repeat(200), 'wax melts', 'one too many'] }, isImage);
    expect(p.phrases).toEqual(['soy candles Chico', 'x'.repeat(PHRASE_MAX), 'wax melts']);
    expect(p.phrases).toHaveLength(PHRASES_MAX);
    expect(cleanProfile({ name: 'Old answers' }, isImage).phrases).toEqual([]);
    expect(cleanProfile({ phrases: 'not a list' }, isImage).phrases).toEqual([]);
    expect(EMPTY_PROFILE.phrases).toEqual([]);
    // Repeats past the limit are never kept.
    expect(cleanProfile({ phrases: ['a', 'b', 'c', ...Array.from({ length: 500 }, (_, i) => `x${i}`)] }, isImage).phrases).toEqual(['a', 'b', 'c']);
    // Not one of the counted questions: the board's "x of 12" stays as it was.
    expect(profileProgress(cleanProfile({ phrases: ['soy candles'] }, isImage)).total).toBe(12);
  });

  it('lose control, zero-width and bidi characters, as does the town', () => {
    const c = (...codes: number[]) => String.fromCharCode(...codes);
    const p = cleanProfile(
      {
        area: `Chi${c(0x200b)}co,${c(0x202e)} CA${c(0x0007)}`,
        phrases: [`soy${c(0x0000)}candles${c(0x2028)}Chico`, `${c(0x200d)}${c(0xfeff)}`, `wax${c(0x0085)}melts${c(0x2066)}`, `soy candles chico${c(0x200c)}`],
      },
      isImage
    );
    expect(p.area).toBe('Chico, CA');
    expect(p.phrases).toEqual(['soy candles Chico', 'wax melts']);
  });

  it('survive a save through the Get started route', async () => {
    const req = new Request('http://localhost/api/admin/profile', { method: 'PUT', headers: { 'Content-Type': 'application/json', origin: 'http://localhost' }, body: JSON.stringify({ profile: { name: 'Test Candle Co', area: 'Chico, CA', phrases: ['soy candles Chico', '', 'candle classes'] } }) });
    expect((await profileRoute.PUT(req)).status).toBe(200);
    const got = (await (await profileRoute.GET()).json()) as { data: { profile: { area: string; phrases: string[] } } };
    expect(got.data.profile).toMatchObject({ area: 'Chico, CA', phrases: ['soy candles Chico', 'candle classes'] });
  });
});

describe('the Checks tip on Home', () => {
  const b = business(['soy candles'], 'Chico, CA');

  it('comes when neither the heading nor the description uses a phrase or the town, as a tip that opens Page settings', () => {
    let opened = 0;
    const t = tip(page(hero('Welcome')), { ...meta('Hand-made gifts.'), openSettings: () => opened++ }, b);
    expect(t?.level).toBe('tip');
    expect(t?.text).toMatch(/main heading and search description don’t use your search phrases or your town/);
    t?.fix?.run();
    expect(opened).toBe(1);
    // Never a "fix": Publish doesn't ask about it.
    expect(pageChecks(page(hero('Welcome')), meta(''), b).filter((c) => c.level === 'fix')).toEqual([]);
  });

  it('is gone when the heading or the description has one, by whole words only', () => {
    expect(tip(page(hero('Soy candles, poured by hand')), meta('Gifts.'), b)).toBeUndefined();
    expect(tip(page(hero('Welcome')), meta('Poured in Chico every week.'), b)).toBeUndefined();
    expect(tip(page(hero('Welcome')), meta('Soy candle of the month'), b)).toBeDefined();
    expect(tip(page(hero('Welcome')), meta('Chicory coffee candles'), b)).toBeDefined();
  });

  it('says only what was answered, and nothing when there is nothing to look for', () => {
    expect(tip(page(hero('Welcome')), meta('Gifts.'), business(['soy candles'], ''))?.text).toMatch(/use your search phrases \(/);
    expect(tip(page(hero('Welcome')), meta('Gifts.'), business([], 'Chico, CA'))?.text).toMatch(/use your town or area \(/);
    expect(tip(page(hero('Welcome')), meta('Gifts.'), business([], ''))).toBeUndefined();
    expect(pageChecks(page(hero('Welcome')), meta('Gifts.'), { profile: null }).find((c) => c.id === 'phrases')).toBeUndefined();
  });

  it('reads the heading visitors see: the first one, and only while its section is showing', () => {
    const later = hero('Soy candles');
    expect(tip(page(hero('Welcome'), later), meta('Gifts.'), b)).toBeDefined();
    const dated = { ...hero('Soy candles'), show: { from: '2026-01-01T00:00', until: '2026-01-02T00:00' } } as Section;
    expect(tip(page(dated), meta('Gifts.'), b, '2026-06-01T12:00')).toBeDefined();
    expect(tip(page(dated), meta('Gifts.'), b, '2026-01-01T12:00')).toBeUndefined();
  });

  it('judges only the description when a page part owns the heading', () => {
    const menu = newSection(SECTION_DEFS.menuHero);
    const t = tip(page(menu, hero('Soy candles')), meta('Gifts.'), b);
    expect(t?.text).toMatch(/^The search description doesn’t use/);
    expect(tip(page(menu), meta('Soy candles for gifts.'), b)).toBeUndefined();
  });

  it('warns when Home is hidden from search, and only on Home', () => {
    const doc = page(hero('Soy candles'));
    expect(pageChecks(doc, meta('Soy candles.', { noindex: true }), b).find((c) => c.id === 'hidden')?.level).toBe('tip');
    expect(pageChecks(doc, meta('Soy candles.', { noindex: true })).find((c) => c.id === 'hidden')).toBeUndefined();
    expect(pageChecks(doc, meta('Soy candles.', { noindex: false }), b).find((c) => c.id === 'hidden')).toBeUndefined();
  });
});

describe('areaServed in the business structured data', () => {
  const base = { name: 'Test Candle Co', description: 'Candles', origin: 'https://testcandles.example', kind: 'shops' as const, logo: null, image: null, sameAs: [], section: null };
  const facts = (address: string, area: string) => ({ tagline: '', phone: '', address, hours: [], logo: '', photos: [], area });

  it('names the area only when there is no street address', () => {
    const noAddress = businessJsonLd({ ...base, profile: facts('', '  Chico,   CA ') });
    expect(noAddress).toMatchObject({ '@type': 'Organization', areaServed: 'Chico, CA' });
    const withAddress = businessJsonLd({ ...base, profile: facts('1 Wax Lane, Chico, CA 95926', 'Chico, CA') });
    expect(withAddress.address).toBeDefined();
    expect(withAddress.areaServed).toBeUndefined();
    expect(businessJsonLd({ ...base, profile: facts('', '') }).areaServed).toBeUndefined();
  });
});

describe('the search result preview', () => {
  it('cuts the title at about 60 characters and the description at 160, never past them', () => {
    expect(cutText('x'.repeat(TITLE_CUT), TITLE_CUT)).toBe('x'.repeat(TITLE_CUT));
    expect(cutText('x'.repeat(TITLE_CUT + 1), TITLE_CUT)).toBe(`${'x'.repeat(TITLE_CUT - 1)}…`);
    const long = 'Soy candles poured by hand in small batches in Chico, with workshops on Saturdays for beginners';
    const t = cutText(long, TITLE_CUT);
    expect(t.length).toBeLessThanOrEqual(TITLE_CUT);
    expect(t).toBe('Soy candles poured by hand in small batches in Chico, with…');
    expect(cutText('y'.repeat(DESCRIPTION_CUT), DESCRIPTION_CUT)).toHaveLength(DESCRIPTION_CUT);
    expect(cutText('y'.repeat(DESCRIPTION_CUT + 1), DESCRIPTION_CUT)).toBe(`${'y'.repeat(DESCRIPTION_CUT - 1)}…`);
  });

  it('writes the title as the browser does, the address as results do, and says when Google picks the text', () => {
    expect(resultTitle('Gift guide', 'Test Candle Co', false)).toBe('Gift guide | Test Candle Co');
    expect(resultTitle('Home', 'Test Candle Co', true)).toBe('Test Candle Co');
    expect(resultAddress('https://www.testcandles.example', '/gift-guide')).toBe('testcandles.example › gift-guide');
    expect(resultAddress('https://testcandles.example', '/')).toBe('testcandles.example');
    const r = resultPreview({ pageTitle: 'Gift guide', siteName: 'Test Candle Co', home: false, origin: 'https://testcandles.example', path: '/gift-guide', description: '  ' });
    expect(r).toEqual({ title: 'Gift guide | Test Candle Co', address: 'testcandles.example › gift-guide', description: null });
  });
});

describe('Hide this page from search', () => {
  const published = '{"version":1,"sections":[]}';
  const addPage = (key: string, slug: string, noindex = 0) =>
    sqlite.exec(`INSERT INTO site_pages (key, slug, title, published, published_at, noindex) VALUES ('${key}', '${slug}', 'T', '${published}', CURRENT_TIMESTAMP, ${noindex})`);

  it('says noindex (and still follow) only on a hidden page', () => {
    expect(pageMetadata({ title: 'Secret sale', noindex: true, path: '/secret-sale' }).robots).toEqual({ index: false, follow: true });
    expect('robots' in pageMetadata({ title: 'Gift guide', path: '/gift-guide' })).toBe(false);
    expect('robots' in pageMetadata({ title: 'Gift guide', noindex: false, path: '/gift-guide' })).toBe(false);
  });

  it('leaves hidden pages, built in or own, out of the sitemap', async () => {
    addPage('c-aaaaaa', 'gift-guide');
    addPage('c-bbbbbb', 'secret-sale', 1);
    await store.setPageShare(db(), 'maker', { description: '', shareImage: '', noindex: true });
    await store.setPageShare(db(), 'custom', { description: '', shareImage: '', noindex: true });
    const paths = await sitemapPaths(db(), { contactPath: '/contact' });
    expect(paths).toContain('/gift-guide');
    expect(paths).toContain('/');
    for (const p of ['/secret-sale', '/maker', '/contact', '/custom']) expect(paths, p).not.toContain(p);
    await store.setPageShare(db(), 'home', { description: '', shareImage: '', noindex: true });
    expect(await sitemapPaths(db())).not.toContain('/');
  });

  it('is saved for a built-in page and an own page, and kept when an older editor leaves it out', async () => {
    const patch = (key: string, body: object) =>
      settings.PATCH(new Request(`http://localhost/api/admin/pages/${key}/settings`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', origin: 'http://localhost' }, body: JSON.stringify(body) }), { params: Promise.resolve({ key }) });
    const res = await patch('home', { description: 'Soy candles from Chico.', shareImage: '', noindex: true });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { data: { noindex: boolean } }).data.noindex).toBe(true);
    expect((await store.getPageShare(db(), 'home')).noindex).toBe(true);
    expect((await getPageInfo(db(), 'home'))?.noindex).toBe(true);
    expect((await (await patch('home', { description: 'Soy candles.', shareImage: '' })).json()) as object).toMatchObject({ data: { noindex: true } });
    expect(await store.getPageShare(db(), 'home')).toEqual({ description: 'Soy candles.', shareImage: '', noindex: true });

    addPage('c-cccccc', 'gift-guide');
    expect((await patch('c-cccccc', { title: 'Gift guide', slug: 'gift-guide', description: '', shareImage: '', noindex: true })).status).toBe(200);
    expect((await store.getCustomPage(db(), 'c-cccccc'))?.noindex).toBe(true);
    expect((await store.getPublishedBySlug(db(), 'gift-guide'))?.noindex).toBe(true);
    expect((await patch('c-cccccc', { title: 'Gift guide', slug: 'gift-guide', description: '', shareImage: '' })).status).toBe(200);
    expect((await store.getCustomPage(db(), 'c-cccccc'))?.noindex).toBe(true);
    expect((await patch('c-cccccc', { title: 'Gift guide', slug: 'gift-guide', description: '', shareImage: '', noindex: false })).status).toBe(200);
    expect((await store.getCustomPage(db(), 'c-cccccc'))?.noindex).toBe(false);
    expect((await patch('home', { description: '', shareImage: '', noindex: 'yes' })).status).toBe(400);
  });

  it('is checked as a yes or no, and may be left out', () => {
    expect(validatePageShare({ description: 'x', shareImage: '' })).toEqual({ ok: true, value: { description: 'x', shareImage: '' } });
    expect(validatePageShare({ description: 'x', shareImage: '', noindex: true })).toMatchObject({ ok: true, value: { noindex: true } });
    expect(validatePageShare({ noindex: 1 }).ok).toBe(false);
    expect(validatePageSettings({ title: 'Gift guide', noindex: false })).toMatchObject({ ok: true, value: { noindex: false } });
  });

  it('turns the Home search step off while Home is hidden', async () => {
    const stored = { profile: cleanProfile({}, isImage), updatedAt: null, submittedAt: null };
    const find = async () => (await getChecklist(db(), stored)).find((s) => s.id === 'search')!.items.at(-1)!;
    expect((await find()).label).not.toMatch(/hidden/);
    await store.setPageShare(db(), 'home', { description: '', shareImage: '', noindex: true });
    expect(await find()).toMatchObject({ done: false, href: '/admin/pages/home' });
    expect((await find()).label).toMatch(/hidden from search/);
  });

  it('keeps hidden pages in the website copy', async () => {
    addPage('c-gggggg', 'secret-sale', 1);
    await store.setPageShare(db(), 'home', { description: '', shareImage: '', noindex: true });
    const { paths } = (await (await exportPages.GET()).json()) as { paths: string[] };
    expect(paths).toContain('/');
    expect(paths).toContain('/secret-sale');
  });

  it('fails closed when D1 can’t say which pages are hidden', async () => {
    addPage('c-hhhhhh', 'secret-sale', 1);
    const base = db();
    const flaky = {
      ...base,
      prepare: (sql: string) => (/noindex = 1/.test(sql) ? { all: async () => Promise.reject(new Error('D1_ERROR: Network connection lost')) } : base.prepare(sql)),
    };
    await expect(sitemapPaths(flaky)).rejects.toThrow(/Network connection lost/);
  });

  it('is never announced to IndexNow: on Publish, on a shared section’s Publish, or on a new address', async () => {
    const call = (method: string, url: string, body: unknown) => new Request(`http://localhost${url}`, { method, headers: { 'Content-Type': 'application/json', origin: 'http://localhost' }, body: JSON.stringify(body) });
    const ctx = (key: string) => ({ params: Promise.resolve({ key }) });
    const text = newSection(SECTION_DEFS.text);
    text.content.title = 'Gifts';
    addPage('c-iiiiii', 'gift-guide');
    addPage('c-jjjjjj', 'secret-sale', 1);
    expect((await pageRoute.POST(call('POST', '/api/admin/pages/c-iiiiii', { doc: page(text), revision: (await store.getPageState(db(), 'c-iiiiii')).editRevision }), ctx('c-iiiiii'))).status).toBe(200);
    expect((await pageRoute.POST(call('POST', '/api/admin/pages/c-jjjjjj', { doc: page(text), revision: (await store.getPageState(db(), 'c-jjjjjj')).editRevision }), ctx('c-jjjjjj'))).status).toBe(200);
    expect(pings.calls).toEqual([['/gift-guide']]);

    // A shared section on both pages: only the shown one is announced.
    const made = (await (await sharedRoute.POST(call('POST', '/api/admin/shared', { name: 'Hours', type: 'text', body: sh.bodyOf(text) }))).json()) as { data: { id: string } };
    const id = made.data.id;
    const linked = { id: 'shared-1', type: 'text', shared: id, content: {}, layout: {} } as unknown as Section;
    for (const k of ['c-iiiiii', 'c-jjjjjj']) expect((await pageRoute.POST(call('POST', `/api/admin/pages/${k}`, { doc: page(linked), revision: (await store.getPageState(db(), k)).editRevision }), ctx(k))).status).toBe(200);
    pings.calls = [];
    expect((await oneShared.POST(call('POST', `/api/admin/shared/${id}`, {}), { params: Promise.resolve({ id }) })).status).toBe(200);
    expect(pings.calls).toEqual([['/gift-guide']]);

    // Moving a hidden page to a new address, or hiding it while it moves: no ping.
    pings.calls = [];
    const patch = (key: string, body: object) => settings.PATCH(call('PATCH', `/api/admin/pages/${key}/settings`, body), ctx(key));
    expect((await patch('c-jjjjjj', { title: 'Sale', slug: 'secret-sale-2', description: '', shareImage: '' })).status).toBe(200);
    expect((await patch('c-iiiiii', { title: 'Gifts', slug: 'gifts', description: '', shareImage: '', noindex: true })).status).toBe(200);
    expect(pings.calls).toEqual([]);
    expect((await patch('c-iiiiii', { title: 'Gifts', slug: 'gift-ideas', description: '', shareImage: '', noindex: false })).status).toBe(200);
    expect(pings.calls).toEqual([['/gifts', '/gift-ideas']]);
  });

  describe('before migration 0100 reaches the database', () => {
    it('reads every page as not hidden, keeping its description, address and place in the sitemap', async () => {
      sqlite.exec(`INSERT INTO site_pages (key, slug, title, description, published, published_at) VALUES ('c-dddddd', 'gift-guide', 'Gift guide', 'Ideas.', '${published}', CURRENT_TIMESTAMP)`);
      sqlite.exec(`INSERT INTO site_pages (key, description, share_image) VALUES ('home', 'Soy candles.', '/api/images/a.webp')`);
      before0100();
      expect(await store.getPageShare(db(), 'home')).toEqual({ description: 'Soy candles.', shareImage: '/api/images/a.webp', noindex: false });
      expect(await store.getCustomPage(db(), 'c-dddddd')).toMatchObject({ description: 'Ideas.', noindex: false });
      expect((await store.listCustomPages(db())).map((p) => p.slug)).toEqual(['gift-guide']);
      expect(await store.getPublishedBySlug(db(), 'gift-guide')).toMatchObject({ description: 'Ideas.', noindex: false });
      expect(await sitemapPaths(db())).toContain('/gift-guide');
    });

    it('saves everything else, and says a site update is needed to hide a page', async () => {
      sqlite.exec(`INSERT INTO site_pages (key, slug, title, published, published_at) VALUES ('c-eeeeee', 'gift-guide', 'Gift guide', '${published}', CURRENT_TIMESTAMP)`);
      before0100();
      await store.setPageShare(db(), 'home', { description: 'Soy candles.', shareImage: '', noindex: false });
      expect((await store.getPageShare(db(), 'home')).description).toBe('Soy candles.');
      await expect(store.setPageShare(db(), 'home', { description: 'x', shareImage: '', noindex: true })).rejects.toBeInstanceOf(store.NoindexNotReady);
      await store.setCustomPageMeta(db(), 'c-eeeeee', { slug: 'gift-guide', title: 'Gifts', description: '', shareImage: '', noindex: false });
      expect((await store.getCustomPage(db(), 'c-eeeeee'))?.title).toBe('Gifts');
      const res = await settings.PATCH(
        new Request('http://localhost/api/admin/pages/home/settings', { method: 'PATCH', headers: { 'Content-Type': 'application/json', origin: 'http://localhost' }, body: JSON.stringify({ description: '', shareImage: '', noindex: true }) }),
        { params: Promise.resolve({ key: 'home' }) }
      );
      expect(res.status).toBe(409);
      expect(((await res.json()) as { error: string }).error).toMatch(/site update/);
    });
  });
});
