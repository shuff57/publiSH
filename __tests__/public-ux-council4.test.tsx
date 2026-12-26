// Fourth UX council round on publiSH's public site (2026-12-20, Fitts): the floating Try it button sat on a demo
// scene's round pause button, and on phones it covered the home photo and the first template card. publiSH's own
// pages now draw the button in their sticky header, so it stays in view and covers nothing (the template demos' button
// followed into their bars: public-ux-demo-try.test.tsx). Source-level and
// renderToStaticMarkup checks: jsdom cannot start in this repo. The positions were measured in a browser at 320-1440px.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import './helpers/test-sites';

vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock('next/server', () => ({ connection: async () => {} }));
vi.mock('@/lib/makers-menu', async () => ({ makersLink: async () => false, MAKERS_MENU_MIN: (await import('@/lib/market-crafts')).MAKERS_MENU_MIN }));

vi.setConfig({ testTimeout: 30_000 });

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

describe("publiSH's pages: Try other looks is in the header", () => {
  it('Home and Templates draw one button, inside the header, that opens the panel', async () => {
    const { default: PublishPage } = await import('@/components/showcase/PublishPage');
    for (const key of ['home', 'templates'] as const) {
      const html = renderToStaticMarkup(<PublishPage pageKey={key} makers={false} />);
      expect(count(html, 'data-try-fab'), key).toBe(1);
      const at = html.indexOf('data-try-fab');
      expect(at, key).toBeGreaterThan(html.indexOf('<header'));
      expect(at, key).toBeLessThan(html.indexOf('</header>'));
      const button = html.slice(html.lastIndexOf('<button', at), html.indexOf('</button>', at));
      expect(button, key).toContain('aria-controls="try-panel"');
      expect(button, key).toContain('aria-expanded="false"');
      expect(button, key).toContain('title="Try other looks"');
      // The short word shows under 1100px and is hidden from screen readers, so the name stays "Try other looks".
      expect(button, key).toMatch(/<span[^>]*aria-hidden="true"[^>]*>Try<\/span><span(?![^>]*aria-hidden)[^>]*>Try other looks<\/span>/);
      // The panel it controls is still on the page.
      expect(html, key).toContain('id="try-panel"');
    }
  });

  it('Pricing and Start still have no button', async () => {
    const { default: PublishPage } = await import('@/components/showcase/PublishPage');
    for (const key of ['pricing', 'start'] as const) {
      const html = renderToStaticMarkup(<PublishPage pageKey={key} makers={false} />);
      expect(html, key).not.toContain('data-try-fab');
    }
  });

  it('the header draws it only with the panel beside it: alone, PublishChrome has no button', async () => {
    const { default: PublishChrome } = await import('@/components/showcase/PublishChrome');
    for (const p of ['/', '/templates', '/privacy']) {
      const html = renderToStaticMarkup(<PublishChrome current={p} makers={false}><p>x</p></PublishChrome>);
      expect(html, p).not.toContain('data-try-fab');
    }
  });

  it('is a quiet outlined 44px target, so Start your site stays the one filled button', () => {
    const chrome = read('components/showcase/PublishChrome.module.css');
    const r = rule(chrome, '.try');
    expect(r).toContain('min-height: 44px');
    expect(r).toContain('background: transparent');
    expect(r).toMatch(/border: 1px solid/);
    expect(chrome).toMatch(/\.try:focus-visible \{[^}]*outline: 2px solid/);
  });

  it('under 1100px it shows its icon and the word Try (owner, 2026-12-20), its full words kept for screen readers', () => {
    const chrome = read('components/showcase/PublishChrome.module.css');
    expect(chrome).toContain('.tryShort { display: none; }');
    const mid = media(chrome, 'max-width: 1099px');
    expect(mid).toContain('.try { padding: 0 12px; }');
    expect(mid).toContain('.tryShort { display: inline; }');
    expect(mid).not.toMatch(/width: 44px/);
    expect(mid).toMatch(/\.tryLabel \{[^}]*position: absolute[^}]*width: 1px[^}]*height: 1px[^}]*overflow: hidden[^}]*clip-path: inset\(50%\)/);
  });

  it('on phones it sits on row one beside the wordmark from 375px up, and under 375px takes its own row', () => {
    const chrome = read('components/showcase/PublishChrome.module.css');
    // Measured: 65px wide, 6px after the wordmark, 9px clear of Start your site at 375.
    const phone = media(chrome, 'max-width: 720px');
    expect(phone).toContain('.top .wrap { column-gap: 6px; }');
    expect(phone).toContain('.try { margin: 0 auto 0 0; padding: 0 10px; gap: 4px; }');
    expect(phone).toContain('.try svg { width: 16px; height: 16px; }');
    expect(media(chrome, 'max-width: 374px')).toMatch(/\.try \{ order: 1; \}/);
  });

  it('Home’s copy points to the header, where the button now is', async () => {
    const { PUBLISH_PAGES } = await import('@/components/showcase/publish-pages');
    const home = JSON.stringify(PUBLISH_PAGES.home);
    expect(home).toContain('Press **Try other looks** at the top of this page');
    expect(home).not.toContain('at the bottom of this page');
  });
});

// The template demos' corner button and its scene-column rule are gone: the button is in the demo's bar or the
// template viewer's bar since the follow-up (__tests__/public-ux-demo-try.test.tsx).
