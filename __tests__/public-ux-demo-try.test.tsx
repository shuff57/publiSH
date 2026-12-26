// Follow-up to the fourth UX council round (2026-12-20, Fitts): a template demo's Try it button floated over the
// sample site's bottom-right corner (and, on hoops and tutor, needed its own column beside the scene's pause button).
// It is now in a bar: a demo opened directly draws it in publiSH's bar above the sample site (DemoSite), and inside
// the template viewer it is in the viewer's bar beside Computer and Phone, talking to the sample site's panel in the
// frame by message (try-frame.ts). Nothing floats. Source-level and renderToStaticMarkup checks: jsdom cannot start
// in this repo. The bars were measured in a browser on all 28 demos at 320-1440px.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import './helpers/test-sites';

vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));

vi.setConfig({ testTimeout: 60_000 });

const read = (f: string) => readFileSync(path.join(process.cwd(), f), 'utf8');
/** Everything between a selector's braces (the first rule that starts with it). */
const rule = (css: string, selector: string): string => {
  const at = css.indexOf(`${selector} {`);
  if (at < 0) throw new Error(`no rule for ${selector}`);
  return css.slice(at, css.indexOf('}', at));
};
/** The body of one @media block. */
const media = (css: string, query: string) => {
  const at = css.indexOf(`@media (${query}) {`);
  if (at < 0) throw new Error(`no @media (${query})`);
  let depth = 0;
  for (let i = css.indexOf('{', at); i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}' && --depth === 0) return css.slice(at, i + 1);
  }
  throw new Error(`unclosed @media (${query})`);
};
const count = (s: string, needle: string) => s.split(needle).length - 1;

beforeEach(async () => {
  const { setSiteKey } = await import('@/lib/site');
  setSiteKey('showcase');
});
afterEach(() => {
  globalThis.__SITE_KEY__ = undefined;
});

const demo = async (key: string, search: Record<string, string> = {}) => {
  const { default: Demo } = await import('@/app/demo/[key]/page');
  return renderToStaticMarkup(await Demo({ params: Promise.resolve({ key }), searchParams: Promise.resolve(search) }));
};
/** The button that carries the Try it mark, from its opening tag to its end. */
const tryButton = (html: string) => {
  const at = html.indexOf('data-try-fab');
  return html.slice(html.lastIndexOf('<button', at), html.indexOf('</button>', at) + '</button>'.length);
};

describe('a demo opened directly: Try it is in publiSH’s bar above the sample site', () => {
  it('every template: one button, in the bar, before the sample site starts, with the panel it opens', async () => {
    const { TEMPLATES } = await import('@/components/site-sections/templates');
    expect(TEMPLATES.length).toBe(29);
    for (const t of TEMPLATES) {
      const html = await demo(t.key);
      expect(count(html, 'data-try-fab'), t.key).toBe(1);
      const at = html.indexOf('data-try-fab');
      // Inside publiSH's bar, which comes before the sample site (data-demo-site), never in or after it.
      expect(at, t.key).toBeLessThan(html.indexOf('data-demo-site'));
      expect(at, t.key).toBeGreaterThan(html.indexOf('Try the editor</a>'));
      expect(at, t.key).toBeLessThan(html.indexOf('Start with this one</a>'));
      expect(html, t.key).toContain('id="try-panel"');
    }
  });

  it('keeps its name and what it does: "Try it", a real button, controlling the panel, closed at first', async () => {
    const button = tryButton(await demo('hoops'));
    expect(button).toMatch(/^<button type="button" class="[^"]*ghost[^"]*" aria-expanded="false" aria-controls="try-panel" data-try-fab="">/);
    expect(button.replace(/<svg[\s\S]*?<\/svg>/, '')).toMatch(/> Try it<\/button>$/);
    expect(button).not.toContain('tabindex="-1"');
  });

  it('card pictures (?shot=1) have no button; inside the viewer the frame has none either (the viewer’s bar has it)', async () => {
    for (const search of [{ shot: '1' }, { in: 'viewer' }, { in: 'viewer', shot: '1' }] as Record<string, string>[]) {
      const html = await demo('bakery', search);
      expect(html, JSON.stringify(search)).not.toContain('data-try-fab');
      expect(html, JSON.stringify(search)).toContain('id="try-panel"');
    }
  });

  it('is outlined like the bar’s other links, and open it gets a ring, never a fill: Start with this one stays the one filled button', () => {
    const css = read('components/showcase/DemoSite.module.css');
    const button = rule(css, 'button.ghost');
    expect(button).toContain('background: transparent');
    const open = rule(css, "button.ghost[aria-expanded='true']");
    expect(open).not.toMatch(/background/);
    expect(open).toMatch(/box-shadow: inset 0 0 0 1px/);
    expect(css).toContain('.cta { color: #1b1e23; background: #b48ef0; }');
  });

  it('up to 800px the sample’s name takes its own line, and on phones Try it shares a row with Start (the bar is no taller)', () => {
    const css = read('components/showcase/DemoSite.module.css');
    // The block, not the one-line scroll-margin rule for the same width.
    const tablet = css.slice(css.indexOf('@media (max-width: 800px) {\n'), css.indexOf('@media (max-width: 640px) {\n'));
    expect(tablet.length).toBeGreaterThan(0);
    expect(tablet).toContain('.what { flex-basis: 100%; order: 3; font-size: 13px; }');
    expect(tablet).toContain('.actions { flex: 1 1 0; min-width: 0; flex-wrap: wrap; justify-content: flex-end; }');
    expect(tablet).toContain('button.ghost { padding: 0 8px; gap: 4px; }');
    expect(media(css, 'max-width: 359px')).toContain('button.ghost svg { display: none; }');
    // The skip link still lands below the bar: measured 56px over 800, 83 up to 800, 125 up to 640, 167 up to 360.
    expect(css).toContain('.bar ~ * .content { scroll-margin-top: 72px; }');
    expect(css).toContain('@media (max-width: 800px) { .bar ~ * .content { scroll-margin-top: 104px; } }');
    expect(css).toContain('@media (max-width: 640px) { .bar ~ * .content { scroll-margin-top: 140px; } }');
    expect(css).toContain('@media (max-width: 360px) { .bar ~ * .content { scroll-margin-top: 184px; } }');
  });
});

describe('inside the template viewer: Try it is in the viewer’s bar', () => {
  const viewer = async () => {
    const { default: Viewer } = await import('@/components/showcase/Viewer');
    return renderToStaticMarkup(<Viewer templateKey="hoops" label="Basketball coaching" sample="Eastside Hoops" />);
  };

  it('one button, after Computer and Phone and before Try the editor, named "Try it", closed at first', async () => {
    const html = await viewer();
    expect(count(html, 'data-try-fab')).toBe(1);
    const at = html.indexOf('data-try-fab');
    expect(at).toBeGreaterThan(html.indexOf('>Phone</button>'));
    expect(at).toBeLessThan(html.indexOf('Try the editor'));
    expect(at).toBeLessThan(html.indexOf('<iframe'));
    const button = tryButton(html);
    expect(button).toContain('type="button"');
    expect(button).toContain('aria-expanded="false"');
    // Its panel is in the frame's document, so there is nothing here for aria-controls to point at.
    expect(button).not.toContain('aria-controls');
    expect(button.replace(/<svg[\s\S]*?<\/svg>/, '')).toMatch(/> Try it<\/button>$/);
  });

  it('a 44px outlined button that stays shown on phones (the size buttons hide under 760px) and is never filled', () => {
    const css = read('components/showcase/Viewer.module.css');
    const r = rule(css, '.try');
    expect(r).toContain('min-height: 44px');
    expect(r).toContain('background: transparent');
    expect(rule(css, ".try[aria-expanded='true']")).not.toMatch(/background/);
    expect(media(css, 'max-width: 760px')).toContain('.size, .name span { display: none; }');
    expect(media(css, 'max-width: 760px')).not.toMatch(/\.try/);
  });

  it('the template’s name is never squeezed narrower than a word, so the bar never scrolls sideways', () => {
    const css = read('components/showcase/Viewer.module.css');
    expect(rule(css, '.name')).toContain('flex: 1 1 8rem');
    expect(media(css, 'max-width: 760px')).toContain('.name { min-width: auto; }');
  });
});

describe('the viewer and the frame talk by message, on this origin only', () => {
  it('a message is one of ours only with its type and an open flag', async () => {
    const { TRY_FRAME, isTryFrameMessage } = await import('@/components/showcase/try-frame');
    expect(isTryFrameMessage({ type: TRY_FRAME, open: true })).toBe(true);
    expect(isTryFrameMessage({ type: TRY_FRAME, open: false, focus: true })).toBe(true);
    for (const bad of [null, 'x', { type: TRY_FRAME }, { type: TRY_FRAME, open: 'yes' }, { type: 'other', open: true }]) expect(isTryFrameMessage(bad)).toBe(false);
  });

  it('the frame listens only to its parent and the viewer only to its own frame, and neither posts to any origin', () => {
    const tryIt = read('components/showcase/TryIt.tsx');
    expect(tryIt).toContain('e.source !== window.parent || e.origin !== location.origin || !isTryFrameMessage(e.data)');
    const viewer = read('components/showcase/Viewer.tsx');
    expect(viewer).toContain('e.origin !== location.origin || !frame.current || e.source !== frame.current.contentWindow || !isTryFrameMessage(e.data)');
    for (const src of [tryIt, viewer]) {
      expect(src).not.toMatch(/postMessage\([^)]*'\*'/);
      expect(count(src, 'postMessage(')).toBe(count(src, ', location.origin)'));
    }
  });

  it('closed from inside the frame (Escape or Close), the keyboard goes back to the viewer’s button', () => {
    const tryIt = read('components/showcase/TryIt.tsx');
    expect(tryIt).toContain("if (framed) window.parent.postMessage({ type: TRY_FRAME, open: false, focus: true } satisfies TryFrameState, location.origin);");
    expect(read('components/showcase/Viewer.tsx')).toContain('if (e.data.focus) tryButton.current?.focus();');
  });

  it('the demo page tells the panel it is framed only inside the viewer', () => {
    const page = read('app/demo/[key]/page.tsx');
    expect(page).toContain("const framed = sp.in === 'viewer';");
    expect(page).toMatch(/<TryIt[\s\S]*?framed=\{framed\}/);
    expect(page).toContain("tryButton={sp.shot !== '1'}");
  });
});

describe('nothing floats over a sample site any more', () => {
  it('TryIt draws no button of its own, and its stylesheet has no corner button or scene column', () => {
    const src = read('components/showcase/TryIt.tsx');
    expect(src).not.toMatch(/styles\.(dock|fab)\b|hideButton/);
    const css = read('components/showcase/TryIt.module.css');
    expect(css).not.toMatch(/\.fab\b|\.dock\b|data-scene-motion/);
    // The panel is the only fixed thing it draws, and only while open.
    expect(count(css, 'position: fixed')).toBe(1);
    expect(rule(css, '.panel')).toContain('position: fixed');
    expect(css).toContain('.panel[hidden] { display: none; }');
  });

  it('the scene pause button no longer carries a mark for it', () => {
    expect(read('components/site-sections/SceneAtmosphere.tsx')).not.toContain('data-scene-motion');
  });
});
