// Moving sections by dragging them on the editor's preview: moveBefore (lib/builder/ops.ts) places a
// section just before another, keeps hidden sections where they were, and changes nothing when the
// drop would leave the order as it is (so no empty undo step is made).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { moveBefore } from '@/lib/builder/ops';
import type { PageDoc } from '@/lib/builder/types';

const page = (...ids: string[]): PageDoc => ({
  version: 1,
  sections: ids.map((id) => ({ id: id.replace('*', ''), type: 'text', content: {}, layout: {}, ...(id.endsWith('*') ? { hidden: true } : {}) })),
});
const order = (d: PageDoc) => d.sections.map((s) => s.id).join(' ');

describe('moving a section on the page', () => {
  it('puts it just before another, or at the end', () => {
    const d = page('a', 'b', 'c', 'd');
    expect(order(moveBefore(d, 'd', 'b'))).toBe('a d b c');
    expect(order(moveBefore(d, 'a', 'd'))).toBe('b c a d');
    expect(order(moveBefore(d, 'b', null))).toBe('a c d b');
    expect(order(d)).toBe('a b c d');
  });

  it('returns the same page when nothing would move', () => {
    const d = page('a', 'b', 'c');
    expect(moveBefore(d, 'b', 'b')).toBe(d);
    expect(moveBefore(d, 'a', 'b')).toBe(d);
    expect(moveBefore(d, 'c', null)).toBe(d);
    expect(moveBefore(d, 'nope', 'a')).toBe(d);
    expect(moveBefore(d, 'a', 'nope')).toBe(d);
  });

  it('leaves hidden sections where they were', () => {
    // b is hidden: the preview shows a, c, d. Dropping d between a and c lands it before c.
    const d = page('a', 'b*', 'c', 'd');
    expect(order(moveBefore(d, 'd', 'c'))).toBe('a b d c');
    expect(order(moveBefore(d, 'a', null))).toBe('b c d a');
    expect(moveBefore(d, 'd', 'c').sections.find((s) => s.id === 'b')?.hidden).toBe(true);
  });

  it('the editor treats a move as its own undo step and ignores one that changes nothing', () => {
    const editor = readFileSync('components/builder/Editor.tsx', 'utf8');
    expect(editor).toMatch(/m\?\.type === 'move'[\s\S]{0,200}moveBefore\(d, m\.id, m\.before\)/);
    expect(editor).toMatch(/const doc = a\.fn\(h\.doc\);\s*return doc === h\.doc \? h :/);
  });

  it('the grip moves by keyboard and opens named move buttons on the full canvas', () => {
    const canvas = readFileSync('components/builder/Canvas.tsx', 'utf8');
    expect(canvas).toContain('data-move="grip"');
    expect(canvas).toContain('data-move="up"');
    expect(canvas).toContain('data-move="down"');
    expect(canvas).toContain('aria-expanded={moving === s.id}');
    expect(canvas).toMatch(/e\.key === 'ArrowUp' \? -1 : 1/);
    expect(canvas).toContain("type: 'move'");
  });
});

describe('moving items inside a section, and adding at a spot', async () => {
  const { insertBefore, moveListItem } = await import('@/lib/builder/ops');
  const withList = (): PageDoc => ({
    version: 1,
    sections: [
      { id: 'g', type: 'gallery', content: { title: '', photos: ['a', 'b', 'c', 'd'].map((x) => ({ image: `/${x}.jpg`, alt: x, caption: '' })) }, layout: {} },
      { id: 't', type: 'text', content: {}, layout: {} },
    ],
  });
  const photos = (d: PageDoc) => (d.sections[0].content.photos as { alt: string }[]).map((p) => p.alt).join('');

  it('moves a photo from one place to another, and nothing else', () => {
    const d = withList();
    expect(photos(moveListItem(d, 'g', 'photos', 0, 2))).toBe('bcad');
    expect(photos(moveListItem(d, 'g', 'photos', 3, 0))).toBe('dabc');
    expect(photos(d)).toBe('abcd');
    expect(moveListItem(d, 'g', 'photos', 1, 1)).toBe(d);
    expect(moveListItem(d, 'g', 'photos', 1, 9)).toBe(d);
    expect(moveListItem(d, 't', 'photos', 0, 1)).toBe(d);
    expect(moveListItem(d, 'g', 'photos', 0, 1).sections[1]).toBe(d.sections[1]);
  });

  it('puts a new section before another, or at the end', () => {
    const d = withList();
    const n = { id: 'n', type: 'divider', content: { style: 'line' }, layout: {} };
    expect(order(insertBefore(d, 't', n))).toBe('g n t');
    expect(order(insertBefore(d, null, n))).toBe('g t n');
    expect(order(insertBefore(d, 'gone', n))).toBe('g t n');
  });
});

describe('the new blocks', async () => {
  const { SECTION_DEFS } = await import('@/components/site-sections/defs');
  const { RENDERERS } = await import('@/components/site-sections/render');
  const { validateDoc } = await import('@/lib/builder/validate');

  it('every section type has a look (otherwise it would be invisible and could not be picked)', () => {
    for (const type of Object.keys(SECTION_DEFS)) expect(RENDERERS[type], type).toBeTypeOf('function');
  });

  it('Buttons, Photo and Divider start out valid and keep their choices', () => {
    for (const type of ['buttons', 'photo', 'divider']) {
      const def = SECTION_DEFS[type];
      const doc = { version: 1, sections: [{ id: 'x', type, content: def.defaults(), layout: { ...def.layout } }] };
      const v = validateDoc(doc, SECTION_DEFS, { strict: false });
      expect(v.ok, `${type} ${v.ok ? '' : v.error}`).toBe(true);
    }
    const doc = { version: 1, sections: [{ id: 'b', type: 'buttons', content: { items: [{ link: { label: 'Go', href: '/custom' }, style: 'outline' }], place: 'right' }, layout: {} }] };
    const out = validateDoc(doc, SECTION_DEFS, { strict: true });
    expect(out.ok && out.value.sections[0].content).toEqual({ items: [{ link: { label: 'Go', href: '/custom' }, style: 'outline' }], place: 'right' });
    const bad = { version: 1, sections: [{ id: 'b', type: 'buttons', content: { items: [1, 2, 3, 4].map(() => ({ link: { label: 'x', href: '/' } })), place: 'left' }, layout: {} }] };
    expect(validateDoc(bad, SECTION_DEFS, { strict: false })).toMatchObject({ ok: false, error: expect.stringMatching(/at most 3/) });
  });

  it('items on the page say which list place they are (so dragging moves the right one)', () => {
    const src = readFileSync('components/site-sections/render.tsx', 'utf8');
    for (const k of ['photos', 'items']) expect(src).toContain(`data-item={\`${k}.\${i}\`}`);
    // The gallery skips empty photos but keeps each photo's own place in the list.
    expect(src).toMatch(/\.map\(\(p, i\) => \(\{ p, i \}\)\)\s*\.filter/);
  });
});
