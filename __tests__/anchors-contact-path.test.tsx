// Section link names (Section.anchor), a contact page at /contact for a site that keeps it there
// (lib/contact-path.ts), and six buttons on a Feed list. Made-up sites only.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import { SITES, type SiteConfig } from '@/lib/sites';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('next/link', () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));

// A made-up portfolio rebuilt from an older site that had its contact page at /contact.
const teststudio: SiteConfig = {
  key: 'teststudio',
  name: 'Test Studio',
  description: 'A one-person studio that makes small tools.',
  logo: null,
  wordmark: null,
  emailFrom: { email: 'orders@lefthanddev.com', name: 'Test Studio' },
  emailTagline: 'Small tools',
  contactForm: null,
  contactFields: [],
  contactPath: '/contact',
  businessKind: 'services',
  homeTemplate: 'portfolio',
  noShop: true,
  footerTagline: 'Small tools',
  legal: {
    businessName: 'Test Studio',
    supportEmail: 'hello@teststudio.example',
    mailingAddress: '[Mailing address: city, CA ZIP]',
    damageReportDays: 14,
    inStockShipDays: 3,
    pickupHoldDays: 30,
    siteUrl: 'https://teststudio.lefthanddev.com',
    updated: 'December 11, 2026',
  },
};
(SITES as Record<string, SiteConfig>).teststudio = teststudio;
await import('./helpers/test-sites');

const { contactPathOf, toContactPath, queryString, CONTACT_PATHS } = await import('@/lib/contact-path');
const { setSiteKey } = await import('@/lib/site');
const { sitemapPaths } = await import('@/lib/sitemap');
const { isGatedPath } = await import('@/lib/shop-gate');
const { showcaseGate, showcaseRequest, SHOWCASE_NOT_FOUND_PATH, PUBLISH_GALLERY } = await import('@/lib/showcase');
const { siteLinks } = await import('@/components/site-sections/links');
const { builtInMenus } = await import('@/lib/site-menus');
const { getPageInfo } = await import('@/lib/site-pages');
const { ROUTE_SLUGS } = await import('@/lib/page-slugs');
const { validateDoc, anchorProblem, RESERVED_ANCHORS } = await import('@/lib/builder/validate');
const { duplicateSection, newSection } = await import('@/lib/builder/ops');
const { stripShared, resolveShared, unlinkEverywhere } = await import('@/lib/builder/shared');
const { SECTION_DEFS } = await import('@/components/site-sections/defs');
const { default: PageView } = await import('@/components/site-sections/render');
const { sampleShopData } = await import('@/components/site-sections/sample-shop');
const customRoute = await import('@/app/custom/page');
const contactRoute = await import('@/app/contact/page');

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  setSiteKey('teststudio');
});

/** What Next's redirect()/notFound() threw: its digest ('' when nothing was thrown). */
async function thrown(run: () => unknown): Promise<string> {
  try {
    await run();
    return '';
  } catch (e) {
    return String((e as { digest?: string }).digest ?? e);
  }
}

const slugRoute = await import('@/app/[slug]/page');

describe('the old /about and /contact addresses', () => {
  it('no longer redirect for every site from next.config (a site may have its own page there)', () => {
    const cfg = readFileSync('next.config.ts', 'utf8');
    expect(cfg).not.toMatch(/source: "\/contact"/);
    expect(cfg).not.toMatch(/source: "\/about"/);
    expect(cfg).not.toMatch(/source: "\/products"/);
  });

  // /products used to be redirected by next.config for every site. A drop shop now has a list of its own there, so
  // the page decides at run time: every other site still goes to its home page, tags and all.
  it('/products still sends visitors home on a site with no list of its own', async () => {
    const products = (await import('@/app/products/page')).default;
    const run = (q: Record<string, string> = {}) => products({ searchParams: Promise.resolve(q) });
    expect(await thrown(() => run())).toBe('NEXT_REDIRECT;replace;/;307;');
    expect(await thrown(() => run({ utm_source: 'card' }))).toBe('NEXT_REDIRECT;replace;/?utm_source=card;307;');
  });

  it('/about shows the site’s own page called about, else sends visitors to /maker (307, as it always has)', async () => {
    const run = (slug: string, q: Record<string, string> = {}) => slugRoute.default({ params: Promise.resolve({ slug }), searchParams: Promise.resolve(q) });
    expect(await thrown(() => run('about'))).toBe('NEXT_REDIRECT;replace;/maker;307;');
    expect(await thrown(() => run('about', { utm_source: 'card', x: 'a b' }))).toBe('NEXT_REDIRECT;replace;/maker?utm_source=card&x=a+b;307;');
    expect(await thrown(() => run('elsewhere'))).toMatch(/^NEXT_HTTP_ERROR_FALLBACK;404|^NEXT_NOT_FOUND/);
    const doc = JSON.stringify({ version: 1, sections: [{ id: 'a', type: 'text', content: { title: 'About', body: 'Words' }, layout: {} }] });
    sqlite.prepare("INSERT INTO site_pages (key, slug, title, description, starter, published, published_at, created_at) VALUES ('c-about1', 'about', 'About', '', 'blank', ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)").run(doc);
    expect(await thrown(() => run('about'))).toBe('');
  });
});

describe('where the contact page lives', () => {
  it('is /contact only when the site says exactly that, from a fixed list', () => {
    expect(CONTACT_PATHS).toEqual(['/custom', '/contact']);
    expect(contactPathOf({ contactPath: '/contact' })).toBe('/contact');
    for (const v of [undefined, null, '/custom', '/contact/', '/Contact', 'contact', 'https://evil.example/contact', '//contact', ['/contact'], 1]) {
      expect(contactPathOf({ contactPath: v }), JSON.stringify(v)).toBe('/custom');
    }
    expect(contactPathOf(null)).toBe('/custom');
  });

  it('moves /custom links (with their ?query or #part) and nothing else', () => {
    expect(toContactPath('/custom', '/contact')).toBe('/contact');
    expect(toContactPath('/custom#form', '/contact')).toBe('/contact#form');
    expect(toContactPath('/custom?topic=repair', '/contact')).toBe('/contact?topic=repair');
    for (const h of ['/customer', '/x/custom', 'https://a.example/custom', '/']) expect(toContactPath(h, '/contact'), h).toBe(h);
    expect(toContactPath('/custom#form', '/custom')).toBe('/custom#form');
  });

  it('keeps the whole query on the move', () => {
    expect(queryString({})).toBe('');
    expect(queryString({ topic: 'repair', piece: undefined })).toBe('?topic=repair');
    expect(queryString({ a: ['1', '2'], b: 'x y&z' })).toBe('?a=1&a=2&b=x+y%26z');
  });

  it('/custom answers 308 to /contact, query kept, on such a site; serves the page on any other', async () => {
    const run = (q: Record<string, string>) => customRoute.default({ searchParams: Promise.resolve(q) });
    expect(await thrown(() => run({ topic: 'repair' }))).toBe('NEXT_REDIRECT;replace;/contact?topic=repair;308;');
    expect(await thrown(() => run({}))).toBe('NEXT_REDIRECT;replace;/contact;308;');
    setSiteKey('testclub');
    expect(await thrown(() => run({ topic: 'repair' }))).toBe('');
  });

  it('/contact serves the page on such a site and sends visitors on to /custom (307, as it always has) on any other', async () => {
    const run = () => contactRoute.default({ searchParams: Promise.resolve({ topic: 'repair' }) });
    expect(await thrown(run)).toBe('');
    expect(await contactRoute.generateMetadata()).toMatchObject({ openGraph: { url: expect.stringMatching(/\/contact$/) } });
    setSiteKey('testclub');
    // As next.config.ts redirects() did before: temporary (307), query kept.
    expect(await thrown(run)).toBe('NEXT_REDIRECT;replace;/custom?topic=repair;307;');
    expect(await thrown(() => contactRoute.default({ searchParams: Promise.resolve({}) }))).toBe('NEXT_REDIRECT;replace;/custom;307;');
    expect(await contactRoute.generateMetadata()).toEqual({});
  });

  it('is in the sitemap at its own address', async () => {
    const at = await sitemapPaths(d1(sqlite) as never, { contactPath: '/contact' }, {} as never);
    expect(at).toContain('/contact');
    expect(at).not.toContain('/custom');
    const usual = await sitemapPaths(d1(sqlite) as never, {}, {} as never);
    expect(usual).toContain('/custom');
    expect(usual).not.toContain('/contact');
  });

  it('stays open while the site is offline only where the contact page lives (like /custom); gated anywhere else', () => {
    expect(isGatedPath('/contact', '/contact')).toBe(false);
    expect(isGatedPath('/contact/', '/contact')).toBe(false);
    expect(isGatedPath('/contact')).toBe(true);
    expect(isGatedPath('/contact', '/custom')).toBe(true);
    for (const cp of ['/custom', '/contact'] as const) {
      expect(isGatedPath('/custom', cp), cp).toBe(false);
      expect(isGatedPath('/contacts', cp), cp).toBe(true);
      expect(isGatedPath('/about', cp), cp).toBe(true);
    }
  });

  it('is not a page of publiSH’s own showcase: it is the styled 404 like any other page address it lacks', () => {
    // The gate lets it through and custom-worker.js hands the app the not-found address (lib/showcase.ts showcaseRequest).
    expect(showcaseGate(new Request('https://publish.example/contact'))).toBeNull();
    expect(new URL(showcaseRequest(new Request('https://publish.example/contact')).url).pathname).toBe(SHOWCASE_NOT_FOUND_PATH);
    // The admin and the API still go to the gallery.
    const res = showcaseGate(new Request('https://publish.example/admin/settings'));
    expect(res?.status).toBe(302);
    expect(res?.headers.get('location')).toBe(PUBLISH_GALLERY);
  });

  it('is where the site’s links, built-in menus and the editor’s View page go', async () => {
    expect(siteLinks(teststudio).some((l) => l.href === '/contact')).toBe(true);
    expect(siteLinks(teststudio).some((l) => l.href.startsWith('/custom'))).toBe(false);
    const menus = builtInMenus(teststudio);
    expect(menus.header.map((l) => l.href)).toContain('/contact');
    // One Contact link in each menu, to the page itself: address, hours and the form are all on it.
    expect(menus.footer.items.filter((l) => l.href.startsWith('/contact')).map((l) => l.href)).toEqual(['/contact']);
    expect((await getPageInfo(d1(sqlite) as never, 'custom'))?.path).toBe('/contact');
    setSiteKey('testclub');
    expect((await getPageInfo(d1(sqlite) as never, 'custom'))?.path).toBe('/custom');
    expect(builtInMenus((SITES as Record<string, SiteConfig>).testclub).header.map((l) => l.href)).toContain('/custom');
  });

  it('is an address of the site itself: no page of the owner’s or redirect can take it', () => {
    expect(ROUTE_SLUGS.has('contact')).toBe(true);
    // Every top-level folder of app/ that is an address is in ROUTE_SLUGS.
    const dirs = readdirSync('app', { withFileTypes: true }).filter((d) => d.isDirectory() && !/^[([]/.test(d.name)).map((d) => d.name);
    expect(dirs.filter((d) => !ROUTE_SLUGS.has(d))).toEqual([]);
  });
});

// ── Link names ──────────────────────────────────────────────────────────────────────────────────────

const text = (id: string, anchor?: unknown) => {
  const s = newSection(SECTION_DEFS.text);
  return { ...s, id, ...(anchor === undefined ? {} : { anchor }) };
};
const check = (sections: unknown[]) => validateDoc({ version: 1, sections } as never, SECTION_DEFS, { strict: true });

describe('a section’s link name', () => {
  it('is kept when it is a plain name, and left out when empty', () => {
    const v = check([text('a', 'projects'), text('b', ''), text('c')]);
    expect(v.ok).toBe(true);
    const s = (v as { value: { sections: { anchor?: string }[] } }).value.sections;
    expect(s.map((x) => x.anchor)).toEqual(['projects', undefined, undefined]);
    expect(s.map((x) => 'anchor' in x)).toEqual([true, false, false]);
  });

  it('is refused unless it is lower-case letters, digits and hyphens starting with a letter, at most 40', () => {
    for (const bad of ['Projects', '1st', '-a', 'a b', 'a_b', 'a.b', 'é', 'a'.repeat(41), 'a#b', '<x>']) {
      expect(check([text('a', bad)]), bad).toMatchObject({ ok: false, error: expect.stringMatching(/link name is lower-case/) });
    }
    for (const bad of [1, true, {}, ['a']]) expect(check([text('a', bad)]).ok, JSON.stringify(bad)).toBe(false);
  });

  it('is refused when it names what every object has, or an id the page already uses', () => {
    for (const bad of ['constructor', 'prototype']) expect(check([text('a', bad)]), bad).toMatchObject({ ok: false, error: expect.stringMatching(/used by the page itself/) });
    expect(anchorProblem('__proto__')).not.toBeNull();
    // Lower-case names aren't Object's own (valueOf, toString): those are fine.
    expect(check([text('a', 'valueof'), text('b', 'tostring')]).ok).toBe(true);
    for (const r of RESERVED_ANCHORS) expect(check([text('a', r)]), r).toMatchObject({ ok: false, error: expect.stringMatching(/used by the page itself/) });
  });

  it('is once a page, including on a shared section’s placement', () => {
    expect(check([text('a', 'x'), text('b', 'x')])).toMatchObject({ ok: false, error: expect.stringMatching(/already called #x/) });
    const shared = { id: 'sh', type: 'text', shared: 'sh-abc123def456', anchor: 'x', content: {}, layout: {} };
    expect(check([text('a', 'x'), shared]).ok).toBe(false);
    const v = check([shared]);
    expect(v.ok).toBe(true);
    expect((v as { value: { sections: { anchor?: string }[] } }).value.sections[0].anchor).toBe('x');
  });

  it('becomes the section’s id on the page; a section with its own id keeps it', () => {
    const doc = { version: 1, sections: [{ ...text('a', 'projects'), content: { title: 'Hi', body: 'Words' } }] };
    const out = renderToStaticMarkup(<PageView doc={doc as never} shop={sampleShopData('shop', 'T')} title="T" />);
    expect(out).toMatch(/<section id="projects"[^>]*data-sid="a"/);
    const news = { ...newSection(SECTION_DEFS.newsletter), id: 'n', anchor: 'mail' };
    const out2 = renderToStaticMarkup(<PageView doc={{ version: 1, sections: [news] } as never} shop={sampleShopData('shop', 'T')} title="T" />);
    expect(out2).toContain('id="newsletter"');
    expect(out2).not.toContain('id="mail"');
  });

  it('is not copied when the section is duplicated', () => {
    const doc = { version: 1, sections: [text('a', 'projects')] };
    const { doc: next, id } = duplicateSection(doc as never, 'a');
    const copy = next.sections.find((s) => s.id === id)!;
    expect(copy.anchor).toBeUndefined();
    expect(next.sections.find((s) => s.id === 'a')!.anchor).toBe('projects');
  });

  it('belongs to the page’s placement of a shared section: kept when stored, shown and unlinked', () => {
    const placed = { id: 'p', type: 'text', shared: 'sh-abc123def456', anchor: 'key', content: { title: 'x' }, layout: {} };
    const doc = { version: 1, sections: [placed] };
    expect(stripShared(doc as never).sections[0].anchor).toBe('key');
    const body = { content: { title: 'Shared words', body: '' }, layout: {} };
    expect(resolveShared(doc as never, { 'sh-abc123def456': { type: 'text', body } }).sections[0].anchor).toBe('key');
    expect(unlinkEverywhere(doc as never, 'sh-abc123def456', body as never).sections[0].anchor).toBe('key');
  });
});

describe('Feed list buttons', () => {
  const feed = (n: number) => {
    const s = newSection(SECTION_DEFS.feedList);
    s.content = { ...s.content, url: 'https://feeds.example/apps.json', buttons: Array.from({ length: n }, (_, i) => ({ label: `B${i}`, href: '{url}', style: 'text', when: '' })) } as typeof s.content;
    return { version: 1, sections: [s] };
  };
  it('can be six, not seven', () => {
    expect(validateDoc(feed(6) as never, SECTION_DEFS, { strict: true }).ok).toBe(true);
    expect(validateDoc(feed(7) as never, SECTION_DEFS, { strict: true }).ok).toBe(false);
  });
});
