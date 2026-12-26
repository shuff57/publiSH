// Page editor council round 3 (2026-12-20): the publish finish, Check site, real page addresses, the canvas tab,
// Delete's place and the field boxes. Source-level and renderToStaticMarkup checks (jsdom cannot start in this repo).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkedAgoLine } from '@/components/admin-ui/site-check-summary';
import { fixesOn, hostOf, pageMeta, servedPath } from '@/components/site-sections/page-status';
import { SECTION_DEFS } from '@/components/site-sections/defs';
import { PAGE_INFO } from '@/components/site-sections/defaults';
import { siteLinks } from '@/components/site-sections/links';
import { newSection } from '@/lib/builder/ops';
import { PALETTES } from '@/lib/site-theme';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const editor = read('components/builder/Editor.tsx');
const editorCss = read('components/builder/Editor.module.css');
const rule = (css: string, selector: string) => {
  const at = css.indexOf(`\n${selector} {`);
  return at < 0 ? '' : css.slice(at, css.indexOf('}', at) + 1);
};

describe('After Publish: a separate receipt', () => {
  const review = read('components/builder/SimpleEditor.tsx');
  const reviewCss = read('components/builder/SimpleEditor.module.css');
  it('keeps the confirmation in the preview area, independent of the edit controls and save status', () => {
    expect(review).toContain('preview && finished && <section className={css.receipt}');
    expect(review).toContain('aria-labelledby="published-title"');
    expect(rule(reviewCss, '.receipt')).toContain('grid-area:preview');
    expect(rule(reviewCss, '.receipt')).toContain('overflow:auto');
    expect(review).toContain('hidden={preview && finished}');
    expect(editorCss).not.toContain('.status[data-live]');
  });

  it('keeps receipt actions large enough for touch', () => {
    expect(rule(reviewCss, '.receipt a, .receipt button')).toContain('min-height: 48px;');
  });

  it('keeps the published URL and copy after a successful update', () => {
    expect(editor).toContain('const [done, setDone] = useState<Published>(null);');
    expect(editor).toContain('receipt={done}');
    expect(editor).toContain('text: publishedMessage({ page: props.pageName, address, note }), href');
    expect(editor).toContain('props.viewLink === false || props.offline ? null');
    expect(review).toContain('p.receipt?.href &&');
    expect(review).toContain('onClick={p.leave}>Done editing');
    expect(review).toContain('p.fixLabel &&');
  });
});

describe('Check site', () => {
  const report = read('components/admin-ui/SiteCheckReport.tsx');
  it('says when it was checked', () => {
    expect(checkedAgoLine(1_000, 1_000)).toBe('Checked just now');
    expect(checkedAgoLine(0, 60_000)).toBe('Checked a minute ago');
    expect(checkedAgoLine(0, 4 * 60_000 + 5_000)).toBe('Checked 4 minutes ago');
    expect(checkedAgoLine(0, 60 * 60_000)).toBe('Checked an hour ago');
    expect(checkedAgoLine(0, 3 * 60 * 60_000)).toBe('Checked 3 hours ago');
    expect(checkedAgoLine(0, 48 * 60 * 60_000)).toBe('Checked 2 days ago');
    expect(checkedAgoLine(5_000, 0)).toBe('Checked just now');
  });

  it('runs again from nothing, with the server findings fetched again', () => {
    expect(report).toContain('}, [pages, run]);');
    expect(report).toMatch(/async function scan\(\) \{\s*\/\/[^\n]*\n\s*setLayout\(empty\);\s*setCheckedAt\(null\);/);
    expect(report).toMatch(/const checkAgain = \(\) => \{\s*setRun\(\(n\) => n \+ 1\);\s*router\.refresh\(\);/);
  });

  it('starts the hidden layout frames only after the page has its own fonts', () => {
    expect(report).toContain('await document.fonts?.ready;');
    expect(report.indexOf('await pageSettled(signal);')).toBeLessThan(report.indexOf('measure(page, viewport, signal)'));
  });
});

describe('Pages list: real addresses and what is left', () => {
  const site = { links: siteLinks({ noShop: true, contactPath: '/contact' }), contactPath: '/contact' };
  it('names the address a visitor types, never one the site does not serve', () => {
    expect(servedPath({ key: 'maker', ...PAGE_INFO.maker }, site)).toBe('/maker');
    // The contact page at the site's own contact address.
    expect(servedPath({ key: 'custom', ...PAGE_INFO.custom }, site)).toBe('/contact');
    // No shop: no past collections page.
    expect(servedPath({ key: 'menus', ...PAGE_INFO.menus }, site)).toBeNull();
    expect(servedPath({ key: 'home', ...PAGE_INFO.home }, site)).toBe('/');
    expect(servedPath({ key: 'privacy', ...PAGE_INFO.privacy }, site)).toBe('/privacy');
  });

  it('shows the host, the status and the count to fix', () => {
    expect(hostOf('https://www.example.test/')).toBe('www.example.test');
    expect(hostOf(undefined)).toBe('');
    expect(pageMeta('Published', '/', { host: 'example.test' })).toBe('Published · example.test');
    expect(pageMeta('Unpublished changes', '/maker', { host: 'example.test', fixes: 2 })).toBe('Unpublished changes · 2 to fix · example.test/maker');
    expect(pageMeta('Published', null, { host: 'example.test' })).toBe('Published');
    expect(pageMeta('Published', '/menus/…', { host: 'example.test' })).toBe('Published');
    expect(pageMeta('Published', '/maker', { fixes: 0 })).toBe('Published · /maker');
  });

  it('counts the same fixes the editor does, and none where it can not tell', () => {
    const photo = newSection(SECTION_DEFS.photo);
    photo.content.image = '/templates/photos/one.webp';
    photo.content.imageAlt = '';
    const doc = { version: 1 as const, sections: [photo] };
    expect(fixesOn(doc, {}, SECTION_DEFS)).toBe(1);
    expect(fixesOn({ ...doc, sections: [{ ...photo, hidden: true }] }, {}, SECTION_DEFS)).toBe(0);
    expect(fixesOn({ ...doc, sections: [{ ...photo, shared: 'x' }] }, {}, SECTION_DEFS)).toBeNull();
    expect(fixesOn(null, {}, SECTION_DEFS)).toBeNull();
  });
});

describe('The section tab on the page, and Delete', () => {
  const canvas = read('components/builder/Canvas.tsx');
  const canvasCss = read('components/builder/Canvas.module.css');
  it('reveals separate move controls on request and draws them back at full size', () => {
    expect(canvasCss).toContain('.bar:not([data-moving]) .barBtn { display:none; }');
    expect(canvasCss).toMatch(/\.bar\[data-moving\] :is\(\.grip, \.barBtn, \.finishMove\) \{[^}]*min-height:48px/);
    expect(canvasCss).toContain('transform: scale(calc(1 / var(--editor-zoom, 1)));');

    expect(canvas).toContain("document.documentElement.style.setProperty('--editor-zoom', String(Math.min(1, m.scale)))");
    expect(editor).toContain("if (ready.current) send({ type: 'zoom', scale });");
    expect(editor).toContain("send({ type: 'zoom', scale: zoomRef.current });");
  });
});

describe('Field boxes in the side panel', () => {
  const box = rule(editorCss, '.input, .textarea');
  it('are near-white with an outline of 3:1 or more against the panel, in every site colour', () => {
    expect(box).toContain('background: var(--bg-raised, var(--bg));');
    expect(box).toContain('border: 1px solid color-mix(in srgb, var(--text-muted) 75%, var(--bg));');
    const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
    const lum = (c: number[]) => {
      const [r, g, b] = c.map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio = (a: number[], b: number[]) => {
      const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };
    for (const p of PALETTES) {
      const border = rgb(p.muted).map((m, i) => m * 0.75 + rgb(p.bg)[i] * 0.25);
      expect(ratio(border, rgb(p.bg)), p.id).toBeGreaterThanOrEqual(3);
      expect(ratio(border, rgb(p.raised)), p.id).toBeGreaterThanOrEqual(3);
    }
  });
});
