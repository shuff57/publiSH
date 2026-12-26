// Moving and resizing blocks in the Designer view (docs/pixel-layout-design.md): the data, its limits, the layout
// maths, what visitors are sent, and every path that must keep an adjustment rather than drop it.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import PageView from '@/components/site-sections/render';
import { SECTION_DEFS } from '@/components/site-sections/defs';
import { sampleShopData } from '@/components/site-sections/sample-shop';
import { blockProps, boxOf, changeLayout, clampRect, cleanBox, dragRect, frameProps, growFor, isAdjusted, offsetBox, resetSection, setBox, setGrow, snapLines, snapRect, stackTo, widthPercent, fitWords, settleEdit, stripPlace, forArranging, movedSideways } from '@/lib/builder/adjust';
import { duplicateSection, moveListItem, updateSection } from '@/lib/builder/ops';
import { resolveShared, sameBody, stripShared, bodyOf, unlinkSection, validateBody } from '@/lib/builder/shared';
import { validateDoc } from '@/lib/builder/validate';
import { fillDoc } from '@/lib/builder/facts';
import { draftSummary } from '@/lib/builder/preview-changes';
import { checkAnswer, pageEditMessages } from '@/lib/ai/page-edit';
import { withVersion } from '@/lib/try-tests';
import type { PageDoc, Section } from '@/lib/builder/types';

const PHOTO = '/templates/photos/ceramics-cups.webp';

const columns = (): Section => ({
  id: 's-cols',
  type: 'features',
  content: {
    title: 'Three things',
    items: [
      { title: 'One', text: 'First', image: PHOTO, link: { label: '', href: '' } },
      { title: 'Two', text: 'Second', image: PHOTO, link: { label: '', href: '' } },
      { title: 'Three', text: 'Third', image: PHOTO, link: { label: '', href: '' } },
    ],
    numbered: false,
  },
  layout: { ...SECTION_DEFS.features.layout },
});
const banner = (): Section => ({
  id: 's-hero',
  type: 'hero',
  content: { eyebrow: '', title: 'Hello', text: 'A line', primary: { label: 'Go', href: '/menus' }, secondary: { label: '', href: '' }, image: PHOTO, imageAlt: '', video: '' },
  layout: { ...SECTION_DEFS.hero.layout },
});
const docOf = (...sections: Section[]): PageDoc => ({ version: 1, sections });
const valid = (raw: unknown) => {
  const v = validateDoc(raw, SECTION_DEFS, { strict: true, isImageUrl: () => true });
  if (!v.ok) throw new Error(v.error);
  return v.value;
};
const html = (doc: PageDoc) => renderToStaticMarkup(<PageView doc={doc} shop={sampleShopData('bakery', 'Corner Bakery')} title="Page" />);

describe('numbers', () => {
  it('keeps only real, in-range numbers, to three decimals or whole pixels', () => {
    expect(cleanBox({ x: 1.23456, y: 10.6, w: 50.00049, h: 200.4, z: 3 })).toEqual({ x: 1.235, y: 11, w: 50, h: 200, z: 3 });
    expect(cleanBox({ x: 999, y: -99999, w: 0.1, h: 1e9, z: -4 })).toEqual({ x: 100, y: -4000, w: 2, h: 4000, z: 0 });
    expect(cleanBox({ x: Number.NaN, y: Infinity, w: '40', h: null })).toBeNull();
    // Nothing moved and the default stacking order is no adjustment at all.
    expect(cleanBox({ x: 0, y: 0, z: 1 })).toBeNull();
    expect(cleanBox('x')).toBeNull();
    expect(cleanBox([1])).toBeNull();
  });

  it('a one pixel nudge survives the round trip', () => {
    const column = 1216;
    const natural = { left: 100, top: 40, width: 300, height: 60 };
    const box = offsetBox({ ...natural, left: 101, top: 41 }, natural, column);
    expect(box.y).toBe(1);
    expect(((cleanBox(box)!.x! / 100) * column)).toBeCloseTo(1, 1);
    expect(widthPercent(608, column)).toBe(50);
  });
});

describe('setting, reading and resetting', () => {
  it('computer and phone never move each other', () => {
    let sec = setBox(banner(), 'title', 'desktop', { x: 5, y: 10 });
    sec = setBox(sec, 'title', 'phone', { y: 20 });
    expect(boxOf(sec, 'title', 'desktop')).toEqual({ x: 5, y: 10 });
    expect(boxOf(sec, 'title', 'phone')).toEqual({ y: 20 });
    sec = resetSection(sec, 'phone');
    expect(boxOf(sec, 'title', 'desktop')).toEqual({ x: 5, y: 10 });
    expect(boxOf(sec, 'title', 'phone')).toBeUndefined();
  });

  it('resetting the only adjustment leaves no trace', () => {
    const before = columns();
    let sec = setBox(before, 'items.1', 'desktop', { y: 30 });
    sec = setBox(sec, 'title', 'desktop', { x: 2 });
    sec = setGrow(sec, 'desktop', 30);
    expect(isAdjusted(sec)).toBe(true);
    expect(JSON.stringify(resetSection(sec, 'desktop'))).toBe(JSON.stringify(before));
  });

  it('returns the same section when nothing changes', () => {
    const sec = banner();
    expect(setBox(sec, 'title', 'desktop', null)).toBe(sec);
    expect(setBox(sec, 'title', 'desktop', { x: 0, y: 0 })).toBe(sec);
    expect(setBox(sec, 'items.9', 'desktop', { x: 1 })).toBe(sec);
    expect(setGrow(sec, 'phone', 0)).toBe(sec);
    expect(resetSection(sec, 'desktop')).toBe(sec);
  });

  it('a card keeps its place through reorder, delete and duplicate', () => {
    const moved = docOf(setBox(columns(), 'items.2', 'desktop', { x: 4 }));
    const reordered = moveListItem(moved, 's-cols', 'items', 2, 0).sections[0];
    expect(boxOf(reordered, 'items.0', 'desktop')).toEqual({ x: 4 });
    expect(boxOf(reordered, 'items.2', 'desktop')).toBeUndefined();
    const deleted = updateSection(moved, 's-cols', (s) => ({ ...s, content: { ...s.content, items: (s.content.items as never[]).slice(1) } })).sections[0];
    expect(boxOf(deleted, 'items.1', 'desktop')).toEqual({ x: 4 });
    const copy = duplicateSection(moved, 's-cols');
    expect(boxOf(copy.doc.sections[1], 'items.2', 'desktop')).toEqual({ x: 4 });
  });

  it('a layout that rearranges the section resets it; a background or spacing choice does not', () => {
    const sec = setBox(setBox(columns(), 'items.0', 'desktop', { y: 9 }), 'title', 'phone', { y: 4 });
    const kept = changeLayout(sec, 'tone', 'soft');
    expect(kept.reset).toBe(false);
    expect(isAdjusted(kept.section)).toBe(true);
    const gone = changeLayout(sec, 'columns', '2');
    expect(gone.reset).toBe(true);
    expect(isAdjusted(gone.section)).toBe(false);
    expect(gone.section.layout.columns).toBe('2');
    // The same value again changes nothing.
    expect(changeLayout(sec, 'columns', '3').reset).toBe(false);
  });

  it('bring to front and send to back order the adjusted blocks', () => {
    let sec = setBox(banner(), 'title', 'desktop', { y: 5 });
    sec = setBox(sec, 'image', 'desktop', { y: 5 });
    const front = stackTo(sec, 'title', 'desktop', 'front');
    expect(front).toBe(2);
    expect(stackTo(setBox(sec, 'title', 'desktop', { y: 5, z: front }), 'image', 'desktop', 'back')).toBe(0);
  });
});

describe('geometry', () => {
  const bounds = { left: 100, right: 1100, top: 0 };
  const box = { left: 200, top: 50, width: 300, height: 100 };

  it('drags by each grip', () => {
    expect(dragRect(box, 'move', 10, 20)).toEqual({ left: 210, top: 70, width: 300, height: 100 });
    expect(dragRect(box, 'right', 10, 20)).toEqual({ ...box, width: 310 });
    expect(dragRect(box, 'bottom', 10, 20)).toEqual({ ...box, height: 120 });
    expect(dragRect(box, 'corner', 10, 20)).toEqual({ ...box, width: 310, height: 120 });
  });

  it('keeps blocks inside the column and below the section top, and lets them go down', () => {
    expect(clampRect({ ...box, left: -50, top: -30 }, bounds, 'move')).toEqual({ ...box, left: 100, top: 0 });
    expect(clampRect({ ...box, left: 2000, top: 5000 }, bounds, 'move')).toEqual({ ...box, left: 800, top: 5000 });
    expect(clampRect({ ...box, width: 2000 }, bounds, 'right').width).toBe(900);
    expect(clampRect({ ...box, width: -5, height: -5 }, bounds, 'corner')).toMatchObject({ width: 24, height: 16 });
    expect(clampRect({ ...box, top: 5000 }, { ...bounds, bottom: 400 }, 'move').top).toBe(300);
  });

  it('snaps to edges and centres within reach, and back onto the preset place', () => {
    const lines = snapLines([{ left: 100, top: 0, width: 1000, height: 400 }]);
    // The centre of the block (350) is 4px from nothing; its left edge 104 is 4px from the column's left.
    expect(snapRect({ ...box, left: 104 }, lines, 6, 'move').rect.left).toBe(100);
    expect(snapRect({ ...box, left: 447 }, lines, 6, 'move')).toMatchObject({ rect: { left: 450 }, guides: { x: 600 } });
    expect(snapRect({ ...box, left: 120 }, lines, 6, 'move').rect.left).toBe(120);
    expect(snapRect({ ...box, left: 203, top: 48 }, lines, 6, 'move', box).rect).toEqual(box);
    // A resize only snaps the side being dragged.
    expect(snapRect({ ...box, width: 397 }, lines, 6, 'right').rect).toEqual({ ...box, width: 400 });
  });

  it('grows the section only by what passes the bottom of its content', () => {
    expect(growFor([300, 420.2], 400)).toBe(20);
    expect(growFor([300], 400)).toBe(0);
    expect(growFor([], 400)).toBe(0);
    expect(growFor([400.4], 400)).toBe(0);
  });
});

describe('validation', () => {
  const adjusted = () => {
    let sec = setBox(columns(), 'title', 'desktop', { x: 3, y: 12, w: 40 });
    sec = setBox(sec, 'items.1', 'phone', { h: 300 });
    return docOf(setGrow(sec, 'desktop', 12));
  };

  it('keeps adjustments through a save and a publish, unchanged', () => {
    const once = valid(adjusted());
    expect(once.sections[0].adjust).toEqual({ desktop: { blocks: { title: { x: 3, y: 12, w: 40 } }, grow: 12 } });
    expect(boxOf(once.sections[0], 'items.1', 'phone')).toEqual({ h: 300 });
    expect(valid(JSON.parse(JSON.stringify(once)))).toEqual(once);
  });

  it('drops unknown blocks, bad numbers and sections that cannot be adjusted', () => {
    const v = valid({
      sections: [
        { ...banner(), adjust: { desktop: { blocks: { title: { x: 'left' }, nope: { x: 4 }, items: { x: 4 } }, grow: -3 }, tablet: { blocks: { title: { x: 1 } } } } },
        { id: 's-div', type: 'divider', content: {}, layout: {}, adjust: { desktop: { grow: 40 } } },
      ],
    });
    expect(v.sections[0]).not.toHaveProperty('adjust');
    expect(v.sections[1]).not.toHaveProperty('adjust');
    const items = valid({ sections: [{ ...columns(), content: { ...columns().content, items: (columns().content.items as object[]).map((i) => ({ ...i, _adjust: { desktop: { x: 1e9 }, extra: 1 }, stray: 'x' })) } }] });
    expect((items.sections[0].content.items as Record<string, unknown>[])[0]._adjust).toEqual({ desktop: { x: 100 } });
    expect((items.sections[0].content.items as Record<string, unknown>[])[0]).not.toHaveProperty('stray');
  });

  it('a page with no adjustments validates to the same shape as before', () => {
    const v = valid(docOf(banner(), columns()));
    expect(JSON.stringify(v)).not.toMatch(/adjust/);
  });
});

describe('what visitors are sent', () => {
  it('nothing extra on an unadjusted page', () => {
    expect(html(docOf(banner(), columns()))).not.toMatch(/data-adj|--adj|data-block/);
    expect(blockProps(banner(), 'title', false)).toEqual({});
    expect(frameProps(banner())).toEqual({});
  });

  it('only the adjusted blocks carry variables, per layout', () => {
    let sec = setBox(banner(), 'title', 'desktop', { x: 5, y: -8 });
    sec = setBox(sec, 'image', 'phone', { w: 80, h: 200 });
    sec = setGrow(sec, 'desktop', 24);
    const out = html(docOf(sec));
    expect(out).toContain('data-adjusted="d p"');
    expect(out).toContain('--adj-dgrow:24px');
    expect(out).toMatch(/<h1[^>]*data-adj="d"[^>]*--adj-dx:5;--adj-dy:-8;--adj-dz:1/);
    expect(out).toMatch(/data-adj="p pw pfh" style="--adj-px:0;--adj-py:0;--adj-pz:1;--adj-pw:80;--adj-ph:200"/);
    expect(out.match(/data-adj="/g)).toHaveLength(2);
  });

  it('keeps the preset reading order however far a block moves', () => {
    const moved = setBox(banner(), 'title', 'desktop', { y: 4000 });
    const out = html(docOf(moved));
    expect(out.indexOf('Hello')).toBeLessThan(out.indexOf('A line'));
  });

  it('never puts anything but numbers into a style, even from a row written by hand', () => {
    const bad = { ...banner(), adjust: { desktop: { blocks: { title: { x: 'url(evil)' as unknown as number, y: 4 } } } } };
    expect(blockProps(bad, 'title', false).style).toEqual({ '--adj-dx': 0, '--adj-dy': 4, '--adj-dz': 1 });
  });
});

describe('the rest of the builder keeps adjustments', () => {
  const adjusted = () => setGrow(setBox(setBox(columns(), 'title', 'desktop', { y: 7 }), 'items.0', 'desktop', { x: 2 }), 'desktop', 7);

  it('shared sections carry them and strip them from the page', () => {
    const sec = { ...adjusted(), shared: 'sh-abcdef123456' };
    const body = bodyOf(sec);
    expect(body.adjust).toEqual(sec.adjust);
    expect(sameBody(body, bodyOf({ ...sec, adjust: undefined }))).toBe(false);
    const stored = stripShared(docOf(sec));
    expect(stored.sections[0]).not.toHaveProperty('adjust');
    const back = resolveShared(stored, { 'sh-abcdef123456': { type: 'features', body } }).sections[0];
    expect(back.adjust).toEqual(sec.adjust);
    expect(unlinkSection(back).adjust).toEqual(sec.adjust);
    const checked = validateBody('features', body, SECTION_DEFS, { strict: true, isImageUrl: () => true });
    expect(checked.ok && checked.value.adjust).toEqual(sec.adjust);
  });

  it('site facts and the change summary', () => {
    const sec = setBox({ ...adjusted(), content: { ...adjusted().content, title: 'Call {phone}' } }, 'title', 'desktop', { y: 7 });
    expect(fillDoc(docOf(sec), { phone: '555 0100' }, SECTION_DEFS).sections[0].adjust).toEqual(sec.adjust);
    expect(draftSummary(docOf(adjusted()), docOf(columns()), SECTION_DEFS).changes).toEqual(['Three things']);
  });

  it('Ask AI never sees them, and keeps them on sections it leaves arranged the same way', () => {
    const doc = docOf(adjusted(), setBox(banner(), 'title', 'phone', { y: 3 }));
    expect(pageEditMessages({ instruction: 'shorter', doc }, SECTION_DEFS)[1].content).not.toMatch(/adjust/);
    // What a model sends back: words changed, no adjustments, cards reordered, one section rearranged.
    const answer = {
      sections: [
        { ...columns(), content: { ...columns().content, title: 'Two things', items: [...(columns().content.items as object[])].reverse() } },
        { ...banner(), layout: { ...banner().layout, imageSide: 'left' } },
      ],
    };
    const out = checkAnswer(answer, { instruction: 'shorter', doc }, SECTION_DEFS).doc;
    expect(out.sections[0].adjust).toEqual(doc.sections[0].adjust);
    // The card that was moved was "One"; it is last now, and its offset was from the first place.
    expect(boxOf(out.sections[0], 'items.2', 'desktop')).toBeUndefined();
    expect(boxOf(out.sections[0], 'items.0', 'desktop')).toBeUndefined();
    // Words changed in place: the offset stays.
    const reworded = checkAnswer({ sections: [{ ...columns(), content: { ...columns().content, title: 'Two things' } }, banner()] }, { instruction: 'shorter', doc }, SECTION_DEFS).doc;
    expect(boxOf(reworded.sections[0], 'items.0', 'desktop')).toEqual({ x: 2 });
    expect(isAdjusted(out.sections[1])).toBe(false);
  });

  it('Try it: version B keeps A’s places unless B rearranges the section', () => {
    const doc = docOf(adjusted());
    const same = withVersion(doc, { sectionId: 's-cols', b: { ...columns(), content: adjusted().content } }, 'b');
    expect(same.sections[0].adjust).toEqual(doc.sections[0].adjust);
    const other = withVersion(doc, { sectionId: 's-cols', b: { ...columns(), content: adjusted().content, layout: { ...columns().layout, columns: '2' } } }, 'b');
    expect(isAdjusted(other.sections[0])).toBe(false);
  });
});

describe('edits that make an offset stale', () => {
  const settle = (before: PageDoc, after: PageDoc) => settleEdit(before, after, SECTION_DEFS);
  const items = (doc: PageDoc) => doc.sections[0].content.items as Record<string, unknown>[];
  const movedCard = () => docOf(setBox(columns(), 'items.0', 'desktop', { x: 62, y: 5, w: 30 }));

  it('a card reordered, or shifted by a delete, keeps its size and loses its offset', () => {
    const doc = movedCard();
    const reordered = settle(doc, moveListItem(doc, 's-cols', 'items', 0, 2));
    expect(boxOf(reordered.sections[0], 'items.2', 'desktop')).toEqual({ w: 30 });
    const second = docOf(setBox(columns(), 'items.1', 'phone', { x: 4 }));
    const deleted = settle(second, updateSection(second, 's-cols', (s) => ({ ...s, content: { ...s.content, items: items(second).slice(1) as never } })));
    expect(isAdjusted(deleted.sections[0])).toBe(false);
  });

  it('typing in a card, or adding one at the end, keeps every offset', () => {
    const doc = movedCard();
    const typed = settle(doc, updateSection(doc, 's-cols', (s) => ({ ...s, content: { ...s.content, items: items(doc).map((it, i) => (i === 0 ? { ...it, title: 'Uno' } : it)) as never } })));
    expect(boxOf(typed.sections[0], 'items.0', 'desktop')).toEqual({ x: 62, y: 5, w: 30 });
    const added = settle(doc, updateSection(doc, 's-cols', (s) => ({ ...s, content: { ...s.content, items: [...items(doc), { title: 'Four' }] as never } })));
    expect(boxOf(added.sections[0], 'items.0', 'desktop')).toEqual({ x: 62, y: 5, w: 30 });
  });

  it('a photo taken away, or a button row’s place, puts the section back to the preset', () => {
    const doc = docOf(setBox(banner(), 'title', 'desktop', { x: -49 }));
    const without = updateSection(doc, 's-hero', (s) => ({ ...s, content: { ...s.content, image: '' } }));
    expect(isAdjusted(settle(doc, without).sections[0])).toBe(false);
    // Another photo in its place is the same arrangement.
    const swapped = updateSection(doc, 's-hero', (s) => ({ ...s, content: { ...s.content, image: '/templates/photos/other.webp' } }));
    expect(isAdjusted(settle(doc, swapped).sections[0])).toBe(true);
    const row: Section = { id: 's-row', type: 'buttons', content: { items: [{ link: { label: 'Go', href: '/menus' }, style: 'solid', _adjust: { desktop: { x: 80 } } }], place: 'left' }, layout: {} };
    const placed = updateSection(docOf(row), 's-row', (s) => ({ ...s, content: { ...s.content, place: 'right' } }));
    expect(isAdjusted(settle(docOf(row), placed).sections[0])).toBe(false);
  });

  it('a page that arrives with its own offsets (History) keeps them', () => {
    const doc = docOf(setBox(banner(), 'title', 'desktop', { x: 4 }));
    const loaded = docOf(setBox({ ...banner(), content: { ...banner().content, image: '' } }, 'title', 'desktop', { x: 9 }));
    expect(settle(doc, loaded)).toBe(loaded);
  });
});

describe('a width taken only to move words', () => {
  it('is kept with its width, and dropped without one', () => {
    expect(cleanBox({ x: 1, w: 50, fit: true })).toEqual({ x: 1, w: 50, fit: true });
    expect(cleanBox({ x: 1, fit: true })).toEqual({ x: 1 });
    expect(cleanBox({ w: 50, fit: 'yes' })).toEqual({ w: 50 });
  });

  it('goes with the offset when a card changes places, while a chosen width stays', () => {
    expect(stripPlace({ title: 'a', _adjust: { desktop: { x: 1, w: 50, fit: true }, phone: { x: 1, w: 50 } } })).toEqual({ title: 'a', _adjust: { phone: { w: 50 } } });
  });
});

describe('words moved sideways', () => {
  const column = { left: 0, width: 1000 };
  const words = { left: 100, top: 0, width: 200, height: 40 };

  it('stay as wide as the preset when that fits from there', () => {
    expect(fitWords(words, 500, 'left', column)).toEqual({ left: 100, width: 500 });
    expect(fitWords(words, 300, 'center', column)).toEqual({ left: 50, width: 300 });
  });

  it('otherwise take what fits, never less than the words', () => {
    expect(fitWords(words, 1000, 'left', column)).toEqual({ left: 100, width: 900 });
    expect(fitWords(words, 1000, 'center', column)).toEqual({ left: 0, width: 400 });
    expect(fitWords(words, 1000, 'right', column)).toEqual({ left: 0, width: 300 });
    expect(fitWords({ ...words, left: 850 }, 1000, 'left', column)).toEqual({ left: 850, width: 200 });
  });
});

describe('while arranging, and on the public page', () => {
  const bare: Section = { id: 's-split', type: 'imageText', content: { title: 'No photo', lede: '', body: '', link: { label: '', href: '' }, image: '', imageAlt: '' }, layout: { ...SECTION_DEFS.imageText.layout } };

  it('draws what visitors get, plus the block names', () => {
    const arranging = html(forArranging(docOf(bare)));
    expect(arranging).toContain('data-block="title"');
    expect(arranging.replaceAll(/ data-block(-kind)?="[^"]*"/g, '')).toBe(html(docOf(bare)));
    // Nothing stored can ask for it.
    expect(html(JSON.parse(JSON.stringify(forArranging(docOf(bare)))))).toBe(html(docOf(bare)));
    expect(html(fillDoc(forArranging(docOf(bare)), {}, SECTION_DEFS))).toContain('data-block="title"');
  });

  it('only a sideways move brings the script that keeps a block inside its column', () => {
    expect(movedSideways(setBox(banner(), 'title', 'desktop', { y: 4 }))).toBe(false);
    expect(movedSideways(setBox(banner(), 'title', 'phone', { x: 4 }))).toBe(true);
    expect(movedSideways(setBox(columns(), 'items.1', 'desktop', { x: -3 }))).toBe(true);
    expect(stripPlace({ title: 'a', _adjust: { desktop: { x: 1, y: 2 } } })).toEqual({ title: 'a' });
  });
});
