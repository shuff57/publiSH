// The menus a site shows before its owner saves any (lib/site-menus.ts builtInMenus). A site with nothing for
// sale must not show the built-in shop's "Menu / Past menus / The maker / Bespoke".
import { describe, expect, it } from 'vitest';
import './helpers/test-sites';
import { TEST_SITES } from './helpers/test-sites';
import { builtInMenus, DEFAULT_MENUS, validateMenus } from '@/lib/site-menus';

describe('built-in menus', () => {
  it('a shop with its own menu words keeps the built-in menus, with its own footer line', () => {
    const m = builtInMenus({ ...TEST_SITES.testcandles, shopWords: 'menu', classes: false });
    expect(m.header).toEqual(DEFAULT_MENUS.header);
    expect(m.footer.items).toEqual(DEFAULT_MENUS.footer.items);
    expect(m.footer.tagline).toBe(TEST_SITES.testcandles.footerTagline);
  });

  it('and gets Classes in them once it has classes', () => {
    const m = builtInMenus({ ...TEST_SITES.testcandles, shopWords: 'menu', classes: true });
    expect(m.header.map((l) => l.label)).toEqual(['Menu', 'Past menus', 'Classes', 'The maker', 'Bespoke']);
    expect(m.footer.items[0]).toEqual({ href: '/classes', label: 'Classes' });
    expect(validateMenus(m).ok).toBe(true);
  });

  it('any other shop gets plain words: Home, Shop, its story and Contact', () => {
    const { classes: _none, ...shop } = { ...TEST_SITES.testcandles, shopWords: undefined };
    void _none;
    const m = builtInMenus(shop);
    expect(m.header.map((l) => l.label)).toEqual(['Home', 'Shop', 'Our story', 'Contact']);
    expect(m.header[1].href).toBe('/#menu');
    expect(m.footer.tagline).toBe(TEST_SITES.testcandles.footerTagline);
    expect([...m.header, ...m.footer.items].map((l) => l.label).join(' ')).not.toMatch(/Past menus|The maker|Bespoke/);
  });

  it('a site with classes links to them, in the header and the footer', () => {
    for (const s of [TEST_SITES.testcandles, TEST_SITES.testclub]) {
      const m = builtInMenus({ ...s, shopWords: undefined, classes: true });
      expect(m.header).toContainEqual({ href: '/classes', label: 'Classes' });
      expect(m.footer.items).toContainEqual({ href: '/classes', label: 'Classes' });
    }
  });

  it('a site with nothing for sale gets Home, its about page and its contact page, in its own words', () => {
    const m = builtInMenus(TEST_SITES.testclub);
    expect(m.header).toEqual([
      { href: '/', label: 'Home' },
      { href: '/maker', label: 'Our story' },
      { href: '/custom', label: 'Contact' },
    ]);
    const shown = [...m.header, ...m.footer.items].map((l) => l.label).join(' ');
    expect(shown).not.toMatch(/Menu|Past menus|The maker|Bespoke/);
    expect(m.footer).toMatchObject({ heading: 'Pages', tagline: TEST_SITES.testclub.footerTagline });
  });

  it('are menus the owner could have saved (the same checks as Admin → Menus)', () => {
    for (const s of Object.values(TEST_SITES)) expect(validateMenus(builtInMenus(s)).ok, s.key).toBe(true);
  });
});
