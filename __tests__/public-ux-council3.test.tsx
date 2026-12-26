// Third UX council round on publiSH's public site (2026-12-20): a quieter Try it button, one filled button per
// screen on Pricing, the Start form's (required)/(optional) marks in one place, the phone filter chips and header,
// and the 404's one button. Source-level and renderToStaticMarkup checks: jsdom cannot start in this repo.
// Nothing here touches money wording.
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
const media = (css: string, query: string) => {
  const at = css.indexOf(`@media (${query})`);
  if (at < 0) throw new Error(`no @media (${query})`);
  return css.slice(at);
};

beforeEach(async () => {
  const { setSiteKey } = await import('@/lib/site');
  setSiteKey('showcase');
});
afterEach(() => {
  globalThis.__SITE_KEY__ = undefined;
});

describe('the Try it button', () => {
  const css = read('components/showcase/TryIt.module.css');
  const src = read('components/showcase/TryIt.tsx');

  it('is one button until pressed: no layout pills or hint line beside it', async () => {
    const { default: PublishPage } = await import('@/components/showcase/PublishPage');
    const html = renderToStaticMarkup(<PublishPage pageKey="home" makers={false} />);
    const dock = html.slice(html.lastIndexOf('<div', html.indexOf('data-try-fab')), html.indexOf('id="try-panel"'));
    expect((dock.match(/<button/g) ?? []).length).toBe(1);
    expect(html).not.toContain('aria-label="Page layout"');
    expect(html).not.toContain('id="try-hint"');
    // Once opened, the panel still offers the page's designs, looks, colours, fonts, buttons and sections.
    for (const legend of ['Page design', 'Template looks', 'Colors', 'Fonts', 'Buttons', 'Sections']) expect(html).toContain(`>${legend}</legend>`);
  });

  it('the template demos keep their own "Try it" words, in their bars now (public-ux-demo-try.test.tsx)', () => {
    expect(src).toMatch(/export function TryItBarButton[\s\S]*?<SlidersHorizontal size=\{16\} aria-hidden="true" \/> Try it\n/);
    expect(read('components/showcase/Viewer.tsx')).toMatch(/<SlidersHorizontal size=\{16\} aria-hidden="true" \/> Try it\n/);
  });

  it('has no lilac fill, closed or open, so the page purple is the only accent', () => {
    // The demo bar's and the viewer's buttons (the corner .fab and .dock are gone).
    const demo = read('components/showcase/DemoSite.module.css');
    for (const sel of ['button.ghost', "button.ghost[aria-expanded='true']"]) expect(rule(demo, sel), sel).not.toMatch(/#b48ef0|background: #/i);
    const viewer = read('components/showcase/Viewer.module.css');
    for (const sel of ['.try', ".try[aria-expanded='true']"]) expect(rule(viewer, sel), sel).not.toMatch(/#b48ef0|background: var/i);
    expect(css).not.toMatch(/\.layouts|\.hint|\.dockRow|\.fab|\.dock/);
  });

  it('is small but still a 44px target (the viewer’s; a demo’s own bar is 36px, 34px under 800px, like its other links)', () => {
    const viewer = read('components/showcase/Viewer.module.css');
    expect(rule(viewer, '.try')).toContain('min-height: 44px');
    expect(rule(viewer, '.try')).toContain('padding: 0 0.9rem');
  });

  it('the foot of a page keeps its own padding: the button is in the header now, not over the footer (council 4)', async () => {
    const chrome = read('components/showcase/PublishChrome.module.css');
    expect(rule(chrome, '.foot')).toContain('padding: 1rem 0 2rem');
    expect(chrome).not.toContain('--try-dock-space');
    expect(chrome).not.toContain('.foot[data-try]');

    const { default: PublishChrome } = await import('@/components/showcase/PublishChrome');
    for (const p of ['/', '/templates', '/pricing', '/start', '/privacy']) {
      const html = renderToStaticMarkup(<PublishChrome current={p} makers={false}><p>x</p></PublishChrome>);
      expect(html.slice(html.indexOf('<footer'), html.indexOf('>', html.indexOf('<footer'))), p).not.toContain('data-try');
    }
  });

  it('Home tells visitors the button’s real name', async () => {
    const { PUBLISH_PAGES } = await import('@/components/showcase/publish-pages');
    const home = JSON.stringify(PUBLISH_PAGES.home);
    expect(home).toContain('Press **Try other looks**');
    expect(home).not.toContain('Press **Try it**');
  });
});

describe('one filled button per screen on Pricing', () => {
  it('the opening section’s buttons take the outlined look, keyed on that section only', () => {
    const chrome = read('components/showcase/PublishChrome.module.css');
    const r = rule(chrome, ".page [data-try-sid='price-hero'] :global(.btn)");
    expect(r).toContain('background: transparent');
    expect(r).toContain('border: 1px solid var(--text)');
    expect(chrome).toMatch(/\[data-try-sid='price-hero'\] :global\(\.btn\):hover \{[^}]*background: var\(--text\)/);
  });

  it('the hero’s Ask for a quote keeps its words and link, inside that section', async () => {
    const { default: PublishPage } = await import('@/components/showcase/PublishPage');
    const html = renderToStaticMarkup(<PublishPage pageKey="pricing" makers={false} />);
    const hero = html.slice(html.indexOf('data-try-sid="price-hero"'), html.indexOf('data-try-sid="price-plans"'));
    expect(hero).toMatch(/<a href="\/start" class="btn">.*Ask for a quote.*<\/a>/);
  });

  it('in the plans, Start with Shop is the only filled button', () => {
    const plans = read('components/showcase/PlanTable.tsx');
    expect(plans).toContain("className={p.featured ? 'btn' : 'btn btn-outline'}");
    expect(plans).toMatch(/<Link href="\/start" className="btn btn-outline">Ask for a quote<\/Link>/);
  });
});

describe('the Start form marks', () => {
  const css = read('components/showcase/PublishChrome.module.css');
  it('(required) and (optional) both sit right after the label’s words, with the box on its own line below', () => {
    expect(css).toMatch(/\.page :global\(\.lhd-cf\) > label \{ display: flex; flex-wrap: wrap; align-items: baseline; \}/);
    expect(css).toMatch(/\.page :global\(\.lhd-cf\) > label > :is\(input, select, textarea\) \{ order: 2; flex: 0 0 100%;/);
    expect(css).toMatch(/\.page :global\(\.lhd-cf \.lhd-cf-hint\) \{ order: 1; margin-left: 0\.3em; \}/);
    expect(css).toMatch(/label:has\(:is\(input, select, textarea\):required\)::after \{ content: '\(required\)'; order: 1; margin-left: 0\.3em;/);
  });
});

describe('phones', () => {
  it('the filter chips fade out at the right edge, over the next chip, and the last one can scroll clear', () => {
    const phone = media(read('components/showcase/PublishParts.module.css'), 'max-width: 640px');
    expect(phone).toMatch(/\.chips \{[^}]*padding: 2px 40px 6px 16px/);
    expect(phone).toMatch(/\.chips \{[^}]*mask-image: linear-gradient\(to right, #000 calc\(100% - 40px\), transparent\)/);
  });

  it('the header leaves 10px above the Start button and the wordmark', () => {
    const chrome = read('components/showcase/PublishChrome.module.css');
    const phone = chrome.slice(chrome.indexOf('@media (max-width: 720px)'), chrome.indexOf('@media (max-width: 420px)'));
    expect(phone).toContain('.top .wrap { padding-top: 10px; }');
    expect(phone).toMatch(/\.cta \{ position: absolute; top: 10px;/);
  });
});
