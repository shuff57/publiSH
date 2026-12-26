// Page builder, phase 4: every page has a layout. Piece and past menu pages share one each; fixed
// pages (cart, checkout, policies) keep their own part, which can be moved but never removed.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { role: 'admin' } }) }));

const { validateDoc, allowedOn, requiredFor } = await import('@/lib/builder/validate');
const { newSection } = await import('@/lib/builder/ops');
const { SECTION_DEFS, OWNS_H1 } = await import('@/components/site-sections/defs');
const { defaultDoc, PAGE_INFO, PAGE_KEYS } = await import('@/components/site-sections/defaults');
const { mainHeadingId } = await import('@/components/site-sections/render');
const { getPageInfo } = await import('@/lib/site-pages');
const { SAMPLE_MAKER } = await import('@/lib/maker');
const { IMAGE_URL } = await import('@/lib/catalog-validate');
const route = await import('@/app/api/admin/pages/[key]/route');

const opts = (kind: string, strict = true) => ({ strict, kind, isImageUrl: (u: string) => IMAGE_URL.test(u) });

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
});

describe('every built-in page', () => {
  it('starts from a layout that is valid for its kind of page', () => {
    for (const key of PAGE_KEYS) {
      const kind = PAGE_INFO[key].kind;
      const v = validateDoc(defaultDoc(key, SAMPLE_MAKER), SECTION_DEFS, opts(kind));
      expect(v.ok, `${key}: ${v.ok ? '' : v.error}`).toBe(true);
    }
  });

  it('every route folder that shows a public page is on the list', () => {
    const routed = ['custom', 'menus', 'cart', 'checkout', 'account', 'login', 'signup', 'shipping', 'returns', 'privacy', 'terms', 'accessibility'];
    // The contact page ("custom") is drawn by components/ContactPage.tsx, at /custom and, for a site that keeps it there,
    // /contact (lib/contact-path.ts).
    const fileFor = (r: string) => (r === 'custom' ? 'components/ContactPage.tsx' : `app/${r}/page.tsx`);
    for (const r of routed) {
      expect((PAGE_KEYS as readonly string[]).includes(r), r).toBe(true);
      expect(readFileSync(fileFor(r), 'utf8'), r).toMatch(new RegExp(`BuiltPage pageKey="${r}"`));
    }
    for (const route of ['app/custom/page.tsx', 'app/contact/page.tsx']) expect(readFileSync(route, 'utf8'), route).toMatch(/<ContactPage /);
    expect(readFileSync('app/piece/[slug]/page.tsx', 'utf8')).toMatch(/BuiltPage pageKey="piece"/);
    expect(readFileSync('app/menus/[slug]/page.tsx', 'utf8')).toMatch(/BuiltPage pageKey="pastMenu"/);
  });

  it('the policy wording stays in the policy pages, not in an editable layout', () => {
    for (const r of ['privacy', 'terms', 'returns', 'shipping', 'accessibility']) {
      // The words live in components/policies (so the policy picker can copy them); each still is a LegalPage.
      const body = { privacy: 'PrivacyBody', terms: 'TermsBody', returns: 'ReturnsBody', shipping: 'ShippingBody' }[r];
      const file = body ? `components/policies/${body}.tsx` : `app/${r}/page.tsx`;
      expect(readFileSync(file, 'utf8')).toMatch(/<LegalPage title=/);
      expect(PAGE_INFO[r as keyof typeof PAGE_INFO].kind).toBe('fixed');
    }
  });
});

describe('fixed parts and page kinds', () => {
  it('a fixed part is required once and cannot be hidden, doubled or removed', () => {
    const doc = defaultDoc('privacy', SAMPLE_MAKER);
    const extra = newSection(SECTION_DEFS.cta);
    expect(validateDoc({ sections: [extra, ...doc.sections] }, SECTION_DEFS, opts('fixed')).ok).toBe(true);
    expect(validateDoc({ sections: [extra] }, SECTION_DEFS, opts('fixed', false))).toMatchObject({ ok: false, error: 'This page needs its own part, “The page itself”, exactly once.' });
    expect(validateDoc({ sections: [{ ...doc.sections[0], hidden: true }] }, SECTION_DEFS, opts('fixed', false))).toMatchObject({ ok: false, error: expect.stringMatching(/cannot be hidden/) });
    expect(validateDoc({ sections: [doc.sections[0], { ...doc.sections[0], id: 'core2' }] }, SECTION_DEFS, opts('fixed', false)).ok).toBe(false);
  });

  it('a page part belongs to its own kind of page only', () => {
    const piece = defaultDoc('piece', SAMPLE_MAKER);
    expect(validateDoc({ sections: [...defaultDoc('home', SAMPLE_MAKER).sections, piece.sections[1]] }, SECTION_DEFS, opts('page', false))).toMatchObject({
      ok: false,
      error: expect.stringMatching(/cannot go on this page/),
    });
    expect(allowedOn(SECTION_DEFS.text, 'piece')).toBe(true);
    expect(allowedOn(SECTION_DEFS.pieceReviews, 'page')).toBe(false);
    expect(requiredFor(SECTION_DEFS, 'piece')).toEqual(['pieceMain']);
    expect(requiredFor(SECTION_DEFS, 'page')).toEqual([]);
  });

  it('the piece layout can lose its reviews and gain a section, but not lose the photos and Add to cart', () => {
    const [main, reviews] = defaultDoc('piece', SAMPLE_MAKER).sections;
    const care = newSection(SECTION_DEFS.text);
    expect(validateDoc({ sections: [care, main] }, SECTION_DEFS, opts('piece')).ok).toBe(true);
    expect(validateDoc({ sections: [reviews] }, SECTION_DEFS, opts('piece', false)).ok).toBe(false);
  });

  it("a page's own part keeps the main heading wherever it is moved", () => {
    const doc = defaultDoc('piece', SAMPLE_MAKER);
    const hero = { ...newSection(SECTION_DEFS.hero), id: 'h' };
    expect(mainHeadingId({ ...doc, sections: [hero, ...doc.sections] })).toBe('piece-main');
    for (const t of OWNS_H1) expect(SECTION_DEFS[t], t).toBeDefined();
  });
});

describe('saving a layout', () => {
  const req = (method: string, body: unknown) =>
    new Request('http://localhost/api/admin/pages/x', { method, headers: { 'Content-Type': 'application/json', origin: 'http://localhost' }, body: JSON.stringify(body) });
  const ctx = (key: string) => ({ params: Promise.resolve({ key }) });

  it('the API checks a page against its own kind', async () => {
    const checkout = defaultDoc('checkout', SAMPLE_MAKER);
    expect((await route.POST(req('POST', { doc: checkout, revision: null }), ctx('checkout'))).status).toBe(200);
    const res = await route.PUT(req('PUT', { doc: { sections: [] } }), ctx('checkout'));
    expect(res.status).toBe(400);
    expect((await route.PUT(req('PUT', { doc: defaultDoc('piece', SAMPLE_MAKER) }), ctx('home'))).status).toBe(400);
    expect(await getPageInfo(d1(sqlite), 'privacy')).toMatchObject({ kind: 'fixed', core: 'The privacy policy' });
  });
});

describe('the page-not-found page', () => {
  it('is a built-in page the owner can lay out, with its address reserved and kept out of search', async () => {
    const { RESERVED_SLUGS } = await import('@/lib/page-slugs');
    expect(PAGE_INFO.notFound.kind).toBe('page');
    expect(RESERVED_SLUGS.has('not-found')).toBe(true);
    const doc = defaultDoc('notFound', SAMPLE_MAKER);
    expect(JSON.stringify(doc)).not.toMatch(/bespoke|menu|maker|piece/i);
    expect(readFileSync('app/not-found.tsx', 'utf8')).toMatch(/BuiltPage pageKey="notFound"/);
    // Read per request (one build serves every site), so never prerendered with one site's words.
    expect(readFileSync('app/not-found.tsx', 'utf8')).toMatch(/await connection\(\)/);
    expect(readFileSync('app/api/admin/pages/[key]/route.ts', 'utf8')).toMatch(/info\.key !== 'notFound'/);
  });
});
