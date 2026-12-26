// Links to paths another app serves on a site's address (lib/other-paths.ts, lib/sites.ts otherPaths) are plain <a>:
// never prefetched or routed in the page by Next.js's <Link>. Everything else, and every link on a site without
// otherPaths, stays a <Link> exactly as before. Made-up sites only.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SITES, type SiteConfig } from '@/lib/sites';
import './helpers/test-sites';

// Server markup can't tell <Link> from <a>: the mock marks every <Link>.
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: React.ReactNode }) => (
    <a data-next-link="" href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('next/navigation', () => ({ usePathname: () => '/' }));

const OTHER = ['/signup', '/apps/', '/privacy', '/terms', '/switcher/'];
(SITES as Record<string, SiteConfig>).testlinks = { ...(SITES as Record<string, SiteConfig>).testclub, key: 'testlinks', name: 'Test Links', otherPaths: OTHER };

const { isOtherPath, isOtherPathPrefix } = await import('@/lib/other-paths');
const { setSiteKey, publicSite } = await import('@/lib/site');
const { default: SiteProvider } = await import('@/components/SiteProvider');
const { CartProvider } = await import('@/lib/cart');
const { default: Header } = await import('@/components/Header');
const { default: Footer } = await import('@/components/Footer');
const { default: PageView } = await import('@/components/site-sections/render');
const { default: RichBody } = await import('@/components/builder/RichBody');
const { newSection } = await import('@/lib/builder/ops');
const { SECTION_DEFS } = await import('@/components/site-sections/defs');
const { sampleShopData } = await import('@/components/site-sections/sample-shop');

afterEach(() => setSiteKey(undefined));

const OUT = ['/signup', '/signup?ref=x', '/apps/rashio', 'https://lefthanddev.example/apps/rashio#top', 'https://other.example/signup', '/privacy', '/privacy/request', '/terms', '/switcher/', '/switcher/x.js'];
const IN = ['/', '/about', '/apps', '/apps?x=/apps/', '/contact', '/accessibility', '#apps', '?signup', 'signup', '/cart', '/account', 'https://lefthanddev.example/about'];

describe('which links go to another app', () => {
  it('a path, or an address with that path on any host, by prefix as a zone route matches', () => {
    for (const h of OUT) expect(isOtherPath(h, OTHER), h).toBe(true);
    for (const h of IN) expect(isOtherPath(h, OTHER), h).toBe(false);
  });

  it('never on a site without otherPaths, never for a bad entry', () => {
    for (const h of OUT) {
      expect(isOtherPath(h, undefined), h).toBe(false);
      expect(isOtherPath(h, []), h).toBe(false);
    }
    expect(isOtherPath('/x', ['/'])).toBe(false);
    expect(isOtherPath('/a/b', ['/a//'])).toBe(false);
    expect(isOtherPath('/a/../b', ['/a/..'])).toBe(false);
    expect(isOtherPath('/x', ['x'])).toBe(false);
    expect(isOtherPath(42, OTHER)).toBe(false);
    expect(isOtherPathPrefix('/apps/')).toBe(true);
  });
});

/** Each link's href and whether it is a <Link>. */
const links = (html: string) => [...html.matchAll(/<a ([^>]*)>/g)].map((m) => ({ href: /href="([^"]*)"/.exec(m[1])?.[1]?.replace(/&amp;/g, '&'), next: m[1].includes('data-next-link') }));
const kind = (html: string, href: string) => links(html).filter((l) => l.href === href).map((l) => (l.next ? 'Link' : 'a'));

const NAV = [...OUT, ...IN.filter((h) => h.startsWith('/') || h.startsWith('http') || h.startsWith('#'))].map((href, i) => ({ label: `L${i}`, href }));
const shop = sampleShopData('boosters', 'Cedar Valley Ag Boosters');
function page() {
  const list = newSection(SECTION_DEFS.linkList);
  list.content = { items: NAV.map((l) => ({ link: l })) };
  return { version: 1 as const, sections: [list] };
}
// Rich text already makes every absolute address a plain <a> (RichBody), on every site: only paths here.
const RICH = NAV.filter((l) => !l.href.startsWith('http')).map((l) => `[${l.label}](${l.href})`).join(' ');

function render(siteKey: string) {
  setSiteKey(siteKey);
  return renderToStaticMarkup(
    <SiteProvider site={publicSite()}>
      <CartProvider>
        <Header nav={NAV} />
        <PageView doc={page()} shop={shop} title="Test" />
        <RichBody src={RICH} />
        <Footer studio={{ heading: 'Pages', items: NAV, tagline: '' }} />
        <Footer studio={{ heading: 'Pages', items: NAV, tagline: '', layout: 'line' }} />
      </CartProvider>
    </SiteProvider>,
  );
}

describe('the rendered page', () => {
  it('a site with otherPaths: links to them are plain, in the header, sections, rich text and both footers', () => {
    const html = render('testlinks');
    for (const href of OUT) {
      const k = kind(html, href);
      // Header (bar and sheet), the link list, rich text (paths), two footers: each at least once, none a <Link>.
      expect(k.length, href).toBeGreaterThanOrEqual(href.startsWith('http') ? 4 : 5);
      expect(k.every((x) => x === 'a'), `${href}: ${k}`).toBe(true);
    }
    for (const href of ['/', '/about', '/apps', '/contact', '/accessibility', '#apps', '/cart', 'https://lefthanddev.example/about']) {
      const k = kind(html, href);
      expect(k.length, href).toBeGreaterThan(0);
      expect(k.every((x) => x === 'Link'), `${href}: ${k}`).toBe(true);
    }
    // The footer's own policy links too.
    expect(kind(html, '/shipping').every((x) => x === 'Link')).toBe(true);
  });

  it('every other site: the same page, every link still a <Link>', () => {
    for (const key of ['testclub', 'testdiner', 'testcandles']) {
      const html = render(key);
      const all = links(html).filter((l) => l.href && !/^(mailto:|tel:)/.test(l.href) && !/^https?:\/\/(?!lefthanddev\.example)/.test(l.href));
      expect(all.length, key).toBeGreaterThan(40);
      expect(all.filter((l) => !l.next).map((l) => l.href), key).toEqual([]);
    }
  });
});

describe('every content component goes through SiteLink', () => {
  it('none imports next/link itself', () => {
    for (const f of ['components/Header.tsx', 'components/Footer.tsx', 'components/site-sections/render.tsx', 'components/site-sections/render-pages.tsx', 'components/builder/RichBody.tsx', 'components/menu/MenuCard.tsx']) {
      const src = readFileSync(path.join(process.cwd(), f), 'utf8');
      expect(src, f).not.toMatch(/from ['"]next\/link['"]/);
      expect(src, f).toMatch(/from ['"]@\/components\/SiteLink['"]/);
    }
  });
});
