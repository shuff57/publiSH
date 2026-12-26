// A drop shop's sections, product pages and addresses (lib/storefront.ts): what the owner typed is drawn, moved and
// resized blocks move, and every list of addresses says /product/<slug>. Other sites stay as they were. Made-up shops only.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import { SITES, type SiteConfig } from '@/lib/sites';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { role: 'admin' } }) }));

await import('./helpers/test-sites');
const usual = (SITES as Record<string, SiteConfig>).testcandles;
(SITES as Record<string, SiteConfig>).testdrop = { ...usual, key: 'testdrop', name: 'Thread Club', orderBy: undefined, classes: undefined, storefront: 'drop', homeTemplate: 'shop' };

const { setSiteKey } = await import('@/lib/site');
const { slugProblem } = await import('@/lib/page-slugs');
const { fromProblem } = await import('@/lib/redirects');
const redirectsApi = await import('@/app/api/admin/redirects/route');
const exportApi = await import('@/app/api/admin/export/pages/route');
const { findSiteIssues } = await import('@/lib/site-check');
const { sitemapPaths } = await import('@/lib/sitemap');
const { feedXml } = await import('@/lib/product-feeds');
const { saveShareSettings } = await import('@/lib/share-buttons');
const { productJsonLd } = await import('@/lib/structured-data');
const { default: PiecePage } = await import('@/app/piece/[slug]/page');
const { default: PageView } = await import('@/components/site-sections/render');
const { SECTION_DEFS } = await import('@/components/site-sections/defs');
const { sampleShopData } = await import('@/components/site-sections/sample-shop');
const { setBox, setGrow, forArranging } = await import('@/lib/builder/adjust');
const { default: ProductCard } = await import('@/components/storefront/drop/ProductCard');
const { default: Product } = await import('@/components/storefront/drop/Product');
const { CartProvider } = await import('@/lib/cart');
type Section = import('@/lib/builder/types').Section;
type Piece = import('@/lib/catalog-types').Piece;
type Menu = import('@/lib/catalog-types').Menu;
type PageCtx = import('@/components/site-sections/context').PageCtx;

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  sqlite.exec(`DELETE FROM products; DELETE FROM menus;
    INSERT INTO menus (id, slug, title, status) VALUES (1, 'drop-one', 'Drop one', 'current');
    INSERT INTO products (id, slug, name, menu_id, price, images, visible, stock_kind, stock_qty) VALUES (1, 'red-hoodie', 'Red hoodie', 1, 40, '["/api/images/products/red.webp"]', 1, 'in-stock', 3)`);
  setSiteKey('testdrop');
});

const thrown = async (run: () => unknown) => {
  try {
    await run();
    return '';
  } catch (e) {
    return String((e as { digest?: string }).digest ?? e);
  }
};

const PHOTO = '/templates/photos/ceramics-cups.webp';
const link = (label = '', href = '') => ({ label, href });
const sec = (type: string, content: Record<string, unknown>, layout: Record<string, string> = {}): Section =>
  ({ id: `s-${type}`, type, content, layout: { ...SECTION_DEFS[type].layout, ...layout } }) as Section;
const hero = (over: Record<string, unknown> = {}) => sec('hero', { eyebrow: '', title: 'New drop', text: 'A line', primary: link('Shop', '/products'), secondary: link(), image: PHOTO, imageAlt: 'Cups', ...over }, { photo: 'behind' });
const strip = (over: Record<string, unknown> = {}) => sec('features', { title: '', numbered: false, items: [{ title: 'Vintage', text: 'Hand picked', image: '', link: link() }, { title: 'Local', text: 'Made here', image: '', link: link() }], ...over }, { tone: 'soft' });
const split = (over: Record<string, unknown> = {}) => sec('imageText', { title: 'Our story', lede: '', body: 'Words.', link: link(), image: PHOTO, imageAlt: 'Us', ...over });
const buttons = (...items: Record<string, unknown>[]) => sec('buttons', { items, place: 'center' });

const draw = (sections: Section[], { editing = false, drop = true }: { editing?: boolean; drop?: boolean } = {}) =>
  renderToStaticMarkup(<PageView doc={{ version: 1, sections }} shop={{ ...sampleShopData('bakery', 'Thread Club'), ...(drop ? { storefront: 'drop' as const } : {}) }} title="Page" editing={editing} />);

const piece = (over: Partial<Piece> = {}): Piece => ({
  id: 1, slug: 'red-hoodie', name: 'Red hoodie', menuId: 1, course: '', short: '', story: 'A story.', material: '', care: '', price: 40, images: [PHOTO], finishes: [], sizes: [],
  optionNames: { first: '', second: '' }, personalization: null, stock: { kind: 'in-stock', qty: 3 }, visible: true, position: 0, ...over,
});
const menu = (status: Menu['status'] = 'current') => ({ id: 1, slug: 'drop-one', title: 'Drop one', status }) as Menu;

describe('addresses other sites may still use', () => {
  it('a site that is not a drop shop can move visitors on from /product/... and /products/..., as before', async () => {
    for (const from of ['/product/old-mug', '/products/old-mug', '/products']) expect(fromProblem(from), from).toBeNull();
    expect(fromProblem('/cart/x')).toMatch(/is used by this site/);
    expect(slugProblem('product')).toBeNull();
    expect(slugProblem('products')).toBeNull();
    const add = () => redirectsApi.POST(new Request('http://localhost/api/admin/redirects', { method: 'POST', headers: { 'Content-Type': 'application/json', origin: 'http://localhost' }, body: JSON.stringify({ from: '/products/old-mug', to: '/' }) }));
    setSiteKey('testcandles');
    expect((await add()).status).toBe(200);
    // On a drop shop those are its own pages.
    setSiteKey('testdrop');
    expect((await add()).status).toBe(400);
    expect(fromProblem('/product/old-mug', true)).toMatch(/is used by this site/);
    expect(slugProblem('products', { drop: true })).toMatch(/already used/);
  });

  it('Check site flags a link to /products only where nothing answers there', () => {
    const pages = [{ info: { key: 'home', name: 'Home', path: '/', description: 'A shop.', shareImage: PHOTO, searchTitle: '', noindex: false }, doc: { version: 1 as const, sections: [hero()] } }];
    const found = () => JSON.stringify(findSiteIssues(pages, { header: [], footer: { heading: '', items: [], tagline: '' } }, new Set(['/']), new Set(), 'https://shop.example'));
    setSiteKey('testcandles');
    expect(found()).toContain('/products');
    setSiteKey('testdrop');
    expect(found()).not.toContain('/products');
  });
});

describe('a piece’s own address', () => {
  it('/piece/<slug> sends visitors on with everything their link carried', async () => {
    const run = (q?: Record<string, string>) => PiecePage({ params: Promise.resolve({ slug: 'red-hoodie' }), ...(q ? { searchParams: Promise.resolve(q) } : {}) });
    expect(await thrown(() => run({ utm_source: 'card', code: 'TEN OFF' }))).toBe('NEXT_REDIRECT;replace;/product/red-hoodie?utm_source=card&code=TEN+OFF;308;');
    expect(await thrown(() => run())).toBe('NEXT_REDIRECT;replace;/product/red-hoodie;308;');
  });

  it('the product page’s structured data and share buttons use it', async () => {
    await saveShareSettings(d1(sqlite), { on: true, products: true, classes: true });
    const at = async (product: boolean) => JSON.stringify(await PiecePage({ params: Promise.resolve({ slug: 'red-hoodie', product }) }));
    const drop = await at(true);
    expect(drop).toMatch(/"offers":\{[^}]*"url":"[^"]+\/product\/red-hoodie"/);
    expect(drop).not.toContain('/piece/red-hoodie');
    setSiteKey('testcandles');
    const other = await at(false);
    expect(other).toMatch(/"offers":\{[^}]*"url":"[^"]+\/piece\/red-hoodie"/);
    expect(other).not.toContain('/product/red-hoodie');
  });

  it('structured data and the feed say /piece/ unless told otherwise', () => {
    const base = { name: 'Red hoodie', slug: 'red-hoodie', short: '', story: '', price: 40, images: [], available: true, madeToOrder: false, retired: false, origin: 'https://shop.example', brand: '' };
    expect(productJsonLd(base).url).toBe('https://shop.example/piece/red-hoodie');
    const feed = (storefront?: 'drop') => feedXml('google', { pieces: [piece({ images: ['/api/images/products/red.webp'] })], origin: 'https://shop.example', shopName: 'Shop', storefront });
    expect(feed()).toContain('<g:link>https://shop.example/piece/red-hoodie</g:link>');
    expect(feed('drop')).toContain('<g:link>https://shop.example/product/red-hoodie</g:link>');
  });

  it('the sitemap and the website copy list /products and /product/<slug>; other sites as before', async () => {
    const db = d1(sqlite);
    const drop = await sitemapPaths(db, { storefront: 'drop' });
    expect(drop).toEqual(expect.arrayContaining(['/products', '/product/red-hoodie']));
    expect(drop).not.toContain('/piece/red-hoodie');
    const other = await sitemapPaths(db);
    expect(other).toContain('/piece/red-hoodie');
    expect(other).not.toContain('/products');
    const copy = (await (await exportApi.GET()).json()) as { paths: string[] };
    expect(copy.paths).toEqual(expect.arrayContaining(['/products', '/product/red-hoodie']));
  });
});

describe('what the owner typed is drawn', () => {
  it('the strip: heading, card links and steps in order', () => {
    const plain = draw([strip()]);
    expect(plain).not.toMatch(/<h[12][^>]*data-part="title"/);
    expect(plain).toContain('<ul');
    const full = draw([strip({ title: 'Why us', numbered: true, items: [{ title: 'Vintage', text: 'Hand picked', image: '', link: link('Read more', '/about') }] })]);
    // The page's only heading: its h1.
    expect(full).toMatch(/<h1[^>]*data-part="title"[^>]*>Why us<\/h1>/);
    expect(full).toContain('<ol');
    expect(full).toMatch(/<a [^>]*href="\/about"/);
    expect(full).toContain('Read more');
  });

  it('photo and words: the link below, and the photo’s focus point', () => {
    expect(draw([split()])).not.toContain('data-part="link.label"');
    const html = draw([split({ link: link('Our workshop', '/workshop'), imageFocus: '30 20' })]);
    expect(html).toMatch(/<a [^>]*href="\/workshop"[^>]*>.*Our workshop/);
    expect(html).toContain('object-position:30% 20%');
  });

  it('the hero: the moving photo and the focus point', () => {
    expect(draw([hero()])).not.toContain('<video');
    const html = draw([hero({ video: '/videos/loop.mp4', imageFocus: '30 20' })]);
    expect(html).toMatch(/<video [^>]*style="object-position:30% 20%"[^>]*src="\/videos\/loop.mp4"/);
    expect(draw([hero({ video: 'https://elsewhere.example/a.mp4' })])).not.toContain('<video');
  });

  it('no empty heading where a section has none, but a place to type one while editing', () => {
    const products = sec('products', { title: '', intro: '' });
    expect(draw([hero(), products])).not.toMatch(/<h2[^>]*><\/h2>/);
    expect(draw([hero(), products], { editing: true })).toMatch(/<h2[^>]*data-part="title"/);
  });

  it('buttons: each is an item of its row; an unfinished one shows only while editing', () => {
    const row = [buttons({ link: link('View all', '/products'), style: 'outline' }, { link: link('Soon', '') })];
    const live = draw(row);
    expect(live).toContain('data-item="items.0"');
    expect(live).not.toContain('Soon');
    const editing = draw(row, { editing: true });
    expect(editing).toContain('data-item="items.1"');
    expect(editing).toContain('Soon');
    // Nothing finished at all: no empty band for visitors.
    expect(draw([buttons({ link: link() })])).not.toContain('data-section="buttons"');
  });
});

describe('moved and resized blocks', () => {
  const adjusted = (s: Section, block: string) => setGrow(setBox(s, block, 'desktop', { x: 5, y: 40 }), 'desktop', 24);

  it('every section it draws can carry them: the shared rules reach it, and it has a column to measure from', () => {
    for (const [s, block] of [[hero(), 'title'], [hero({ image: '' }), 'title'], [split(), 'title'], [split(), 'image'], [strip(), 'items.0'], [buttons({ link: link('All', '/products') }), 'items.0'], [sec('cta', { title: 'Ready?', text: '', primary: link('Shop', '/products'), secondary: link() }), 'title']] as const) {
      const html = draw([adjusted(s, block)]);
      const open = html.match(/<section [^>]*>/)![0];
      expect(open, s.type).toMatch(/class="[^"]*adjustable/);
      expect(open, s.type).toContain('data-adjusted="d"');
      expect(open, s.type).toContain('--adj-dgrow:24px');
      expect(html, `${s.type} ${block}`).toContain('--adj-dx:5;--adj-dy:40');
      // The column is inside the section, never the section itself: room added at the foot must not count as content.
      expect(html.slice(html.indexOf(open) + open.length), s.type).toMatch(/data-column|class="[^"]*site-container/);
      expect(open, s.type).not.toMatch(/site-container|data-column/);
      // Kept inside the column on narrower screens, as on the platform (KeepInside).
      expect(html, s.type).toContain('<span hidden=""></span>');
    }
  });

  it('nothing extra for visitors until something moves', () => {
    expect(draw([hero(), split(), strip()])).not.toMatch(/data-adj|--adj|data-block/);
  });

  it('the stylesheet has a drop section rule beside every platform one', () => {
    const css = readFileSync('components/site-sections/sections.module.css', 'utf8');
    const rules = [...css.matchAll(/\.section :global\((\[data-adj~='\w+'\])\)/g)].map((m) => m[1]);
    expect(rules).toHaveLength(8);
    for (const r of rules) expect(css).toContain(`.adjustable :global(${r})`);
    for (const d of ['d', 'p']) {
      expect(css).toContain(`.adjustable[data-adjusted~='${d}'] :global([data-column])`);
      expect(css).toMatch(new RegExp(`\\.adjustable\\[data-adjusted~='${d}'\\]::after \\{[^}]*--adj-${d}grow`));
    }
  });

  it('the split photo moves as its whole half: the photo inside would lose its height', () => {
    const html = draw([setBox(split(), 'image', 'desktop', { w: 40, h: 300 })]);
    expect(html).toMatch(/data-position="left" data-adj="d dw dfh"/);
    expect(html.match(/data-adj="/g)).toHaveLength(1);
  });

  it('the hero’s words can be clicked and moved over the photo, which stays put', () => {
    const css = readFileSync('components/storefront/drop/sections.module.css', 'utf8');
    expect(css).toMatch(/\.heroWords :is\(a, \[contenteditable\], \[data-block\]\) \{ pointer-events: auto; \}/);
    const html = renderToStaticMarkup(<PageView doc={forArranging({ version: 1, sections: [hero()] })} shop={{ ...sampleShopData('bakery', 'x'), storefront: 'drop' }} title="Page" />);
    expect(html).toMatch(/<section [^>]*><div class="jt-hero" data-column="true" data-photo-stage="true">/);
    expect(html).toMatch(/class="jt-hero-overlay [^"]*heroWords/);
    expect(html).toContain('data-block="title"');
    expect(html).not.toContain('data-block="image"');
  });

  it('a site without the drop look draws the same sections its usual way', () => {
    expect(draw([hero(), strip(), split(), buttons({ link: link('All', '/products') })], { drop: false })).not.toMatch(/adjustable|data-column|jt-hero|brandStrip/);
  });
});

describe('the product card', () => {
  const card = (p: Partial<Piece>, status: Menu['status'] = 'current') => renderToStaticMarkup(<ProductCard piece={piece(p)} menu={menu(status)} />);

  it('promises "Get notified" only where the piece can come back', () => {
    const gone = { stock: { kind: 'in-stock' as const, qty: 0 } };
    expect(card(gone)).toContain('Get notified');
    expect(card(gone, 'past')).not.toContain('Get notified');
    expect(card(gone, 'past')).toContain('Click to view');
    expect(card({})).not.toContain('Get notified');
  });

  it('says the name and price once to a screen reader', () => {
    const html = card({});
    const hidden = html.indexOf('aria-hidden="true"');
    const info = html.indexOf('cardInfo');
    expect(hidden).toBeGreaterThan(-1);
    // Everything before the lines under the photo is in the hidden part.
    expect(html.slice(0, hidden)).not.toContain('Red hoodie');
    expect(html.slice(info).match(/Red hoodie/g)).toHaveLength(1);
    expect(html.slice(info).match(/\$40\.00/g)).toHaveLength(1);
  });
});

describe('the product page', () => {
  const page = (p: Partial<Piece>, content: Record<string, unknown> = {}) => {
    const ctx = { drop: true, piece: { piece: piece(p), menu: menu(), others: [], available: true, stock: '', rating: null, reviews: [], soldCount: 0, soldMin: 5, reviewHref: null, menuHref: '/' } } as PageCtx;
    return renderToStaticMarkup(<CartProvider><Product sec={sec('pieceMain', { showInfo: true, shipping: 'Ships from here.', ...content })} ctx={ctx} editing={false} /></CartProvider>);
  };

  it('says when a piece is made to order, and how long it takes', () => {
    expect(page({ stock: { kind: 'made-to-order', leadDays: 9 } })).toContain('Made when you order. Ships in about 9 days.');
    expect(page({})).not.toContain('Made when you order');
  });

  it('shows material and care when there are any', () => {
    expect(page({ material: 'Cotton', care: 'Wash cold' })).toMatch(/Material and care<\/p><p[^>]*>Cotton\nWash cold</);
    expect(page({})).not.toContain('Material and care');
  });

  it('hides all of it, shipping too, when the owner switched it off', () => {
    expect(page({})).toContain('Ships from here.');
    const off = page({ material: 'Cotton' }, { showInfo: false });
    for (const t of ['Ships from here.', 'Material and care', 'A story.']) expect(off).not.toContain(t);
  });

  it('every size says its note and what it adds, under the owner’s own name for the choice', () => {
    const sizes = [{ label: 'M', priceDelta: 0 }, { label: 'XXL', note: 'boxy', priceDelta: 5 }];
    const html = page({ sizes, optionNames: { first: '', second: 'Fit' } });
    expect(html).toContain('>Fit</label>');
    expect(html).toContain('>M</option>');
    expect(html).toContain('>XXL (boxy), +$5.00</option>');
    expect(page({ sizes })).toContain('>Size</label>');
  });
});

describe('the Copyright & Artwork page', () => {
  const words = (id: string, content: Record<string, unknown>, layout: Record<string, string> = {}) => ({ ...sec('text', { title: '', body: '', link: link(), ...content }, layout), id }) as Section;
  const page = [
    words('head', { title: 'Copyright & Artwork', body: 'Last updated November 3, 2026' }, { width: 'narrow', spacing: 'none' }),
    words('report', { title: 'Reporting infringement', body: 'Write to us.\n\nWe answer.' }, { width: 'narrow', spacing: 'none' }),
  ];
  const drawn = (sections: Section[], ctx: PageCtx = {}, { drop = true, wrap = false } = {}) =>
    renderToStaticMarkup(
      <PageView doc={{ version: 1, sections }} shop={{ ...sampleShopData('bakery', 'Thread Club'), ...(drop ? { storefront: 'drop' as const } : {}) }} title="Page" ctx={ctx} wrap={wrap ? (s, node) => <div key={s.id} data-wrapped="">{node}</div> : undefined} />,
    );

  it('an ordinary narrow Text section is drawn as on any other site', () => {
    expect(drawn(page)).toBe(drawn(page, {}, { drop: false }));
    // The flag alone does nothing off a drop shop.
    expect(drawn(page, { copyright: true }, { drop: false })).toBe(drawn(page, {}, { drop: false }));
    expect(drawn(page, { copyright: true })).not.toBe(drawn(page));
  });

  it('only a date line is small print, wherever the main heading is', () => {
    const dated = (body: string) => /_dated_/.test(drawn([words('one', { title: 'Copyright', body })], { copyright: true }));
    expect(dated('Last updated November 3, 2026')).toBe(true);
    expect(dated('Last updated November 3, 2026\n\nThe rest of the page.')).toBe(true);
    expect(dated('All of this belongs to us.')).toBe(false);
    expect(dated('Last updated November 3, 2026\nand the rest of one long paragraph')).toBe(false);
    expect(dated(`Last updated ${'words '.repeat(20)}`)).toBe(false);
  });

  it('draws the owner’s link and layout, and no empty heading', () => {
    const html = drawn([words('one', { body: 'Words.', link: link('Write to us', '/contact') }, { width: 'wide', align: 'center', textSize: 'L', tone: 'soft', spacing: 'S' })], { copyright: true });
    expect(html).toMatch(/<a [^>]*href="\/contact"[^>]*>.*Write to us/);
    expect(html).toMatch(/<section[^>]*class="[^"]*tone-soft[^"]*center[^"]*"[^>]*--pt:48px;--pb:48px/);
    expect(html).toMatch(/legalL/);
    expect(html).not.toMatch(/_inner_/);
    expect(html).not.toMatch(/<h2/);
    // The page's name, for screen readers only.
    expect(html.match(/<h1[^>]*>/g)).toEqual(['<h1 class="sr-only">']);
  });

  it('keeps the same space above and below in the editor, where every section is wrapped', () => {
    const outer = (html: string) => html.match(/<div[^>]*>/)![0];
    expect(outer(drawn(page, { copyright: true }))).toMatch(/legalTop.*legalFoot/);
    expect(outer(drawn(page, { copyright: true }, { wrap: true }))).toBe(outer(drawn(page, { copyright: true })));
    expect(drawn(page, { copyright: true }, { wrap: true }).replace(/<div data-wrapped="">(<section.*?<\/section>)<\/div>/g, '$1')).toBe(drawn(page, { copyright: true }));
    // A photo opening the page starts at its top.
    expect(outer(drawn([hero(), ...page], { copyright: true }))).not.toMatch(/legalTop/);
  });

  it('is /copyright on a drop shop only, live and in the editor', async () => {
    const doc = JSON.stringify({ version: 1, sections: page });
    for (const slug of ['copyright', 'faq']) sqlite.prepare('INSERT INTO site_pages (key, slug, title, description, draft, published) VALUES (?, ?, ?, ?, ?, ?)').run(`c-test${slug}`, slug, slug, '', doc, doc);
    const { default: CustomPage } = await import('@/app/[slug]/page');
    const { previewCtx } = await import('@/lib/preview-context');
    const { getPageInfo } = await import('@/lib/site-pages');
    const live = async (slug: string) => JSON.stringify(await CustomPage({ params: Promise.resolve({ slug }), searchParams: Promise.resolve({}) }), (k, v) => (k === 'shop' || k.startsWith('_') ? undefined : v)).includes('"copyright":true');
    const editor = async (slug: string) => (await previewCtx(d1(sqlite), (await getPageInfo(d1(sqlite), `c-test${slug}`))!)).copyright;
    expect([await live('copyright'), await editor('copyright')]).toEqual([true, true]);
    expect([await live('faq'), await editor('faq')]).toEqual([false, undefined]);
    setSiteKey('testcandles');
    expect([await live('copyright'), await editor('copyright')]).toEqual([false, undefined]);
  });
});
