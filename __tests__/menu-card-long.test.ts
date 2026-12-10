// A long menu (a restaurant's: many courses, many dishes) gets course links and two columns; the short
// seasonal menus (4U3D's, the template samples) stay one printed column.
import { describe, expect, it } from 'vitest';
import { isLongMenu } from '@/components/menu/MenuCard';
import { hasSampleMenu, sampleShopData } from '@/components/site-sections/sample-shop';
import { TEMPLATES } from '@/components/site-sections/templates';

const course = (name: string, n: number) => ({ name, pieces: Array.from({ length: n }, () => ({})) }) as never;

describe('long menus', () => {
  it('many courses and many dishes make a long menu', () => {
    expect(isLongMenu({ courses: [course('A', 3), course('B', 12), course('C', 5), course('D', 12), course('E', 5), course('F', 8)] })).toBe(true);
  });

  it('a short menu stays one column, even with many courses or many dishes', () => {
    expect(isLongMenu({ courses: [course('A', 2), course('B', 2), course('C', 2), course('D', 2), course('E', 2)] })).toBe(false);
    expect(isLongMenu({ courses: [course('A', 15), course('B', 15)] })).toBe(false);
  });

  it('no template sample menu is long', () => {
    for (const key of TEMPLATES.map((t) => t.key as string).filter(hasSampleMenu)) expect(isLongMenu(sampleShopData(key, 'X').view!), key).toBe(false);
  });
});
