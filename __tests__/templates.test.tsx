// Templates (Admin → Pages → Templates, and a new site's first Home) must publish exactly as they
// are, work on any site, and never carry 4U3D's words or another site's photos.
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { validateDoc } from '@/lib/builder/validate';
import { SECTION_DEFS } from '@/components/site-sections/defs';
import { TEMPLATES, TEMPLATE_CATEGORIES, isTemplateKey, templateDoc } from '@/components/site-sections/templates';
import { checkLook } from '@/lib/site-theme';
import { IMAGE_URL } from '@/lib/catalog-validate';
import { SITES } from '@/lib/sites';
import { hasSampleMenu } from '@/components/site-sections/sample-shop';
import { setSiteKey } from '@/lib/site';

afterEach(() => setSiteKey(undefined));

const images = (v: unknown): string[] =>
  typeof v === 'string' ? (v.startsWith('/templates/') ? [v] : []) : v && typeof v === 'object' ? Object.values(v).flatMap(images) : [];

describe('templates', () => {
  for (const t of TEMPLATES) {
    it(`${t.label} publishes as it is, on any site`, () => {
      const doc = templateDoc(t.key, 'Corner Bakery');
      const v = validateDoc(doc, SECTION_DEFS, { strict: true, isImageUrl: (u) => IMAGE_URL.test(u), kind: 'page', look: checkLook });
      expect(v.ok, v.ok ? '' : v.error).toBe(true);
      // Nothing is lost in validation, and a designed template brings a look that passes as a site style.
      if (v.ok) expect(v.value.sections.map((s) => s.id)).toEqual(doc.sections.map((s) => s.id));
      expect(!!doc.look, 'ownLook').toBe(t.ownLook);
      if (doc.look) expect(v.ok && v.value.look).toEqual(doc.look);
      const ids = doc.sections.map((s) => s.id);
      expect(new Set(ids).size).toBe(ids.length);
      const json = JSON.stringify(doc);
      expect(json).toContain('Corner Bakery');
      expect(json).not.toMatch(/4U3D|3D4U|3D[- ]print|example/i);
      for (const src of images(doc)) expect(statSync(join('public', src)).isFile(), src).toBe(true);
      // The gallery card's screenshot (scripts/template-previews.ts) exists for every designed one.
      if (t.ownLook) expect(statSync(join('public/templates/previews', `${t.key}.webp`)).isFile(), t.key).toBe(true);
      // Only general sections, plus the shop's menu sections, which every site has and which show
      // sample products beside the sample business (components/site-sections/sample-shop.ts).
      for (const s of doc.sections) expect(SECTION_DEFS[s.type].group === 'shop' ? s.type : 'ok').toMatch(/^(ok|menuCard|menuHero|pieceGallery|pastMenus|products)$/);
      if (doc.sections.some((s) => SECTION_DEFS[s.type].group === 'shop')) expect(hasSampleMenu(t.key), `${t.key} sample menu`).toBe(true);
    });
  }

  it('at least four designed templates in each kind of business, each with a different look', () => {
    for (const c of TEMPLATE_CATEGORIES.filter((c) => c.key !== 'simple')) {
      expect(TEMPLATES.filter((t) => t.category === c.key).length, c.key).toBeGreaterThanOrEqual(4);
    }
    const looks = TEMPLATES.filter((t) => t.ownLook).map((t) => JSON.stringify(templateDoc(t.key, 'x').look));
    expect(new Set(looks).size).toBe(looks.length);
  });

  it('every site starts from a template that exists, or 4U3D’s own Home', () => {
    for (const s of Object.values(SITES)) expect(s.homeTemplate === null || isTemplateKey(s.homeTemplate), s.key).toBe(true);
    expect(SITES['3d4u'].homeTemplate).toBeNull();
  });

  it('a site’s footer line is its own', async () => {
    const { getSiteMenus, resetMenusCache, DEFAULT_MENUS } = await import('@/lib/site-menus');
    const empty = { prepare: () => ({ all: async () => ({ results: [] }) }) } as unknown as D1Database;
    resetMenusCache();
    expect((await getSiteMenus(empty)).footer.tagline).toBe(DEFAULT_MENUS.footer.tagline);
    setSiteKey('example');
    resetMenusCache();
    expect((await getSiteMenus(empty)).footer.tagline).toBe(SITES.example.footerTagline);
    resetMenusCache();
  });
});

describe('hero moving photo', () => {
  it('plays only a video file on this site', async () => {
    const { HERO_VIDEO } = await import('@/components/site-sections/render');
    for (const ok of ['/api/images/products/cn/candle.mp4', '/videos/loop.webm']) expect(HERO_VIDEO.test(ok), ok).toBe(true);
    for (const bad of ['https://evil.test/a.mp4', '//evil.test/a.mp4', '/a.mp4?x=1', '/a.mov', 'javascript:alert(1)//.mp4', '/a b.mp4']) expect(HERO_VIDEO.test(bad), bad).toBe(false);
  }, 20_000); // A cold import of the whole section renderer: slow when the suite runs in parallel.
});

describe('the lifted plus', () => {
  it('lifts a plus between capitals or figures, and nothing else', async () => {
    const { liftPlus } = await import('@/components/LiftPlus');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const html = (t: string) => renderToStaticMarkup(<>{liftPlus(t)}</>);
    expect(html('A+B Studio')).toBe('A<span class="lift-plus">+</span>B Studio');
    expect(html('A + B')).toBe('A <span class="lift-plus">+</span> B');
    for (const t of ['Fall scents', 'one+two', 'C+', '+N', 'Google+']) expect(html(t), t).not.toContain('lift-plus');
  });
});
