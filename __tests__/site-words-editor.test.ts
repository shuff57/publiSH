// The editor and Admin → Pages speak each site's words: 4U3D's stay exactly as they were, a candle shop or
// a restaurant never reads "The maker", "Bespoke pieces & repairs" or "Piece pages".
import { describe, expect, it } from 'vitest';
import { PAGE_GROUPS, PAGE_INFO, PAGE_KEYS, pageGroups, pageInfo } from '@/components/site-sections/defaults';
import { SITE_LINKS, siteLinks } from '@/components/site-sections/links';
import { shopWords } from '@/lib/shop-words';
import { SITES as ALL, type SiteConfig } from '@/lib/sites';
import './helpers/test-sites';
import type { TEST_SITES } from './helpers/test-sites';

const SITES = ALL as unknown as Record<keyof typeof ALL | keyof typeof TEST_SITES, SiteConfig>;

const MAKER_WORDS = /maker|bespoke|piece|repair|seasonal/i;

describe("4U3D's words are unchanged", () => {
  const w = shopWords(SITES['4u3d']);
  it('page names, groups and links', () => {
    for (const k of PAGE_KEYS) expect(pageInfo(k, w), k).toEqual(PAGE_INFO[k]);
    expect(pageGroups(w)).toEqual(PAGE_GROUPS);
    expect(siteLinks(SITES['4u3d'])).toBe(SITE_LINKS);
  });
});

describe('every other site in its own words', () => {
  for (const key of ['testcandles', 'testdiner', 'example'] as const) {
    it(key, () => {
      const s = SITES[key];
      const w = shopWords(s);
      const text = [...PAGE_KEYS.map((k) => `${pageInfo(k, w).name} ${pageInfo(k, w).core ?? ''}`), ...pageGroups(w).map((g) => g.help), ...siteLinks(s).map((l) => l.label)].join('\n');
      expect(text).not.toMatch(MAKER_WORDS);
      expect(pageInfo('maker', w).name).toBe('Our story');
    });
  }

  it('a candle shop: shop links, classes, no Shipping or Returns (orders by message)', () => {
    expect(siteLinks(SITES.testcandles)).toEqual([
      { href: '/', label: 'Home' },
      { href: '/#menu', label: 'Shop' },
      { href: '/menus', label: 'Past products' },
      { href: '/maker', label: 'Our story' },
      { href: '/custom', label: 'Contact' },
      { href: '/classes', label: 'Classes' },
    ]);
    const w = shopWords(SITES.testcandles);
    expect(pageInfo('piece', w).name).toBe('Product pages');
    expect(pageInfo('pastMenu', w).name).toBe('Past product pages');
    expect(pageGroups(w).find((g) => g.id === 'layouts')?.help).toBe('One layout for every product, and one for every page of past products. Each page fills it with its own photos and words.');
  });

  it('a restaurant: the menu, past menus, dish pages', () => {
    expect(siteLinks(SITES.testdiner).map((l) => l.label)).toEqual(['Home', 'The menu', 'Past menus', 'Our story', 'Contact']);
    expect(pageInfo('piece', shopWords(SITES.testdiner)).name).toBe('Dish pages');
  });

  it('a shop with checkout keeps Shipping and Returns', () => {
    expect(siteLinks(SITES.example).map((l) => l.href)).toContain('/returns');
  });
});
