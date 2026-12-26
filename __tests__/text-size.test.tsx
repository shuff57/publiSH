// "Text size" (layout textSize) on the sections with words: unset and Medium draw exactly what was drawn before, a picked
// size reaches the page, and the words can be sized from the preview while they are typed. Made-up pages only.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import PageView from '@/components/site-sections/render';
import { SECTION_DEFS } from '@/components/site-sections/defs';
import { sampleShopData } from '@/components/site-sections/sample-shop';
import { LAYOUT_OPTIONS, SCALED_TEXT, layoutControls, pickedSize } from '@/lib/builder/layout';
import { validateDoc } from '@/lib/builder/validate';
import { newSection } from '@/lib/builder/ops';
import type { PageDoc, Section } from '@/lib/builder/types';

const TYPES = ['hero', 'imageText', 'features', 'reviews', 'priceList', 'hours', 'newsletter', 'faq', 'cta', 'contact'];
const section = (type: string, textSize?: string): Section => {
  const s = { ...newSection(SECTION_DEFS[type]), id: 's-one' };
  const { textSize: _was, ...layout } = s.layout;
  void _was;
  return { ...s, layout: textSize ? { ...layout, textSize } : layout };
};
const draw = (s: Section, storefront?: 'drop') =>
  renderToStaticMarkup(<PageView doc={{ version: 1, sections: [s] }} shop={{ ...sampleShopData('bakery', 'Corner Bakery'), ...(storefront ? { storefront } : {}) }} title="Page" />);
const stored = (s: Section) => {
  const v = validateDoc({ version: 1, sections: [s] } satisfies PageDoc, SECTION_DEFS, { strict: false, isImageUrl: () => true, kind: 'page' });
  if (!v.ok) throw new Error(v.error);
  return v.value.sections[0].layout;
};

describe('text size', () => {
  it('is offered in plain words on the main sections with words', () => {
    expect([...SCALED_TEXT].sort()).toEqual([...TYPES].sort());
    for (const type of [...TYPES, 'text', 'quote']) expect(layoutControls(SECTION_DEFS[type]).map((c) => c.key), type).toContain('textSize');
    for (const type of TYPES) expect(newSection(SECTION_DEFS[type]).layout, type).not.toHaveProperty('textSize');
    expect(LAYOUT_OPTIONS.textSize.options.map((o) => o.label)).toEqual(['Small', 'Medium', 'Large', 'Very large']);
  });

  it.each(TYPES)('%s: unset and Medium draw the same page; a picked size is drawn', (type) => {
    const plain = draw(section(type));
    expect(draw(section(type, 'M'))).toBe(plain);
    for (const size of ['S', 'L', 'XL']) {
      expect(pickedSize(section(type, size))).toBe(size);
      expect(draw(section(type, size)), size).not.toBe(plain);
    }
  });

  it.each(TYPES)('%s: a size is stored only once picked', (type) => {
    expect(stored(section(type))).not.toHaveProperty('textSize');
    expect(stored(section(type, 'M'))).not.toHaveProperty('textSize');
    expect(stored(section(type, 'XL')).textSize).toBe('XL');
    expect(stored(section(type, 'huge'))).not.toHaveProperty('textSize');
  });

  it('leaves Text and Quote with the sizes they always had', () => {
    expect(stored(section('text')).textSize).toBe('M');
    expect(stored(section('quote')).textSize).toBe('L');
    for (const type of ['text', 'quote']) expect(pickedSize(section(type, 'XL'))).toBeUndefined();
  });

  it('reaches a drop shop’s own drawing too', () => {
    expect(draw(section('cta', 'L'), 'drop')).not.toBe(draw(section('cta'), 'drop'));
    expect(draw(section('cta', 'M'), 'drop')).toBe(draw(section('cta'), 'drop'));
  });
});
