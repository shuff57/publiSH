// The Scene section (docs/scene-section-design.md, phase 1): a picture with spots that open pages. Spots are
// boxes in percent of the picture, kept inside it; each is a real link named by its words; phones get numbered
// pins and the same links as a list; a moving picture is the same-site loop the Hero accepts.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AREA_MIN, formatArea, NEW_AREA, overlap, parseArea } from '@/lib/builder/area';
import { newSection } from '@/lib/builder/ops';
import { validateDoc } from '@/lib/builder/validate';
import type { PageDoc, Section } from '@/lib/builder/types';
import { SECTION_DEFS } from '@/components/site-sections/defs';
import { pageChecks } from '@/components/site-sections/checks';
import { dragArea } from '@/components/site-sections/SceneEdit';
import PageView from '@/components/site-sections/render';
import { sampleShopData } from '@/components/site-sections/sample-shop';
import { IMAGE_URL } from '@/lib/catalog-validate';

const strict = { strict: true, isImageUrl: (u: string) => IMAGE_URL.test(u) };
const loose = { ...strict, strict: false };
const shop = sampleShopData('boosters', 'Cedar Valley Ag Boosters');
const page = (...sections: Section[]): PageDoc => ({ version: 1, sections });
const html = (doc: PageDoc, editing = false) => renderToStaticMarkup(<PageView doc={doc} shop={shop} title="Test" editing={editing} />);
const link = (label: string, href: string) => ({ label, href });

function farm(over: Record<string, unknown> = {}): Section {
  const s = newSection(SECTION_DEFS.scene);
  s.content = {
    ...s.content,
    title: 'Around the farm',
    image: '/templates/photos/ag-barn.webp',
    imageAlt: 'A small farm at sunrise',
    spots: [
      { link: link('About the boosters', '/maker'), area: '2 20 35 33' },
      { link: link('The fair', '/#boost-fair-title'), area: '50 56 46 33 62 30' },
    ],
    ...over,
  };
  return s;
}

describe('scene areas', () => {
  it('reads four or six numbers, with the pin in the centre by default', () => {
    expect(parseArea('2 20 35 33')).toEqual({ x: 2, y: 20, w: 35, h: 33, px: 50, py: 50 });
    expect(parseArea('50 56 46 33 62 30')).toMatchObject({ px: 62, py: 30 });
    expect(parseArea('1 2 3')).toBeNull();
    expect(parseArea('a b c d')).toBeNull();
    expect(parseArea(42)).toBeNull();
  });

  it('keeps every box inside the picture and big enough to tap', () => {
    expect(parseArea('90 95 30 20')).toMatchObject({ x: 70, y: 80, w: 30, h: 20 });
    expect(parseArea('-5 10 1 1')).toMatchObject({ x: 0, w: AREA_MIN, h: AREA_MIN });
    expect(parseArea('10 10 20 20 150 -3')).toMatchObject({ px: 100, py: 0 });
  });

  it('writes the pin only when it is not the centre', () => {
    expect(formatArea(parseArea('2 20 35 33 50 50')!)).toBe('2 20 35 33');
    expect(formatArea(parseArea('2 20 35 33 40 60')!)).toBe('2 20 35 33 40 60');
  });

  it('measures how much two boxes cover each other', () => {
    expect(overlap(parseArea('0 0 10 10')!, parseArea('50 50 10 10')!)).toBe(0);
    expect(overlap(parseArea('0 0 10 10')!, parseArea('5 0 10 10')!)).toBe(0.5);
  });
});

describe('scene section', () => {
  it('starts valid and publishes unchanged', () => {
    const fresh = newSection(SECTION_DEFS.scene);
    const v = validateDoc(page(fresh), SECTION_DEFS, strict);
    expect(v.ok, v.ok ? '' : v.error).toBe(true);
    if (v.ok) expect(v.value.sections).toEqual([fresh]);
    expect(fresh.content.spots).toEqual([{ link: link('About us', '/maker'), area: NEW_AREA }]);
  });

  it('fits a box that hangs off the picture, and restarts one it cannot read', () => {
    const v = validateDoc(page(farm({ spots: [{ link: link('Barn', '/maker'), area: '95 95 20 20' }, { link: link('Field', '/'), area: 'nonsense' }] })), SECTION_DEFS, strict);
    expect(v.ok, v.ok ? '' : v.error).toBe(true);
    if (v.ok) expect((v.value.sections[0].content.spots as { area: string }[]).map((s) => s.area)).toEqual(['80 80 20 20', NEW_AREA]);
  });

  it('refuses spots without words or a page when publishing, and two spots with the same words', () => {
    const noPage = page(farm({ spots: [{ link: link('Barn', ''), area: '2 20 35 33' }] }));
    expect(validateDoc(noPage, SECTION_DEFS, loose).ok).toBe(true);
    const v = validateDoc(noPage, SECTION_DEFS, strict);
    expect(v.ok ? '' : v.error).toMatch(/needs a link|every spot needs words/);
    const same = validateDoc(page(farm({ spots: [{ link: link('Barn', '/a'), area: '1 1 10 10' }, { link: link('barn', '/b'), area: '50 50 10 10' }] })), SECTION_DEFS, loose);
    expect(same.ok ? '' : same.error).toMatch(/same words/);
  });

  it('takes at most twelve spots', () => {
    const many = Array.from({ length: 13 }, (_, i) => ({ link: link(`Spot ${i}`, '/'), area: '1 1 5 5' }));
    expect(validateDoc(page(farm({ spots: many })), SECTION_DEFS, loose).ok).toBe(false);
  });

  it('draws each spot as a named link on its box, numbered like its pin and its list entry', () => {
    const out = html(page(farm()));
    expect(out).toContain('alt="A small farm at sunrise"');
    const spot = (href: string) => out.match(new RegExp(`<a[^>]*href="${href}"[^>]*>`))?.[0] ?? '';
    expect(spot('/maker')).toContain('style="--x:2%;--y:20%;--w:35%;--h:33%;--px:50%;--py:50%"');
    expect(spot('/#boost-fair-title')).toContain('--px:62%;--py:30%');
    expect(out).toMatch(/aria-hidden="true">1<\/span><span[^>]*>About the boosters<\/span>/);
    // The phone list repeats the links for sight only: screen readers and Tab use the spots.
    expect(out).toMatch(/<ol[^>]*aria-hidden="true"/);
    expect(out.match(/tabindex="-1"/g)).toHaveLength(2);
    // The frame has the picture's shape, so the boxes land on their objects.
    expect(out).toContain('aspect-ratio:16 / 9');
    expect(html(page(farm({ shape: '4:3' })))).toContain('aspect-ratio:4 / 3');
  });

  it('leaves out spots that are not finished, and shows nothing to visitors without a picture', () => {
    const out = html(page(farm({ spots: [{ link: link('Barn', '/maker'), area: '2 20 35 33' }, { link: link('Field', ''), area: '50 50 10 10' }] })));
    expect(out).toContain('Barn');
    expect(out).not.toContain('Field');
    expect(html(page(farm({ image: '' })))).not.toContain('scene');
    expect(html(page(farm({ image: '' })), true)).toContain('Add the picture in the panel on the right.');
  });

  it('plays only a same-site loop as the moving picture, over the picture', () => {
    expect(html(page(farm({ video: '/api/images/products/pv/farm-loop.mp4' })))).toMatch(/<video[^>]*src="\/api\/images\/products\/pv\/farm-loop.mp4"[^>]*poster="\/templates\/photos\/ag-barn.webp"[^>]*aria-hidden="true"/);
    expect(html(page(farm({ video: 'https://elsewhere.example/loop.mp4' })))).not.toContain('<video');
  });

  it('can keep the heading for screen readers only, and fits the picture on the screen in its own shape', () => {
    expect(html(page(farm({ heading: 'hidden' })))).toMatch(/<h1 class="[^"]*sr-only[^"]*"[^>]*>Around the farm<\/h1>/);
    expect(html(page(farm()))).not.toContain('sr-only');
    // In the editor the heading stays visible, so it can be typed.
    expect(html(page(farm({ heading: 'hidden' })), true)).not.toContain('sr-only');
    expect(html(page(farm({ shape: '21:9' })))).toMatch(/aspect-ratio:21 \/ 9;--ar:2\.33/);
  });

  it('can show every spot name all the time', () => {
    expect(html(page(farm({ labels: 'always' })))).toMatch(/sceneAlways/);
    expect(html(page(farm()))).not.toMatch(/sceneAlways/);
  });

  it('asks for a picture description, and warns when spots cover each other', () => {
    const checks = pageChecks(page(farm({ imageAlt: '', spots: [{ link: link('Barn', '/maker'), area: '2 20 35 33' }, { link: link('Loft', '/'), area: '5 22 30 30' }] })));
    expect(checks.find((c) => c.id.endsWith(':imageAlt'))?.level).toBe('fix');
    expect(checks.find((c) => c.id.includes(':overlap'))?.text).toMatch(/“Barn” and “Loft” cover much of each other/);
    expect(pageChecks(page(farm())).filter((c) => c.id.includes(':overlap'))).toEqual([]);
  });
});

describe('scene spots in the editor (phase 2)', () => {
  const a = parseArea('10 10 20 20 50 50')!;

  it('moves a box with the pointer, kept inside the picture', () => {
    expect(dragArea(a, 'move', 5.2, -3)).toMatchObject({ x: 15, y: 7, w: 20, h: 20 });
    expect(dragArea(a, 'move', 200, 200)).toMatchObject({ x: 80, y: 80 });
  });

  it('resizes from the corner, never below the smallest box or past the edge', () => {
    expect(dragArea(a, 'size', 10, -50)).toMatchObject({ x: 10, y: 10, w: 30, h: AREA_MIN });
    expect(dragArea(a, 'size', 500, 0)).toMatchObject({ w: 90 });
  });

  it('places the pin in percent of the box', () => {
    // 5% of the picture is a quarter of a 20%-wide box.
    expect(dragArea(a, 'pin', 5, -20)).toMatchObject({ px: 75, py: 0 });
  });

  it('draws every spot as a box to drag in the editor, unfinished ones too, and no links to follow', () => {
    const doc = page(farm({ spots: [{ link: link('Barn', '/maker'), area: '2 20 35 33' }, { link: link('', ''), area: '' }] }));
    const out = html(doc, true);
    expect(out.match(/data-no-drag="true" tabindex="0" role="group"/g)).toHaveLength(2);
    expect(out).toContain('>1. Barn<');
    expect(out).toContain('>2. New spot<');
    // A spot added in the panel starts in the middle, where it will be saved.
    expect(out).toContain('--x:40%;--y:35%;--w:20%;--h:30%');
    expect(out).not.toMatch(/<a[^>]*href="\/maker"[^>]*class="[^"]*spot/);
  });
});
