import { describe, expect, it } from 'vitest';
import { fill, readSpot, readingOrder, snap, writeSpot } from '@/lib/builder/canvas';
import { validateDoc } from '@/lib/builder/validate';
import { SECTION_DEFS } from '@/components/site-sections/defs';
import { checkAnswer } from '@/lib/ai/page-edit';

describe('free canvas', () => {
  it('reads back what it writes, kept inside the canvas', () => {
    expect(readSpot(writeSpot({ x: 90, y: -5, w: 40, h: 0, z: 1 }))).toEqual({ x: 60, y: 0, w: 40, h: 0, z: 1 });
    expect(readSpot('1 2 3')).toBeNull();
    expect(readSpot('a b c d e')).toBeNull();
  });

  it('orders pieces top to bottom, then left to right', () => {
    const at = (x: number, y: number) => ({ x, y, w: 10, h: 0, z: 1 });
    expect(readingOrder([at(50, 100), at(50, 0), at(0, 100), null])).toEqual([1, 2, 0, 3]);
  });

  it('snaps an edge to a line within reach', () => {
    expect(snap(97, [0, 50], [100])).toBe(100);
    expect(snap(47, [0, 50], [100])).toBe(50);
    expect(snap(80, [0], [100])).toBe(80);
  });

  it('keeps every place and guide through saving', () => {
    const content = SECTION_DEFS.canvas.defaults();
    (content.pieces as Record<string, unknown>[])[0].atPhone = '0 12 100 0 1';
    const r = validateDoc({ version: 1, sections: [{ id: 'c1', type: 'canvas', content, layout: {} }] }, SECTION_DEFS, { strict: false });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.sections[0].content).toEqual(content);
  });
});

describe('pieces without a place, and Ask AI', () => {
  it('puts them below the others instead of on top', () => {
    expect(fill([{ x: 0, y: 100, w: 40, h: 200, z: 1 }, null, null], 40).map((p) => p.y)).toEqual([100, 316, 412]);
  });

  it('keeps where pieces were put when the AI rewrites the words', () => {
    const content = SECTION_DEFS.canvas.defaults();
    const doc = { version: 1, sections: [{ id: 'c1', type: 'canvas', content, layout: {} }] };
    const pieces = (content.pieces as Record<string, unknown>[]).map(({ at: _at, atPhone: _phone, ...rest }) => ({ ...rest }));
    pieces[1].text = 'New words';
    const r = checkAnswer({ sections: [{ id: 'c1', type: 'canvas', content: { pieces }, layout: {} }] }, { doc, instruction: 'x' } as never, SECTION_DEFS);
    const out = r.doc.sections[0].content.pieces as Record<string, string>[];
    expect(out.map((p) => p.at)).toEqual((content.pieces as Record<string, string>[]).map((p) => p.at));
    expect(out[1].text).toBe('New words');
  });
});

it('gives each old place to one piece only, and a new first piece none of them', () => {
  const content = SECTION_DEFS.canvas.defaults();
  const old = content.pieces as Record<string, unknown>[];
  const doc = { version: 1, sections: [{ id: 'c1', type: 'canvas', content, layout: {} }] };
  const bare = old.map(({ at: _at, atPhone: _phone, ...rest }) => ({ ...rest }));
  const fresh = { ...bare[1], text: 'Brand new' };
  const r = checkAnswer({ sections: [{ id: 'c1', type: 'canvas', content: { pieces: [fresh, ...bare] }, layout: {} }] }, { doc, instruction: 'x' } as never, SECTION_DEFS);
  const at = (r.doc.sections[0].content.pieces as Record<string, string>[]).map((p) => p.at);
  expect(at).toEqual(['', ...old.map((p) => p.at)]);
});
