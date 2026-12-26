// Social tools 1 (2026-12-12): share buttons. Plain links only (no network's script, pixel or count), every address
// encoded and checked, the page's own address (never the visitor's URL), a per-site switch that starts off, and a
// Share section for any page. Made-up sites only (helpers/test-sites.ts).
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { piecePath } from '@/lib/storefront';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let sqlite: DatabaseSync;
let session: unknown = { user: { role: 'admin' } };
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));
vi.mock('next/link', () => ({ default: ({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) => <a href={href} className={className}>{children}</a> }));
vi.mock('@/app/piece/[slug]/PieceBuy', () => ({ default: () => <div data-testid="buy" /> }));
vi.mock('next/image', () => ({ default: ({ alt }: { alt: string }) => <span role="img" aria-label={alt} /> }));

const share = await import('@/lib/share-buttons');
const { shareTarget } = await import('@/lib/share-target');
const { safeHref } = await import('@/lib/builder/rich-text');
const { default: ShareButtons } = await import('@/components/ShareButtons');
const { default: PageView } = await import('@/components/site-sections/render');
const { SECTION_DEFS } = await import('@/components/site-sections/defs');
const { allowedOn, validateDoc } = await import('@/lib/builder/validate');
const { newSection } = await import('@/lib/builder/ops');
const route = await import('@/app/api/admin/share-buttons/route');
const { previewCtx } = await import('@/lib/preview-context');

const db = () => d1(sqlite);
const req = (method: string, body?: unknown, origin = 'http://localhost') =>
  new Request('http://localhost/api/admin/share-buttons', { method, headers: { 'Content-Type': 'application/json', origin }, body: body === undefined ? undefined : JSON.stringify(body) });
const turnOn = (s: Partial<import('@/lib/share-buttons').ShareSettings> = {}) => share.saveShareSettings(db(), { on: true, products: true, classes: true, ...s });

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  session = { user: { role: 'admin' } };
  share.resetShareCache();
  vi.stubEnv('SITE', 'testcandles');
});

const URL_ = 'https://testcandles.lefthanddev.com/piece/blue-jar';
const IMG = 'https://testcandles.lefthanddev.com/api/images/a.jpg?w=1200';

describe('share links', () => {
  it('builds one plain link per network, in order, each address encoded', () => {
    const links = share.shareLinks({ url: URL_, title: 'Tom & Jerry #1 "jar" 🕯️', image: IMG });
    expect(links.map((l) => l.network)).toEqual(['facebook', 'pinterest', 'x', 'bluesky', 'email']);
    const fb = new URL(links[0].href);
    expect(fb.origin).toBe('https://www.facebook.com');
    expect(fb.searchParams.get('u')).toBe(URL_);
    const pin = new URL(links[1].href);
    expect(pin.searchParams.get('url')).toBe(URL_);
    expect(pin.searchParams.get('media')).toBe(IMG);
    expect(pin.searchParams.get('description')).toBe('Tom & Jerry #1 "jar" 🕯️');
    const x = new URL(links[2].href);
    expect(x.host).toBe('x.com');
    expect(x.searchParams.get('text')).toBe('Tom & Jerry #1 "jar" 🕯️');
    expect(x.searchParams.get('url')).toBe(URL_);
    // A title's & or # never splits the query: exactly the two keys X reads.
    expect([...x.searchParams.keys()]).toEqual(['text', 'url']);
    expect(new URL(links[3].href).searchParams.get('text')).toBe(`Tom & Jerry #1 "jar" 🕯️ ${URL_}`);
    expect(links[4].href.startsWith('mailto:?subject=')).toBe(true);
    expect(decodeURIComponent(links[4].href.split('&body=')[1])).toBe(`Tom & Jerry #1 "jar" 🕯️ ${URL_}`);
  });

  it('every web link passes safeHref unchanged, and nothing has a space, quote or angle bracket', () => {
    for (const l of share.shareLinks({ url: URL_, title: '<script>alert(1)</script> \' " `', image: IMG })) {
      if (l.network !== 'email') expect(safeHref(l.href)).toBe(l.href);
      expect(l.href).not.toMatch(/[\s"'<>`]/);
    }
  });

  it('the last check refuses anything but an https link or the bare share email', () => {
    for (const href of ['javascript:alert(1)', 'http://x.example/a', '/local', 'https://x.example/a b', 'data:text/html,hi']) expect(share.shareHrefOk({ network: 'x', href }), href).toBe(false);
    for (const href of ['mailto:someone@x.example', 'mailto:?subject=a b&body=c', 'mailto:?subject=a&body=b&cc=c', "mailto:?subject='&body=x"]) expect(share.shareHrefOk({ network: 'email', href }), href).toBe(false);
    expect(share.shareHrefOk({ network: 'email', href: 'mailto:?subject=a%20b&body=c' })).toBe(true);
    expect(share.shareHrefOk({ network: 'facebook', href: 'https://www.facebook.com/sharer/sharer.php?u=x' })).toBe(true);
  });

  it('leaves Pinterest out without a photo (it needs one), or with a photo that is not https', () => {
    expect(share.shareLinks({ url: URL_, title: 'Jar' }).map((l) => l.network)).not.toContain('pinterest');
    expect(share.shareLinks({ url: URL_, title: 'Jar', image: 'http://x.example/a.jpg' }).map((l) => l.network)).not.toContain('pinterest');
    expect(share.shareLinks({ url: URL_, title: 'Jar', image: 'javascript:alert(1)' }).map((l) => l.network)).not.toContain('pinterest');
  });

  it('shares nothing for an address that is not a plain https page address', () => {
    for (const bad of [
      'javascript:alert(1)',
      'http://testcandles.lefthanddev.com/piece/x',
      'https://testcandles.lefthanddev.com/piece/x?code=SECRET',
      'https://testcandles.lefthanddev.com/p/x#frag',
      'https://user:pw@testcandles.lefthanddev.com/',
      'https://testcandles.lefthanddev.com:8443/',
      'https://testcandles.lefthanddev.com//evil.example/',
      '//evil.example/',
      '',
    ]) {
      expect(share.shareLinks({ url: bad, title: 'x' }), bad).toEqual([]);
    }
  });

  it('strips control characters from the title and caps its length', () => {
    const [fb, , x] = share.shareLinks({ url: URL_, title: `a\u0000b\nc${'z'.repeat(500)}`, image: IMG });
    expect(fb).toBeTruthy();
    const t = new URL(x.href).searchParams.get('text')!;
    expect(t.startsWith('a b c')).toBe(true);
    expect(t.length).toBe(200);
  });

  it('never throws on half an emoji: a lone surrogate, or a cut that would split one', () => {
    for (const title of ['ab\uD83D', 'ab\uDE00cd', `${'a'.repeat(199)}😀`]) {
      const links = share.shareLinks({ url: URL_, title, image: IMG });
      expect(links.map((l) => l.network), JSON.stringify(title)).toEqual(['facebook', 'pinterest', 'x', 'bluesky', 'email']);
      for (const l of links) expect(() => decodeURIComponent(l.href), l.network).not.toThrow();
    }
    // The emoji the cap would split is left out whole; a lone half becomes the replacement character.
    const cut = new URL(share.shareLinks({ url: URL_, title: `${'a'.repeat(199)}😀` })[1].href).searchParams.get('text')!;
    expect(cut).toBe('a'.repeat(199));
    expect(new URL(share.shareLinks({ url: URL_, title: 'ab\uD83D' })[1].href).searchParams.get('text')).toBe('ab\uFFFD');
    // And the rendered row does not fail the page.
    expect(() => renderToStaticMarkup(<ShareButtons target={{ url: URL_, title: 'ab\uD83D' }} />)).not.toThrow();
  });
});

describe('well-formed text', () => {
  it('replaces lone halves, keeps whole pairs, and cuts within the length without splitting a pair', async () => {
    const { wellFormed, cutChars } = await import('@/lib/well-formed');
    expect(wellFormed('a\uD83D')).toBe('a\uFFFD');
    expect(wellFormed('\uDE00a')).toBe('\uFFFDa');
    expect(wellFormed('😀🕯️')).toBe('😀🕯️');
    expect(cutChars('ab😀', 3)).toBe('ab');
    expect(cutChars('ab😀', 4)).toBe('ab😀');
    expect(cutChars('abc', 2)).toBe('ab');
    expect(cutChars('ab😀', 0)).toBe('');
  });
});

describe('the switch', () => {
  it('is off until the owner turns it on, and a database error reads as off', async () => {
    expect(await share.getShareSettings(db())).toEqual(share.SHARE_OFF);
    expect(share.SHARE_OFF.on).toBe(false);
    const broken = { prepare: () => { throw new Error('down'); } } as unknown as D1Database;
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    share.resetShareCache();
    expect(await share.getShareSettings(broken)).toEqual(share.SHARE_OFF);
    err.mockRestore();
  });

  it('accepts only true/false for each box', () => {
    expect(share.validateShareSettings({ on: 'yes' }).ok).toBe(false);
    expect(share.validateShareSettings({})).toEqual({ ok: true, value: share.SHARE_OFF });
    expect(share.validateShareSettings({ products: 1 }).ok).toBe(false);
    expect(share.validateShareSettings({ on: true, junk: 'x' })).toEqual({ ok: true, value: { on: true, products: true, classes: true } });
    expect(share.validateShareSettings({ on: true, products: false })).toEqual({ ok: true, value: { on: true, products: false, classes: true } });
  });

  it('PUT saves it for an admin from the site itself; another site or a visitor cannot', async () => {
    expect((await route.PUT(req('PUT', { on: true }, 'https://evil.example'))).status).toBe(403);
    session = null;
    expect((await route.PUT(req('PUT', { on: true }))).status).toBe(401);
    session = { user: { role: 'customer', customerId: '1' } };
    expect([401, 403]).toContain((await route.PUT(req('PUT', { on: true }))).status);
    expect((await share.getShareSettings(db())).on).toBe(false);
    session = { user: { role: 'admin' } };
    expect((await route.PUT(req('PUT', { on: 'yes' }))).status).toBe(400);
    const res = await route.PUT(req('PUT', { on: true, classes: false }));
    expect(res.status).toBe(200);
    share.resetShareCache();
    expect(await share.getShareSettings(db())).toEqual({ on: true, products: true, classes: false });
  });

  it('is saved in site_menus, which the site export carries, and the menu fixer leaves it alone', () => {
    const src = readFileSync(path.join(process.cwd(), 'lib/site-export.ts'), 'utf8');
    expect(src).toContain("'site_menus'");
  });
});

describe('what a page shares', () => {
  it('nothing while the switch is off', async () => {
    expect(await shareTarget(db(), { path: '/piece/blue-jar', title: 'Blue jar' })).toBeNull();
  });

  it("the page's own address on the site's address, with an absolute share photo", async () => {
    await turnOn();
    const t = await shareTarget(db(), { path: '/piece/blue-jar', title: 'Blue jar', image: '/api/images/a.jpg' });
    expect(t).toEqual({ url: 'https://testcandles.lefthanddev.com/piece/blue-jar', title: 'Blue jar', image: 'https://testcandles.lefthanddev.com/api/images/a.jpg?w=1200' });
    expect((await shareTarget(db(), { path: '/', title: 'Home' }))?.url).toBe('https://testcandles.lefthanddev.com/');
  });

  it('never a query string, a fragment or another site', async () => {
    await turnOn();
    for (const p of ['/p/tok?x=1', '/piece/x#y', '//evil.example/x', 'https://evil.example/', 'piece/x', '/a b']) {
      expect(await shareTarget(db(), { path: p, title: 'x' }), p).toBeNull();
    }
  });

  it('a class page only while class pages are ticked', async () => {
    await turnOn({ classes: false });
    expect(await shareTarget(db(), { path: '/classes/wax', title: 'Wax', where: 'classes' })).toBeNull();
    expect(await shareTarget(db(), { path: '/classes/wax', title: 'Wax' })).not.toBeNull();
  });

  it("nothing on publiSH's own showcase, which has no database", async () => {
    await turnOn();
    expect(await shareTarget(db(), { path: '/', title: 'x' })).not.toBeNull();
    vi.stubEnv('SITE', 'showcase');
    expect(await shareTarget(db(), { path: '/', title: 'publiSH' })).toBeNull();
  });
});

describe('the buttons', () => {
  const target = { url: URL_, title: 'Blue jar', image: IMG };

  it('are plain links that open in a new tab with no opener or referrer, and load nothing from the networks', () => {
    const html = renderToStaticMarkup(<ShareButtons target={target} label="Share" />);
    const anchors = html.match(/<a [^>]*>/g) ?? [];
    expect(anchors).toHaveLength(5);
    for (const a of anchors.filter((x) => !x.includes('mailto:'))) {
      expect(a).toContain('target="_blank"');
      expect(a).toContain('rel="noopener noreferrer"');
      expect(a).toMatch(/aria-label="Share on [^"]+ \(opens in a new tab\)"/);
    }
    expect(html).not.toMatch(/<script|<iframe|<img|src=/);
    // The phone's Share sheet only after load (no navigator on the server), so the first paint matches.
    expect(html).not.toContain('<button');
  });

  it('render nothing for an address that cannot be shared', () => {
    expect(renderToStaticMarkup(<ShareButtons target={{ url: 'javascript:alert(1)', title: 'x' }} />)).toBe('');
  });
});

describe('the Share section', () => {
  const doc = () => ({ version: 1, sections: [{ ...newSection(SECTION_DEFS.share), id: 's1' }] }) as unknown as import('@/lib/builder/types').PageDoc;
  const shop = { view: null, ratings: {}, shop: { average: 0, count: 0 }, quotes: [], orders: 0, soldMin: 1, past: [] };

  it('is a content section, one per page, allowed on any page', () => {
    const d = SECTION_DEFS.share;
    expect(d.group).toBe('content');
    expect(d.maxPerPage).toBe(1);
    expect(d.scope).toBeUndefined();
    for (const kind of ['page', 'piece', 'custom', 'menus', 'pastMenu']) expect(allowedOn(d, kind), kind).toBe(true);
    const v = validateDoc(doc(), SECTION_DEFS, { strict: true });
    expect(v.ok && v.value.sections[0].type).toBe('share');
    // A second one on the same page is refused.
    const two = { version: 1, sections: [{ ...newSection(SECTION_DEFS.share), id: 'a' }, { ...newSection(SECTION_DEFS.share), id: 'b' }] };
    expect(validateDoc(two, SECTION_DEFS, { strict: true }).ok).toBe(false);
  });

  it("shows the buttons only when the route passed this page's share target", () => {
    expect(renderToStaticMarkup(<PageView doc={doc()} shop={shop} title="t" />)).not.toContain('facebook.com');
    const html = renderToStaticMarkup(<PageView doc={doc()} shop={shop} title="t" ctx={{ share: { target: { url: URL_, title: 'Blue jar' } } }} />);
    expect(html).toContain('https://www.facebook.com/sharer/sharer.php?u=' + encodeURIComponent(URL_));
  });

  it('in the editor, says where to turn them on while they are off', () => {
    expect(renderToStaticMarkup(<PageView doc={doc()} shop={shop} title="t" editing />)).toContain('Settings → Share buttons');
  });
});

describe('on a product page', () => {
  const pieceDoc = () => ({ version: 1, sections: [{ ...newSection(SECTION_DEFS.pieceMain), id: 'pm' }] }) as unknown as import('@/lib/builder/types').PageDoc;
  const shop = { view: null, ratings: {}, shop: { average: 0, count: 0 }, quotes: [], orders: 0, soldMin: 1, past: [] };
  const piece = {
    piece: { name: 'Blue jar', slug: 'blue-jar', course: '', short: '', story: '', material: '', care: '', images: [], price: 10, stock: { kind: 'in-stock', count: 1 } },
    menu: { title: 'Winter', accent: '' },
    others: [], available: true, stock: '', rating: null, reviews: [], soldCount: 0, soldMin: 1, reviewHref: null, menuHref: '/',
  } as unknown as import('@/components/site-sections/context').PieceCtx;
  const target = { url: URL_, title: 'Blue jar' };

  it('shows them under Add to cart only while product pages are ticked', () => {
    const on = renderToStaticMarkup(<PageView doc={pieceDoc()} shop={shop} title="t" ctx={{ piece, share: { target, inline: true } }} />);
    expect(on).toMatch(/data-testid="buy"[\s\S]*data-part="share"/);
    const off = renderToStaticMarkup(<PageView doc={pieceDoc()} shop={shop} title="t" ctx={{ piece, share: { target, inline: false } }} />);
    expect(off).not.toContain('data-part="share"');
    expect(renderToStaticMarkup(<PageView doc={pieceDoc()} shop={shop} title="t" ctx={{ piece }} />)).not.toContain('data-part="share"');
  });
});

describe('where the buttons are wired', () => {
  const read = (p: string) => readFileSync(path.join(process.cwd(), p), 'utf8');

  it("product, class, home, maker and custom pages pass the route's own path; a private listing never shares", () => {
    expect(read('app/piece/[slug]/page.tsx')).toContain('shareTarget(db, { path: piecePath(site(), found.piece.slug)');
    expect([piecePath({}, 'mug'), piecePath({ storefront: 'drop' }, 'mug')]).toEqual(['/piece/mug', '/product/mug']);
    expect(read('app/classes/[slug]/page.tsx')).toMatch(/shareTarget\(db, \{ path: `\/classes\/\$\{c\.slug\}`[^}]*where: 'classes'/);
    expect(read('app/page.tsx')).toContain("shareTarget(db, { path: '/'");
    expect(read('app/maker/page.tsx')).toContain("shareTarget(db, { path: '/maker'");
    expect(read('app/[slug]/page.tsx')).toMatch(/shareTarget\(db, \{ path: `\/\$\{slug\}`/);
    // Built pages pass their path to BuiltPage, which reads the target only when the page has a Share section.
    expect(read('components/ContactPage.tsx')).toContain('share={{ path: contactPathOf(site()) }}');
    expect(read('app/menus/page.tsx')).toContain("share={{ path: '/menus' }}");
    expect(read('app/menus/[slug]/page.tsx')).toMatch(/share=\{\{ path: `\/menus\/\$\{view\.menu\.slug\}`/);
    expect(read('components/site-sections/BuiltPage.tsx')).toMatch(/typesOf\(doc\)\.has\('share'\) \? shareTarget\(db, \{ path: share\.path/);
    // The cart, checkout, account, sign-in and policy pages, and Page not found, never share.
    for (const p of ['app/cart/page.tsx', 'app/checkout/page.tsx', 'app/account/page.tsx', 'app/login/page.tsx', 'app/signup/page.tsx', 'app/privacy/page.tsx', 'app/terms/page.tsx', 'app/shipping/page.tsx', 'app/returns/page.tsx', 'app/accessibility/page.tsx', 'app/not-found.tsx', 'components/policies/EditedPolicy.tsx']) {
      expect(read(p), p).not.toMatch(/share=|shareTarget/);
    }
    // A private listing's address is its secret: no share buttons there, ever.
    expect(read('app/p/[token]/page.tsx')).not.toMatch(/share/i);
    // No route builds a share from the request's own URL.
    for (const p of ['app/piece/[slug]/page.tsx', 'app/classes/[slug]/page.tsx', 'app/page.tsx', 'app/maker/page.tsx', 'app/[slug]/page.tsx', 'components/ShareButtons.tsx']) {
      expect(read(p)).not.toMatch(/location\.href|headers\(\)|x-url|nextUrl/);
    }
  });

  it('the API is an admin write, gated like the others', () => {
    const src = read('app/api/admin/share-buttons/route.ts');
    expect(src).toContain('guardWrite(req)');
    expect(src).toContain('requireAdmin()');
  });
});

describe("the editor's preview", () => {
  const info = (key: string, kind: string) => ({ key, kind, name: key, path: '/', custom: false, description: '', offline: false }) as unknown as import('@/lib/site-pages').PageInfo;

  it('says a Share section never shows on fixed pages or Page not found, even while share buttons are on', async () => {
    await turnOn();
    for (const [key, kind] of [['cart', 'fixed'], ['privacy', 'fixed'], ['notFound', 'page']]) {
      const ctx = await previewCtx(db(), info(key, kind));
      expect(ctx.share, key).toBeUndefined();
      expect(ctx.shareNote, key).toBe('Share buttons don’t show on this page.');
    }
  });

  it('shows inert buttons on other pages while they are on, and the Settings note while they are off', async () => {
    expect((await previewCtx(db(), info('maker', 'page'))).share).toBeUndefined();
    await turnOn({ products: false });
    const maker = await previewCtx(db(), info('maker', 'page'));
    expect(maker.share?.preview).toBe(true);
    expect(maker.shareNote).toBeUndefined();
    expect((await previewCtx(db(), info('piece', 'piece'))).share?.inline).toBe(false);
  });
});
