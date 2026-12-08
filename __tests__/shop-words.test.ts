// The words around products: 4U3D's seasonal menu, a restaurant's menu, or a plain shop. 4U3D's
// lines ("bespoke", "finished by hand") must never reach another site.
import { describe, expect, it } from 'vitest';
import { shopWords } from '@/lib/shop-words';
import { SITES, type SiteConfig } from '@/lib/sites';

describe('shop words', () => {
  it('only 4U3D signs its menu card and talks about bespoke pieces', () => {
    expect(shopWords(SITES['3d4u']).sign).toBe('Chosen and finished by hand.');
    for (const s of Object.values(SITES as Record<string, SiteConfig>).filter((s) => s.key !== '3d4u')) {
      const w = shopWords(s);
      expect(w.sign, s.key).toBe('');
      expect(JSON.stringify({ ...w, noLonger: w.noLonger('X') }), s.key).not.toMatch(/bespoke|piece/i);
    }
  });

  it('a restaurant serves the menu, not a shop', () => {
    const w = shopWords({ shopWords: 'food' });
    expect(w.heading).toBe('Menu');
    expect(w.current).toBe('The menu');
    expect(w.backHref).toBe('/#menu');
    expect(w.noLonger('Summer')).toBe('No longer on the menu.');
    expect(shopWords({}).heading).toBe('Shop');
  });
});
