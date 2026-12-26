import { describe, expect, it } from 'vitest';
import { canTurn, toCanvas } from '@/lib/builder/canvas-from';
import { validateDoc } from '@/lib/builder/validate';
import { SECTION_DEFS } from '@/components/site-sections/defs';
import { pageChecks } from '@/components/site-sections/checks';
import type { Section } from '@/lib/builder/types';

const hero: Section = {
  id: 'h1', type: 'hero', anchor: 'intro', layout: { tone: 'soft', spacing: 'L' },
  content: { ...SECTION_DEFS.hero.defaults(), title: 'Candles', text: 'By hand', eyebrow: '', image: '/templates/photos/a.webp', imageAlt: 'A candle',
    primary: { label: 'See them', href: '/' }, secondary: { label: '', href: '' } },
};
const mark = (part: string, x: number, y: number, font = 18) => ({ part, x, y, w: 300, h: 60, font });

describe('turning a section into a free canvas', () => {
  it('keeps the words, photo, button, link name and background, where they were', () => {
    const next = toCanvas(hero, { width: 1000, marks: [mark('title', 0, 120, 72), mark('text', 0, 240), mark('primary.label', 0, 320), mark('img', 500, 40)] }) as Section;
    expect(next).toMatchObject({ id: 'h1', type: 'canvas', anchor: 'intro', layout: { tone: 'soft', spacing: 'S' } });
    const pieces = next.content.pieces as Record<string, unknown>[];
    expect(pieces.map((p) => [p.kind, p.text || p.image || (p.link as { label: string }).label, p.at])).toEqual([
      ['heading', 'Candles', '0 80 30.9 0 1'],
      ['text', 'By hand', '0 200 30.9 0 1'],
      ['button', 'See them', '0 280 30.9 0 1'],
      ['photo', '/templates/photos/a.webp', '50 0 30 60 1'],
    ]);
    expect(pieces[0].size).toBe('XL');
    const saved = validateDoc({ version: 1, sections: [next] }, SECTION_DEFS, { strict: false });
    expect(saved.ok ? '' : saved.error).toBe('');
    expect(saved.ok && saved.value.sections[0].content).toEqual(next.content);
  });

  it('is not offered where a canvas cannot hold what is there', () => {
    expect(canTurn({ ...hero, layout: { photo: 'behind' } })).toBe(false);
    expect(canTurn({ ...hero, shared: 's1' })).toBe(false);
    expect(canTurn({ ...hero, type: 'contact' })).toBe(false);
  });
});

describe('cards, order and limits', () => {
  const card = (title: string, label: string) => ({ title, text: '', image: '', link: { label, href: label ? '/' : '' } });
  const cards: Section = { id: 'f1', type: 'features', layout: {}, content: { ...SECTION_DEFS.features.defaults(), title: 'Ours', items: [card('One', ''), card('Two', 'See two')] } };

  it('keeps a link on the card it belongs to, and the order of the section for phones', () => {
    const next = toCanvas(cards, { width: 1000, marks: [
      { ...mark('items.title', 0, 100), item: 0 }, { ...mark('items.title', 500, 0), item: 1 }, { ...mark('items.link.label', 500, 80), item: 1, look: 'link' },
    ] }) as Section;
    const pieces = next.content.pieces as { text: string; look: string; link: { label: string } }[];
    expect(pieces.map((p) => p.text || p.link.label)).toEqual(['One', 'Two', 'See two']);
    expect(pieces[2].look).toBe('link');
    expect(next.content.order).toBe('list');
  });

  it('refuses more pieces than a canvas holds', () => {
    const marks = Array.from({ length: 41 }, () => mark('title', 0, 0));
    expect(toCanvas(hero, { width: 1000, marks })).toBe('many');
  });
});

it('keeps links to the heading working', () => {
  const next = toCanvas({ ...hero, anchor: undefined }, { width: 1000, marks: [mark('title', 0, 0)] }) as Section;
  expect(next.anchor).toBe('h1-title');
  expect(pageChecks({ version: 1, sections: [next] }).map((c) => c.id)).not.toContain('heading');
});
