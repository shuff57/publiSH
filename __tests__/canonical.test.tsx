// A page's canonical address (lib/canonical.ts): the site's public address plus the page's path, only while the site is
// open to search (the same rule as robots.txt and the sitemap), and never on a page hidden from search on its own.
// Made-up sites only.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));

const { pageMetadata } = await import('@/lib/page-meta');
const { canonicalAlternates, canonicalOn } = await import('@/lib/canonical');
const { builtInMetadata } = await import('@/lib/site-pages');
const { setSiteKey } = await import('@/lib/site');
const { LEGAL } = await import('@/lib/legal');
const accessibility = await import('@/app/accessibility/page');
const privacy = await import('@/app/privacy/page');
const terms = await import('@/app/terms/page');
const slugRoute = await import('@/app/[slug]/page');

const ORIGIN = () => LEGAL.siteUrl.replace(/\/$/, '');
const live = (on: boolean) => {
  process.env.SHOP_ENV = on ? 'production' : 'staging';
  sqlite.exec(`UPDATE shop_settings SET live = ${on ? 1 : 0}`);
};

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  setSiteKey('testclub');
});
afterEach(() => {
  delete process.env.SHOP_ENV;
  delete process.env.PREVIEW;
  setSiteKey(undefined);
});

describe('a built page', () => {
  it('names its canonical address when asked, and never when hidden from search on its own', () => {
    expect(pageMetadata({ title: 'About', path: '/about', canonical: true }).alternates).toEqual({ canonical: `${ORIGIN()}/about` });
    expect(pageMetadata({ path: '/', canonical: true }).alternates).toEqual({ canonical: `${ORIGIN()}/` });
    expect('alternates' in pageMetadata({ title: 'About', path: '/about' })).toBe(false);
    expect('alternates' in pageMetadata({ title: 'About', path: '/about', canonical: false })).toBe(false);
    // A page hidden from search (noindex) carries none: a canonical beside noindex sends a mixed message.
    expect('alternates' in pageMetadata({ title: 'Sale', path: '/sale', canonical: true, noindex: true })).toBe(false);
    // og:url is the same address as the canonical.
    const m = pageMetadata({ title: 'About', path: '/about', canonical: true });
    expect((m.openGraph as { url?: string }).url).toBe((m.alternates as { canonical: string }).canonical);
  });
});

describe('only while the site is open to search', () => {
  it('live in production: yes; staging, an open preview, or the Go Live switch off: no', async () => {
    live(true);
    expect(await canonicalOn(d1(sqlite))).toBe(true);
    process.env.PREVIEW = 'open';
    expect(await canonicalOn(d1(sqlite))).toBe(false);
    delete process.env.PREVIEW;
    live(false);
    expect(await canonicalOn(d1(sqlite))).toBe(false);
    process.env.SHOP_ENV = 'production';
    expect(await canonicalOn(d1(sqlite))).toBe(false);
  });

  it('always gives robots.txt’s answer, a failed read included (the Go Live switch fails open)', async () => {
    const { openToSearch } = await import('@/lib/sitemap');
    const broken = { prepare: () => { throw new Error('d1 down'); } } as unknown as D1Database;
    for (const env of ['production', 'staging']) {
      process.env.SHOP_ENV = env;
      for (const db of [d1(sqlite), broken]) expect(await canonicalOn(db), env).toBe(await openToSearch(db));
    }
    process.env.SHOP_ENV = 'staging';
    expect(await canonicalAlternates('/about', broken)).toEqual({});
  });

  it('the built-in pages (home, contact) and the platform pages carry it when live, and not before', async () => {
    live(true);
    expect((await builtInMetadata(d1(sqlite), 'home')).alternates).toEqual({ canonical: `${ORIGIN()}/` });
    expect((await builtInMetadata(d1(sqlite), 'custom')).alternates).toEqual({ canonical: `${ORIGIN()}/custom` });
    expect((await accessibility.generateMetadata()).alternates).toEqual({ canonical: `${ORIGIN()}/accessibility` });
    expect((await privacy.generateMetadata()).alternates).toEqual({ canonical: `${ORIGIN()}/privacy` });
    expect((await terms.generateMetadata()).alternates).toEqual({ canonical: `${ORIGIN()}/terms` });
    live(false);
    expect('alternates' in (await builtInMetadata(d1(sqlite), 'home'))).toBe(false);
    expect(await accessibility.generateMetadata()).toEqual({ title: 'Accessibility' });
    expect(await terms.generateMetadata()).toEqual({ title: 'Terms' });
  });
});

describe('a page hidden from search on its own (Page settings)', () => {
  const published = '{"version":1,"sections":[]}';
  const meta = (slug: string) => slugRoute.generateMetadata({ params: Promise.resolve({ slug }) });

  it('says noindex and drops its canonical on a live site; the pages beside it keep theirs', async () => {
    live(true);
    sqlite.exec(`INSERT INTO site_pages (key, slug, title, published, published_at, noindex) VALUES ('c-aaaaaa', 'secret-sale', 'Secret sale', '${published}', CURRENT_TIMESTAMP, 1)`);
    sqlite.exec(`INSERT INTO site_pages (key, slug, title, published, published_at, noindex) VALUES ('c-bbbbbb', 'gift-guide', 'Gift guide', '${published}', CURRENT_TIMESTAMP, 0)`);
    sqlite.exec(`INSERT INTO site_pages (key, description, noindex) VALUES ('home', 'Soy candles.', 1)`);

    const hidden = await meta('secret-sale');
    expect(hidden.robots).toEqual({ index: false, follow: true });
    expect('alternates' in hidden).toBe(false);
    const open = await meta('gift-guide');
    expect(open.alternates).toEqual({ canonical: `${ORIGIN()}/gift-guide` });
    expect('robots' in open).toBe(false);

    const home = await builtInMetadata(d1(sqlite), 'home');
    expect(home.robots).toEqual({ index: false, follow: true });
    expect('alternates' in home).toBe(false);
    expect((await builtInMetadata(d1(sqlite), 'custom')).alternates).toEqual({ canonical: `${ORIGIN()}/custom` });
  });
});
