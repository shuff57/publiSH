// "Add a part": ready-made designs picked by their picture (components/site-sections/designs.ts,
// components/builder/SectionPicker.tsx). Static markup and data: jsdom cannot start in this repo.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import SectionPicker, { designsOf, findTiles, type PickerTile } from '@/components/builder/SectionPicker';
import { DESIGNS } from '@/components/site-sections/designs';
import { pageChecks } from '@/components/site-sections/checks';
import { SECTION_DEFS } from '@/components/site-sections/defs';
import { LAYOUT_OPTIONS } from '@/lib/builder/layout';
import { newSection } from '@/lib/builder/ops';
import type { LayoutKey } from '@/lib/builder/types';
import { validateDoc } from '@/lib/builder/validate';
import { IMAGE_URL } from '@/lib/catalog-validate';

const tile = (key: string, full = false): PickerTile => {
  const [type, starter] = key.split(':');
  const def = SECTION_DEFS[type];
  const st = def.starters?.find((s) => s.id === starter);
  return { key, label: st?.label ?? def.label, alias: st ? undefined : def.alias, description: st?.description ?? def.description, full };
};
const designKeys = (type: string) => designsOf(SECTION_DEFS[type], tile(type)).map((t) => t.key);
const every = Object.keys(DESIGNS).flatMap((type) => designKeys(type));

describe('the ready-made designs', () => {
  it('give each common kind a few to pick from', () => {
    for (const type of ['hero', 'text', 'imageText', 'photo', 'gallery', 'features', 'reviews', 'priceList', 'faq', 'cta', 'quote', 'hours', 'contact', 'newsletter']) {
      expect(designKeys(type).length, type).toBeGreaterThanOrEqual(2);
    }
  });

  it.each(every)('%s is a section that can be saved and published', (key) => {
    const [type, id] = key.split(':');
    const section = newSection(SECTION_DEFS[type], id);
    const checked = validateDoc({ version: 1, sections: [section] }, SECTION_DEFS, { strict: true, isImageUrl: (u) => IMAGE_URL.test(u) });
    expect(checked.ok ? '' : checked.error).toBe('');
  });

  it.each(every)('%s brings no photo problem with it', (key) => {
    const [type, id] = key.split(':');
    const found = pageChecks({ version: 1, sections: [newSection(SECTION_DEFS[type], id)] });
    expect(found.filter((c) => /description|no name/.test(c.text)).map((c) => c.text)).toEqual([]);
  });

  it('use only layout choices their kind offers', () => {
    for (const [type, designs] of Object.entries(DESIGNS)) {
      for (const design of designs.more) {
        for (const [k, v] of Object.entries(design.layout ?? {})) {
          expect(SECTION_DEFS[type].layout, `${type}:${design.id} ${k}`).toHaveProperty(k);
          expect(LAYOUT_OPTIONS[k as LayoutKey].options.map((o) => o.value), `${type}:${design.id} ${k}`).toContain(v);
        }
      }
    }
  });

  it('use photos that are on every site', () => {
    const photos = every.flatMap((key) => {
      const [type, id] = key.split(':');
      return JSON.stringify(newSection(SECTION_DEFS[type], id).content).match(/\/templates\/[\w./-]+/g) ?? [];
    });
    expect(photos.length).toBeGreaterThan(10);
    for (const src of photos) expect(existsSync(join(process.cwd(), 'public', src)), src).toBe(true);
  });

  it('show a kind with no photo of its own only as designs that have one', () => {
    for (const type of ['imageText', 'photo', 'gallery']) {
      expect(designKeys(type)).not.toContain(type);
      for (const key of designKeys(type)) expect(JSON.stringify(newSection(SECTION_DEFS[type], key.split(':')[1]).content)).toContain('/templates/photos/');
    }
  });

  it('have their own names, and keep the old People and Logos keys', () => {
    for (const type of Object.keys(DESIGNS)) {
      const keys = designKeys(type);
      expect(new Set(keys).size, type).toBe(keys.length);
    }
    expect(designKeys('features')).toEqual(expect.arrayContaining(['features', 'features:people', 'features:logos']));
  });
});

describe('search in "Add a part"', () => {
  const tiles = ['text', 'faq', 'contact', 'gallery', 'map'].map((k) => tile(k));
  const find = (word: string) => findTiles(tiles, SECTION_DEFS, word);

  it('finds things to add, so one tap still adds', () => {
    expect(find('text').filter((t) => t.key === 'text')).toHaveLength(1);
    expect(find('question').filter((t) => t.label.startsWith('Questions'))).toHaveLength(1);
    expect(find('map').map((t) => t.key)).toContain('map');
  });

  it('finds a design by its kind’s name and says which kind it is', () => {
    expect(find('gallery').map((t) => t.key)).toEqual(['gallery:three', 'gallery:two', 'gallery:squares']);
    expect(find('gallery')[0].under).toBe('Photo gallery');
  });
});

describe('the first list is kinds', () => {
  const picker = (content: PickerTile[]) => renderToStaticMarkup(createElement(SectionPicker, {
    defs: SECTION_DEFS, has: [], content, shop: [], shared: [], where: 'Goes at the top of the page',
    canvasUrl: '/canvas', lookCss: () => '', onAdd: () => {}, onDragStart: () => {},
  }));

  it('opens a kind with designs, and adds any other kind at once', () => {
    const html = picker([tile('features'), tile('features:people'), tile('map')]);
    expect(html).toContain('data-kind="features"');
    expect(html).not.toContain('data-add="features');
    expect(html).toContain('data-add="map"');
    expect(html).toContain('5 designs');
  });

  it('keeps a kind that is on the page already from being added again', () => {
    expect(picker([tile('contact', true)])).toMatch(/<button[^>]*disabled=""[^>]*data-kind="contact"/);
    expect(picker([tile('share', true)])).toMatch(/<button[^>]*disabled=""[^>]*data-add="share"/);
  });

  it('loads no preview page until pictures are asked for', () => {
    expect(picker([tile('features'), tile('map')])).not.toContain('<iframe');
  });
});
