// Second batch of fixes for publiSH's public site (2026-12-19): tap targets, small text, the Try it bar only on
// Home and Templates (with a visible label), required marks and the preselected template on Start, the renamed Home
// section, a Contact link in every footer, and Makers kept out of search while nobody is listed. Source-level and
// renderToStaticMarkup checks: jsdom cannot start in this repo. Nothing here touches money wording.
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
const ORIGIN = 'https://publish.lefthanddev.com';

beforeEach(async () => {
  const { setSiteKey } = await import('@/lib/site');
  setSiteKey('showcase');
});
afterEach(() => {
  globalThis.__SITE_KEY__ = undefined;
});

/** The rule for a selector, from a stylesheet: everything between its braces (the first rule that starts with it). */
const rule = (css: string, selector: string): string => {
  const at = css.indexOf(`${selector} {`);
  if (at < 0) throw new Error(`no rule for ${selector}`);
  return css.slice(at, css.indexOf('}', at));
};
const minHeights = (css: string, selector: string) => [...rule(css, selector).matchAll(/min-height: (\d+)px/g)].map((m) => Number(m[1]));

describe('tap targets: every link and button in the header, footer, chips and forms is at least 44px tall', () => {
  const chrome = read('components/showcase/PublishChrome.module.css');
  const parts = read('components/showcase/PublishParts.module.css');

  it('header links, the Log in link and the Start button', () => {
    expect(chrome).toMatch(/\.link \{ display: inline-flex; align-items: center; min-height: 44px; \}/);
    expect(minHeights(chrome, '.cta')).toEqual([44]);
    // On phones too, where the links take a row of their own.
    const phone = chrome.slice(chrome.indexOf('@media (max-width: 720px)'), chrome.indexOf('@media (max-width: 420px)'));
    expect(phone).toMatch(/\.link\[href='\/templates'\][^{]*\{[^}]*min-height: 44px/);
    expect(phone).toMatch(/\.cta \{[^}]*min-height: 44px/);
  });

  it('on desktop the 44px links fit inside the header’s own 64px minimum, so the bar does not grow', () => {
    expect(rule(chrome, '.top .wrap')).toContain('min-height: 64px');
    expect(chrome).not.toMatch(/\.link \{[^}]*margin-block: -4px/);
  });

  it('footer links are 44px targets with an even gap, and the footer is a list of them', async () => {
    expect(minHeights(chrome, '.footNav a')).toEqual([44]);
    expect(rule(chrome, '.footNav ul')).toMatch(/gap: 0 0\.5rem/);
    const { default: PublishChrome } = await import('@/components/showcase/PublishChrome');
    const html = renderToStaticMarkup(<PublishChrome current="/pricing" makers={false}><p>x</p></PublishChrome>);
    const foot = html.slice(html.indexOf('<footer'));
    expect(foot).toContain('aria-label="Footer"');
    expect((foot.match(/<li>/g) ?? []).length).toBe(4);
  });

  it('filter chips, template card buttons, plan buttons and the form buttons', () => {
    expect(minHeights(parts, '.chips button')).toEqual([44]);
    expect(minHeights(parts, '.links :global(.btn)')).toEqual([44]);
    expect(minHeights(parts, '.plan :global(.btn)')).toEqual([44]);
    expect(minHeights(parts, '.build :global(.btn)')).toEqual([44]);
    expect(minHeights(chrome, '.page :global(.lhd-cf) button')).toEqual([44]);
    expect(minHeights(chrome, '.page :global(.btn)')).toEqual([44]);
    expect(minHeights(read('components/showcase/JoinForm.module.css'), '.submit')).toEqual([44]);
    expect(minHeights(read('components/showcase/Viewer.module.css'), '.bar :global(.btn)')).toEqual([44]);
    // Try it in the template viewer's bar (the corner button in TryIt.module.css is gone).
    expect(minHeights(read('components/showcase/Viewer.module.css'), '.try')).toEqual([44]);
  });
});

describe('text size', () => {
  it('descriptions and body text are at least 14px; eyebrow labels and text links are 12px, not 11px', () => {
    const parts = read('components/showcase/PublishParts.module.css');
    expect(rule(parts, '.text')).toContain('font-size: max(0.95rem, 14px)');
    expect(rule(parts, '.sample')).toContain('max(0.875rem, 14px)');
    expect(rule(parts, '.clientUses')).toContain('max(0.88rem, 14px)');
    const chrome = read('components/showcase/PublishChrome.module.css');
    expect(chrome).toMatch(/\.page :is\(\[class\*='sections_eyebrow'\], \[class\*='sections_textLink'\]\) \{ font-size: 12px; \}/);
  });

  it('the shared section styles that creators’ own sites use are left alone', () => {
    const sections = read('components/site-sections/sections.module.css');
    // 11px where the site draws its own look; at least 13px everywhere else (--read-min, app/globals.css).
    expect(sections).toMatch(/\.eyebrow \{[^}]*font: 500 max\(var\(--read-min\), 11px\)/);
    expect(read('app/globals.css')).toMatch(/html\[data-own-css\] \{ --read-min: 0px;/);
  });
});

describe('the Try it bar', () => {
  it('is only on Home and Templates, as one button whose words say what it does', async () => {
    const { default: PublishPage } = await import('@/components/showcase/PublishPage');
    for (const key of ['home', 'templates'] as const) {
      const html = renderToStaticMarkup(<PublishPage pageKey={key} makers={false} />);
      expect(html, key).toContain('data-try-fab');
      // In the header since council 4: the words sit in a span so phones can show the icon alone.
      expect(html, key).toMatch(/<button[^>]*data-try-fab[^>]*>.*?Try other looks<\/span><\/button>/);
    }
    for (const key of ['pricing', 'start'] as const) {
      const html = renderToStaticMarkup(<PublishPage pageKey={key} makers={false} />);
      expect(html, key).not.toContain('data-try-fab');
      expect(html, key).not.toContain('Try other looks');
    }
  });

  it('the bar is a real button, reachable by keyboard, that opens the panel', () => {
    // In the header (TryItHeaderButton) and a demo's bar (TryItBarButton) since councils 4 and its follow-up.
    const src = read('components/showcase/TryIt.tsx');
    expect(src).not.toMatch(/tabIndex=\{-1\}[^>]*data-try-fab/);
    expect(src).toMatch(/<button\s+type="button"\s+className=\{className\}\s+aria-expanded=\{shared\.open\}\s+aria-controls="try-panel"/);
    expect(src).toMatch(/<button type="button" className=\{className\} aria-expanded=\{shared\.open\} aria-controls="try-panel"/);
  });

  it('only those pages mention Try it in the footer', async () => {
    const { default: PublishChrome } = await import('@/components/showcase/PublishChrome');
    const footer = (current: string) => {
      const html = renderToStaticMarkup(<PublishChrome current={current} makers={false}><p>x</p></PublishChrome>);
      return html.slice(html.indexOf('<footer'));
    };
    expect(footer('/')).toContain('Press Try other looks');
    expect(footer('/templates')).toContain('Press Try other looks');
    for (const p of ['/pricing', '/start', '/privacy', '/hosted-sites', '/makers']) expect(footer(p), p).not.toContain('Press Try');
  });
});

describe('the Start form', () => {
  it('marks required fields in words, the way the embed marks "(optional)"', () => {
    const css = read('components/showcase/PublishChrome.module.css');
    expect(css).toMatch(/:global\(\.lhd-cf\) > label:has\(:is\(input, select, textarea\):required\)::after \{ content: '\(required\)'/);
  });

  it('asks for name, email and the kind of site as required, and makes no promise about reply times', async () => {
    const { SITES } = await import('@/lib/sites');
    expect(SITES.showcase.contactFields.find((f) => f.name === 'kind')?.required).toBe(true);
    const { PUBLISH_PAGES } = await import('@/components/showcase/publish-pages');
    expect(JSON.stringify(PUBLISH_PAGES.start)).not.toMatch(/within \d+|working days/i);
  });

  it('"Start with this one" links to /start?template=<key>, and the page preselects that template', async () => {
    const { default: TemplatesGrid } = await import('@/components/showcase/TemplatesGrid');
    const html = renderToStaticMarkup(
      <TemplatesGrid art={false} categories={[{ key: 'x', label: 'X' }]} templates={[{ key: 'kiln', label: 'Ceramics', sample: 'Kiln & Co', description: 'd', category: 'x' }]} />,
    );
    expect(html).toContain('href="/start?template=kiln"');
    // The route passes ?template= to the page, which keeps only a key that is a real template.
    expect(read('app/[slug]/page.tsx')).toContain("slug === 'start' ? sp.template : undefined");
    const page = read('components/showcase/PublishPage.tsx');
    expect(page).toContain('TEMPLATES.find((t) => t.key === template)');
    expect(page).toContain('contactValues: { template: picked.label }');
    // And the form only preselects an answer that is one of its options, so an unknown key or label does nothing.
    const { TEMPLATES } = await import('@/components/site-sections/templates');
    const { SITES } = await import('@/lib/sites');
    const options = SITES.showcase.contactFields.find((f) => f.name === 'template')!.options!;
    for (const t of TEMPLATES) expect(options, t.key).toContain(t.label);
  });

  it('a template key that does not exist preselects nothing', async () => {
    const { default: PublishPage } = await import('@/components/showcase/PublishPage');
    const html = renderToStaticMarkup(<PublishPage pageKey="start" template="no-such-template" makers={false} />);
    expect(html).not.toContain('"value":"');
  });
});

describe('Home', () => {
  it('"Change it yourself" is a step title only; the section is "Edit your own page"', async () => {
    const { PUBLISH_PAGES } = await import('@/components/showcase/publish-pages');
    const titles = PUBLISH_PAGES.home.designs.flatMap((d) => d.sections.map((s) => (s.content as { title?: string }).title));
    expect(titles).toContain('Edit your own page');
    expect(titles).not.toContain('Change it yourself');
    const { default: PublishPage } = await import('@/components/showcase/PublishPage');
    const html = renderToStaticMarkup(<PublishPage pageKey="home" makers={false} />);
    expect(html.match(/Change it yourself/g)?.length).toBe(1);
    expect(html).toContain('Edit your own page');
  });
});

describe('footer Contact link', () => {
  it('is on every page of the public site, and goes to the support address the privacy page publishes', async () => {
    const { LEGAL } = await import('@/lib/legal');
    expect(LEGAL.supportEmail).toBe('support@lefthanddev.com');
    const { default: PublishChrome } = await import('@/components/showcase/PublishChrome');
    for (const current of ['/', '/templates', '/pricing', '/start', '/privacy', '/terms', '/login', '/join', '/hosted-sites', '/makers', '']) {
      const html = renderToStaticMarkup(<PublishChrome current={current} makers={false}><p>x</p></PublishChrome>);
      expect(html.slice(html.indexOf('<footer')), current).toContain('<a href="mailto:support@lefthanddev.com">Contact</a>');
    }
    // The privacy page reads the same constant.
    expect(read('app/privacy/page.tsx')).toContain('{LEGAL.supportEmail}');
  });

  it('the 404 and the pages that use PublishChrome all get it from the one footer', () => {
    for (const f of ['app/not-found.tsx', 'app/privacy/page.tsx', 'app/terms/page.tsx', 'app/login/page.tsx', 'app/join/page.tsx', 'components/showcase/HostedSites.tsx', 'components/showcase/Makers.tsx', 'components/showcase/CardShell.tsx', 'components/showcase/PublishPage.tsx']) {
      expect(read(f), f).toContain('PublishChrome');
    }
  });
});

describe('Makers while nobody is listed', () => {
  it('is not in the footer, whether or not it is in the menu', async () => {
    const { default: PublishChrome } = await import('@/components/showcase/PublishChrome');
    for (const makers of [false, true]) {
      const html = renderToStaticMarkup(<PublishChrome current="/" makers={makers}><p>x</p></PublishChrome>);
      expect(html.slice(html.indexOf('<footer')), String(makers)).not.toContain('/makers');
    }
  });

  it('the sitemap leaves the directory out until MAKERS_MENU_MIN makers are listed, but keeps the join page', async () => {
    const { showcaseSitemap } = await import('@/lib/showcase');
    const { MAKERS_MENU_MIN } = await import('@/lib/market-crafts');
    const few = showcaseSitemap(['a-shop', 'b-shop'].slice(0, MAKERS_MENU_MIN - 1));
    for (const p of ['/makers', '/makers/about', '/makers/candles']) expect(few).not.toContain(`<loc>${ORIGIN}${p}</loc>`);
    expect(few).toContain(`<loc>${ORIGIN}/makers/join</loc>`);
    expect(few).toContain(`<loc>${ORIGIN}/makers/m/a-shop</loc>`);
    expect(showcaseSitemap()).not.toContain(`<loc>${ORIGIN}/makers</loc>`);
    const enough = showcaseSitemap(['a-shop', 'b-shop', 'c-shop']);
    for (const p of ['/makers', '/makers/about', '/makers/join', '/makers/candles']) expect(enough).toContain(`<loc>${ORIGIN}${p}</loc>`);
  });

  it('the page still works for direct visits but asks search engines to leave it out', async () => {
    const { makersMetadata } = await import('@/components/showcase/Makers');
    expect(makersMetadata('Makers', 'd', '/makers', false).robots).toEqual({ index: false, follow: true });
    expect(makersMetadata('Makers', 'd', '/makers').robots).toBeUndefined();
    expect(makersMetadata('Makers', 'd', '/makers', false).alternates?.canonical).toBe(`${ORIGIN}/makers`);
    // Wired to the same count that decides the menu link.
    expect(read('app/makers/page.tsx')).toContain("'/makers', await makersLink())");
  });
});

describe('money wording is untouched', () => {
  it('lib/hosting-plans.ts and the plan table are not part of this change', () => {
    expect(read('components/showcase/PlanTable.tsx')).toContain('HOSTING_MONTHLY.site');
  });
});
