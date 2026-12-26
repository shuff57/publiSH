// Social tools 2 (2026-12-12): product feeds for Google Merchant Center, a Pinterest catalog and a Meta catalog. Only
// what a buyer can order on the product page goes in, with nothing a product page doesn't show, and only while the shop
// takes real orders. Made-up sites only (helpers/test-sites.ts, plus a made-up shop with its own checkout below).
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import { TEST_SITES } from './helpers/test-sites';
import { SITES, type SiteConfig } from '@/lib/sites';

let sqlite: DatabaseSync;
let stubDb: D1Database | null = null;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => stubDb ?? d1(sqlite) }));

// Every made-up site takes orders by message or sells nothing, so a made-up shop with its own checkout, for this file only.
const testpottery: SiteConfig = {
  ...TEST_SITES.testcandles,
  key: 'testpottery',
  name: 'Test Pottery & "Kiln" <Co>',
  orderBy: undefined,
  classes: undefined,
  previousHosts: [],
  legal: { ...TEST_SITES.testcandles.legal, businessName: 'Test Pottery', siteUrl: 'https://testpottery.lefthanddev.com' },
};
if ('testpottery' in SITES) throw new Error('testpottery clashes with a real site');
(SITES as Record<string, SiteConfig>).testpottery = testpottery;

const feeds = await import('@/lib/product-feeds');
const route = await import('@/app/feeds/[file]/route');
const { robotsTxt } = await import('@/lib/sitemap');
const { pauseKind } = await import('@/lib/site-pause');
const { isGatedPath } = await import('@/lib/shop-gate');
const { RESERVED_SLUGS } = await import('@/lib/page-slugs');
const { default: ProductFeedsCard } = await import('@/components/admin-ui/ProductFeedsCard');
const { resetGateCache } = await import('@/lib/shop-gate');

const db = () => d1(sqlite);
const ORIGIN = 'https://testpottery.lefthanddev.com';
const PHOTO = '/api/images/products/2026/mug-1.jpg';

interface P {
  id: number;
  slug?: string;
  name?: string;
  menu?: number | null;
  price?: number;
  images?: string[];
  visible?: 0 | 1;
  archived?: boolean;
  privateToken?: string | null;
  stock?: { kind: 'limited' | 'in-stock' | 'made-to-order'; qty?: number; total?: number };
  description?: string;
  short?: string;
  finishes?: unknown[];
  sizes?: unknown[];
  personalization?: unknown;
}
function piece(p: P) {
  const st = p.stock ?? { kind: 'made-to-order' };
  sqlite
    .prepare(
      `INSERT INTO products (id, slug, name, menu_id, price, images, visible, archived_at, private_token, stock_kind, stock_qty, stock_total, description, short, finishes, size_options, personalization)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      p.id, p.slug ?? `mug-${p.id}`, p.name ?? `Mug ${p.id}`, p.menu === undefined ? 1 : p.menu, p.price ?? 28, JSON.stringify(p.images ?? [PHOTO]), p.visible ?? 1,
      p.archived ? '2026-12-01 00:00:00' : null, p.privateToken ?? null, st.kind, st.qty ?? 0, st.total ?? null, p.description ?? 'A wheel-thrown mug.', p.short ?? '',
      JSON.stringify(p.finishes ?? []), JSON.stringify(p.sizes ?? []), p.personalization === undefined ? null : JSON.stringify(p.personalization)
    );
}
const live = (on: boolean) => {
  sqlite.exec(`UPDATE shop_settings SET live = ${on ? 1 : 0}`);
  resetGateCache();
};
const PROD = { SHOP_ENV: 'production' };
const items = (xml: string) => xml.split('<item>').slice(1);
const field = (item: string, name: string) => [...item.matchAll(new RegExp(`<g:${name}>([^<]*)</g:${name}>`, 'g'))].map((m) => m[1]);
const get = async (file: string) => route.GET(new Request(`${ORIGIN}/feeds/${file}`), { params: Promise.resolve({ file }) });

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  sqlite.exec(`INSERT INTO menus (id, slug, title, status) VALUES (1, 'winter', 'Winter', 'current'), (2, 'autumn', 'Autumn', 'past'), (3, 'spring', 'Spring', 'draft')`);
  live(true);
  stubDb = null;
  vi.unstubAllEnvs();
  vi.stubEnv('SITE', 'testpottery');
});

describe('which pieces go in', () => {
  it('only shown, unarchived, non-private pieces on the current menu', async () => {
    piece({ id: 1 });
    piece({ id: 2, menu: 2 }); // a past menu: its page shows, but checkout refuses it
    piece({ id: 3, menu: 3 }); // a draft menu
    piece({ id: 4, menu: null }); // no menu at all
    piece({ id: 5, visible: 0 }); // hidden draft
    piece({ id: 6, archived: true });
    piece({ id: 7, menu: null, privateToken: 'tok-secret-7' }); // a private listing (/p/<token>)
    piece({ id: 8, privateToken: 'tok-secret-8' }); // a private token on a current-menu piece is still private
    piece({ id: 9, slug: 'Bad Slug' }); // an address the sitemap would not link
    expect((await feeds.feedPieces(db())).map((p) => p.id)).toEqual([1]);
  });

  it('needs a photo a network can fetch, a name, and a price above 0', () => {
    const base = { id: 1, slug: 'a', name: 'A', menuId: 1, course: '', short: '', story: '', material: '', care: '', price: 10, images: [PHOTO], finishes: [], sizes: [], optionNames: { first: '', second: '' }, personalization: null, stock: { kind: 'made-to-order' as const, leadDays: 7 }, visible: true, position: 0 };
    expect(feeds.feedable(base, ORIGIN)).toBe(true);
    expect(feeds.feedable({ ...base, images: [] }, ORIGIN)).toBe(false);
    expect(feeds.feedable({ ...base, images: ['/placeholders/mug.svg'] }, ORIGIN)).toBe(false);
    expect(feeds.feedable({ ...base, images: ['https://cdn.example.com/a.svg?x=1'] }, ORIGIN)).toBe(false);
    expect(feeds.feedable({ ...base, images: ['http://cdn.example.com/a.jpg'] }, ORIGIN)).toBe(false);
    expect(feeds.feedable({ ...base, images: ['/api/images/other/a.jpg'] }, ORIGIN)).toBe(false);
    expect(feeds.feedable({ ...base, images: ['/api/images/products/../x.jpg'] }, ORIGIN)).toBe(false);
    expect(feeds.feedable({ ...base, images: ['https://cdn.example.com/a.jpg'] }, ORIGIN)).toBe(true);
    expect(feeds.feedable({ ...base, price: 0 }, ORIGIN)).toBe(false);
    expect(feeds.feedable({ ...base, price: Number.NaN }, ORIGIN)).toBe(false);
    expect(feeds.feedable({ ...base, name: ' \u0000 ' }, ORIGIN)).toBe(false);
  });

  it('photos: the uploads at 1200 wide on the site’s own address, then https ones, at most 11', () => {
    const many = Array.from({ length: 15 }, (_, i) => `/api/images/products/p${i}.jpg`);
    const out = feeds.feedPhotos(['/placeholders/a.svg', ...many], ORIGIN);
    expect(out).toHaveLength(11);
    expect(out[0]).toBe(`${ORIGIN}/api/images/products/p0.jpg?w=1200`);
    expect(feeds.feedPhotos(['/api/images/products/a.jpg?v=2'], ORIGIN)).toEqual([`${ORIGIN}/api/images/products/a.jpg?v=2&w=1200`]);
  });

  it('photo addresses are built by the URL parser: odd characters encoded, nothing a feed can’t hold, no step out of the uploads', () => {
    const out = feeds.feedPhotos(
      [
        '/api/images/products/a\u0001b.jpg',
        'https://ex.com/\u0000z.jpg',
        '/api/images/products/%2e%2e/secret.jpg', // the parser makes this /api/images/secret.jpg
        '/api/images/products/a..b.jpg', // the image route refuses any key with '..' (a 404 the network would flag)
        '/api/images/products/sp ace\t.jpg',
        'https://user:pw@ex.com/a.jpg',
        'https://ex.com:8443/a.jpg',
        'https://localhost/a.jpg',
        'https://ex.com/a.SVG',
        '//evil.example/api/images/products/a.jpg',
        'javascript:alert(1)',
      ],
      ORIGIN
    );
    expect(out).toEqual([`${ORIGIN}/api/images/products/a%01b.jpg?w=1200`, 'https://ex.com/%00z.jpg', `${ORIGIN}/api/images/products/sp%20ace.jpg?w=1200`]);
    for (const u of out) expect(u, u).toMatch(/^[\x21-\x7E]+$/);
  });

  it('a feed with such photos is still valid XML', async () => {
    piece({ id: 1, images: ['/api/images/products/a\u0001b.jpg', 'https://ex.com/\u0000z.jpg'] });
    const xml = feeds.feedXml('google', { pieces: await feeds.feedPieces(db()), origin: ORIGIN, shopName: 'S' });
    expect(xml).not.toMatch(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/);
    expect(field(items(xml)[0], 'image_link')).toEqual([`${ORIGIN}/api/images/products/a%01b.jpg?w=1200`]);
  });

  it('lists at most 5,000 pieces', async () => {
    const ins = sqlite.prepare(`INSERT INTO products (id, slug, name, menu_id, price, images, visible, stock_kind) VALUES (?, ?, ?, 1, 5, '[]', 1, 'made-to-order')`);
    sqlite.exec('BEGIN');
    for (let i = 1; i <= feeds.FEED_MAX_ITEMS + 1; i++) ins.run(i, `p-${i}`, `P ${i}`);
    sqlite.exec('COMMIT');
    expect(feeds.FEED_MAX_ITEMS).toBe(5000);
    expect(await feeds.feedPieces(db())).toHaveLength(5000);
  });

  it('price: the piece’s own price, the one its page gives search engines (choices that cost more are added in the cart)', async () => {
    piece({ id: 1, price: 20, finishes: [{ name: 'Glaze', hex: '#123456', priceDelta: 5 }], sizes: [{ label: 'Big', priceDelta: 3 }] });
    const pieces = await feeds.feedPieces(db());
    expect(feeds.feedPrice(pieces[0])).toBe(20);
    expect(field(items(feeds.feedXml('google', { pieces, origin: ORIGIN, shopName: 'S' }))[0], 'price')).toEqual(['20.00 USD']);
    // The same number the page's structured data says.
    const src = readFileSync(path.join(process.cwd(), 'app/piece/[slug]/page.tsx'), 'utf8');
    expect(src).toMatch(/productJsonLd\(\{[\s\S]*?price: p\.price,/);
  });

  it('in or out of stock the way checkout counts it', () => {
    const s = (stock: import('@/lib/catalog-types').Stock) => feeds.inStock({ stock } as never);
    expect(s({ kind: 'limited', total: 5, remaining: 0 })).toBe(false);
    expect(s({ kind: 'limited', total: 5, remaining: 1 })).toBe(true);
    expect(s({ kind: 'in-stock', qty: 0 })).toBe(false);
    expect(s({ kind: 'in-stock', qty: 2 })).toBe(true);
    expect(s({ kind: 'made-to-order', leadDays: 7 })).toBe(true);
  });
});

describe('the feed', () => {
  it('has each piece’s public facts, in each network’s spelling, and nothing else', async () => {
    piece({ id: 1, name: 'Blue Mug', price: 28, stock: { kind: 'limited', qty: 3, total: 12 }, description: 'Glazed blue.\nDishwasher safe.', images: [PHOTO, '/api/images/products/2026/mug-2.jpg'] });
    piece({ id: 2, name: 'Sold Bowl', price: 40.5, stock: { kind: 'in-stock', qty: 0 } });
    const pieces = await feeds.feedPieces(db());
    const g = feeds.feedXml('google', { pieces, origin: ORIGIN, shopName: 'Test Pottery' });
    const [a, b] = items(g);
    expect(field(a, 'id')).toEqual(['piece-1']);
    expect(field(a, 'title')).toEqual(['Blue Mug']);
    expect(field(a, 'description')).toEqual(['Glazed blue.\nDishwasher safe.']);
    expect(field(a, 'link')).toEqual([`${ORIGIN}/piece/mug-1`]);
    expect(field(a, 'image_link')).toEqual([`${ORIGIN}${PHOTO}?w=1200`]);
    expect(field(a, 'additional_image_link')).toEqual([`${ORIGIN}/api/images/products/2026/mug-2.jpg?w=1200`]);
    expect(field(a, 'price')).toEqual(['28.00 USD']);
    expect(field(a, 'availability')).toEqual(['in_stock']);
    expect(field(a, 'brand')).toEqual(['Test Pottery']);
    expect(field(a, 'condition')).toEqual(['new']);
    expect(field(a, 'identifier_exists')).toEqual(['no']);
    expect(field(b, 'price')).toEqual(['40.50 USD']);
    expect(field(b, 'availability')).toEqual(['out_of_stock']);
    // Only these fields: never a quantity, a stock count, a cost or a token.
    const names = [...g.matchAll(/<g:([a-z_]+)>/g)].map((m) => m[1]);
    expect(new Set(names)).toEqual(new Set(['id', 'title', 'description', 'link', 'image_link', 'additional_image_link', 'price', 'availability', 'brand', 'condition', 'identifier_exists']));
    expect(g).not.toMatch(/quantity|stock_qty|remaining|\b12\b|\b3 left|cost/i);

    for (const n of ['pinterest', 'meta'] as const) {
      const x = feeds.feedXml(n, { pieces, origin: ORIGIN, shopName: 'Test Pottery' });
      expect(items(x).map((i) => field(i, 'availability')[0]), n).toEqual(['in stock', 'out of stock']);
      expect(x, n).not.toContain('identifier_exists');
      expect(field(items(x)[0], 'condition'), n).toEqual(['new']);
    }
  });

  it('is valid XML whatever the words: escaped, no control characters, no half emoji, cut to the limits', async () => {
    piece({ id: 1, name: `Tom & "Jerry" <b>'s</b>\u0001 ${'x'.repeat(200)}`, description: `a\u0000b\u000Bc\uD83D d ${'y'.repeat(6000)}😀` });
    const xml = feeds.feedXml('meta', { pieces: await feeds.feedPieces(db()), origin: ORIGIN, shopName: 'A & B <Co>' });
    expect(xml).not.toMatch(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/);
    expect(xml.isWellFormed()).toBe(true);
    expect(xml).not.toContain('<b>');
    const [it0] = items(xml);
    const title = field(it0, 'title')[0];
    expect(title.startsWith('Tom &amp; &quot;Jerry&quot; &lt;b&gt;&apos;s&lt;/b&gt; x')).toBe(true);
    const unescape = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
    expect(unescape(title).length).toBeLessThanOrEqual(150);
    expect(unescape(field(it0, 'description')[0]).length).toBeLessThanOrEqual(5000);
    expect(field(it0, 'brand')).toEqual(['A &amp; B &lt;Co&gt;']);
    // Every element closes (a quick well-formedness check, with no parser in the test runtime).
    const opens = [...xml.matchAll(/<(g:[a-z_]+|item|channel|rss|title|link|description)[ >]/g)].length;
    const closes = [...xml.matchAll(/<\/(g:[a-z_]+|item|channel|rss|title|link|description)>/g)].length;
    expect(opens).toBe(closes);
  });

  it('a long name is cut without splitting an emoji', () => {
    // Fits exactly (an emoji is two units): kept whole.
    expect(feeds.plainText(`${'a'.repeat(148)}😀`, 150)).toBe(`${'a'.repeat(148)}😀`);
    // The cut would split it: it goes whole, and the line ends in an ellipsis.
    expect(feeds.plainText(`${'a'.repeat(148)}😀z`, 150)).toBe(`${'a'.repeat(148)}…`);
    expect(feeds.plainText(`${'a'.repeat(200)}`, 150)).toBe(`${'a'.repeat(149)}…`);
    expect(feeds.plainText('short', 150)).toBe('short');
  });

  it('plain text drops what XML 1.0 forbids: control characters, U+FFFE/U+FFFF and lone surrogates (sqlite would hide these)', () => {
    expect(feeds.plainText('a\u0000b\u0008c\u000Bd\u000Ce\u001Ff\u007Fg\uFFFEh\uFFFFi', 100)).toBe('abcdefghi');
    expect(feeds.plainText('x\uD83Dy\uDE00z😀', 100)).toBe('xyz😀');
    expect(feeds.plainText('line one\nline two\r\n\tend', 100)).toBe('line one\nline two\r\n end');
  });

  it('falls back to the short line, then the name, for words', async () => {
    piece({ id: 1, description: '', short: 'Holds coffee.' });
    piece({ id: 2, description: '', short: '' });
    const [a, b] = items(feeds.feedXml('google', { pieces: await feeds.feedPieces(db()), origin: ORIGIN, shopName: 'S' }));
    expect(field(a, 'description')).toEqual(['Holds coffee.']);
    expect(field(b, 'description')).toEqual(['Mug 2']);
  });
});

describe('the addresses', () => {
  it('serve XML for a live production shop, cached for 15 minutes, kept out of search', async () => {
    vi.stubEnv('SHOP_ENV', 'production');
    piece({ id: 1 });
    for (const n of ['google', 'pinterest', 'meta']) {
      const res = await get(`${n}.xml`);
      expect(res.status, n).toBe(200);
      expect(res.headers.get('content-type')).toBe('application/xml; charset=utf-8');
      // Only the edge keeps it 15 minutes; nothing past it stacks another 15 on top.
      expect(res.headers.get('cache-control')).toBe('public, max-age=0, s-maxage=900');
      expect(res.headers.get('x-robots-tag')).toBe('noindex');
      const body = await res.text();
      expect(body.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">')).toBe(true);
      expect(items(body)).toHaveLength(1);
      expect(body).toContain('<title>Test Pottery &amp; &quot;Kiln&quot; &lt;Co&gt;</title>');
    }
  });

  it('are empty (still valid) while the shop is offline, on staging, or on a preview', async () => {
    piece({ id: 1 });
    vi.stubEnv('SHOP_ENV', 'production');
    expect(await feeds.feedsOpen(db(), PROD)).toBe(true);
    live(false);
    expect(await feeds.feedsOpen(db(), PROD)).toBe(false);
    const res = await get('google.xml');
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(items(body)).toHaveLength(0);
    expect(body).toContain('</channel>\n</rss>');
    live(true);
    expect(await feeds.feedsOpen(db(), { SHOP_ENV: 'staging' })).toBe(false);
    expect(await feeds.feedsOpen(db(), {})).toBe(false);
    expect(await feeds.feedsOpen(db(), { SHOP_ENV: 'production', PREVIEW: 'open' })).toBe(false);
    expect(await feeds.feedsOpen(db(), { SHOP_ENV: 'production', PREVIEW: 'open', TRIAL: 'live' })).toBe(false);
  });

  it('count a missing Go Live row as closed, but a failed read is an error, never an empty feed', async () => {
    sqlite.exec('DELETE FROM shop_settings');
    expect(await feeds.feedsOpen(db(), PROD)).toBe(false);
    const broken = { prepare: () => ({ first: async () => { throw new Error('D1 down'); } }) } as unknown as D1Database;
    await expect(feeds.feedsOpen(broken, PROD)).rejects.toThrow('D1 down');
  });

  it('a database that fails (prepare throws, or the read rejects) answers 503 and nothing is kept at the edge', async () => {
    vi.stubEnv('SHOP_ENV', 'production');
    piece({ id: 1 });
    const kept = new Map<string, Response>();
    vi.stubGlobal('caches', { default: { match: async (r: Request) => kept.get(r.url), put: async (r: Request, res: Response) => void kept.set(r.url, res) } });
    try {
      const broken = [
        { prepare: () => { throw new Error('D1 down'); } },
        { prepare: () => ({ first: () => Promise.reject(new Error('D1 down')), bind: () => ({}), all: () => Promise.reject(new Error('D1 down')) }) },
      ];
      for (const b of broken) {
        stubDb = b as unknown as D1Database;
        const res = await get('google.xml');
        expect(res.status).toBe(503);
        expect(res.headers.get('cache-control')).toBe('no-store');
        expect(kept.size).toBe(0);
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('answer 503 with Retry-After when the database fails, never a 500 or half a feed', async () => {
    vi.stubEnv('SHOP_ENV', 'production');
    sqlite.exec('DROP TABLE products');
    const res = await get('google.xml');
    expect(res.status).toBe(503);
    expect(res.headers.get('retry-after')).toBe('600');
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('keep one copy per site and feed at the edge for 15 minutes, so repeat fetches skip the database', async () => {
    vi.stubEnv('SHOP_ENV', 'production');
    piece({ id: 1 });
    const kept = new Map<string, Response>();
    const store = {
      match: async (r: Request) => kept.get(r.url)?.clone(),
      put: async (r: Request, res: Response) => void kept.set(r.url, res),
    };
    vi.stubGlobal('caches', { default: store });
    try {
      const first = await route.GET(new Request(`${ORIGIN}/feeds/meta.xml?utm_source=x`), { params: Promise.resolve({ file: 'meta.xml' }) });
      expect(first.status).toBe(200);
      expect([...kept.keys()]).toEqual([`${ORIGIN}/feeds/meta.xml`]);
      sqlite.exec('DROP TABLE products'); // a hit never reads the database
      const again = await get('meta.xml');
      expect(again.status).toBe(200);
      expect(items(await again.text())).toHaveLength(1);
      // An error is never kept.
      kept.clear();
      expect((await get('google.xml')).status).toBe(503);
      expect(kept.size).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('are not found for another name, or on a site without its own checkout', async () => {
    vi.stubEnv('SHOP_ENV', 'production');
    for (const f of ['bing.xml', 'google', 'google.xml.bak', '../google.xml', 'GOOGLE.xml']) expect((await get(f)).status, f).toBe(404);
    for (const key of ['testcandles', 'testdiner', 'testclub']) {
      vi.stubEnv('SITE', key); // orders by message, by phone, nothing for sale
      expect((await get('google.xml')).status, key).toBe(404);
    }
  });

  it('are paused with a paused site, open through the Go Live gate (the feed empties itself), and reserved', () => {
    const CUSTOMER = { BILLING: 'live' };
    expect(pauseKind(CUSTOMER, '/feeds/google.xml')).toBe('customer');
    expect(pauseKind({ PREVIEW: 'open', TRIAL: 'live' }, '/feeds/meta.xml')).toBe('trial');
    expect(pauseKind(CUSTOMER, '/robots.txt')).toBeNull();
    // An escaped or other-case spelling of /feeds/ is still the feeds, not a file.
    for (const p of ['/%66eeds/google.xml', '/feeds%2Fgoogle.xml', '/FEEDS/meta.xml', '/%46eeds/pinterest.xml', '/feeds%2fmeta.xml']) {
      expect(pauseKind(CUSTOMER, p), p).toBe('customer');
    }
    expect(pauseKind(CUSTOMER, '/%E0%A4%A.xml')).toBeNull(); // a broken escape: still just a file
    expect(pauseKind(CUSTOMER, '/FEEDS/%E0%A4%A.xml')).toBe('customer'); // ...but under /feeds/ it is still the feeds
    expect(isGatedPath('/feeds/google.xml')).toBe(false);
    expect(RESERVED_SLUGS.has('feeds')).toBe(true);
  });
});

describe('robots.txt', () => {
  // RFC 9309: the longest matching rule wins; Allow wins a tie.
  const allowed = (txt: string, p: string) => {
    const group = txt.split(/\n\s*\n/)[0].split('\n');
    let best = { len: -1, allow: true };
    for (const line of group) {
      const m = /^(Allow|Disallow): (\S*)$/.exec(line);
      if (!m || !p.startsWith(m[2])) continue;
      if (m[2].length > best.len || (m[2].length === best.len && m[1] === 'Allow')) best = { len: m[2].length, allow: m[1] === 'Allow' };
    }
    return best.allow;
  };

  it('lets Googlebot-Image fetch product photos on an open site (Merchant Center turns a product down otherwise), and nothing else under /api', () => {
    const txt = robotsTxt(true, ORIGIN);
    expect(allowed(txt, '/api/images/products/2026/mug-1.jpg')).toBe(true);
    expect(allowed(txt, '/piece/mug-1')).toBe(true);
    expect(allowed(txt, '/api/admin/settings')).toBe(false);
    expect(allowed(txt, '/api/images/other')).toBe(false);
    // The feeds are fetched by the networks' own robots; X-Robots-Tag: noindex keeps them out of search.
    expect(allowed(txt, '/feeds/google.xml')).toBe(true);
    expect(robotsTxt(false, ORIGIN)).toBe('User-agent: *\nDisallow: /\n');
  });
});

describe('Admin → Settings', () => {
  it('shows each address with where to paste it, and says when the feeds are empty', () => {
    const html = renderToStaticMarkup(<ProductFeedsCard origin={ORIGIN} count={1} open={false} items={['mug', 'mugs']} />);
    for (const n of feeds.FEED_NETWORKS) {
      expect(html).toContain(`value="${ORIGIN}/feeds/${n.key}.xml"`);
      expect(html).toContain(n.where.replace(/&/g, '&amp;'));
    }
    expect(html).toContain('stay empty until the shop is live');
    expect(html).toContain('1 mug will go in then.');
    expect(renderToStaticMarkup(<ProductFeedsCard origin={ORIGIN} count={3} open items={['mug', 'mugs']} />)).toContain('3 mugs go in now.');
  });

  it('the Settings page shows the card only to a shop with its own checkout', () => {
    const src = readFileSync(path.join(process.cwd(), 'app/(admin)/admin/settings/page.tsx'), 'utf8');
    expect(src).toMatch(/const feeds = !site\(\)\.showcase && hasOrderPolicies\(site\(\)\)/);
    expect(src).toContain('{feeds && <ProductFeedsCard');
  });
});
