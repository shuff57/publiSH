// UX review of publiSH's public site (2026-12-18): phone header, plan buttons, one h1 on Pricing and Templates,
// the invite page's button, the 404's buttons, the empty Makers page, the Try it bar on the Start page and
// the Start form's look. Source-level and renderToStaticMarkup checks: jsdom cannot start in this repo.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import './helpers/test-sites';

vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock('next/server', () => ({ connection: async () => {} }));
vi.mock('@/lib/makers-menu', () => ({ makersLink: async () => false }));

vi.setConfig({ testTimeout: 30_000 });

const read = (f: string) => readFileSync(path.join(process.cwd(), f), 'utf8');
const count = (html: string, re: RegExp) => (html.match(re) ?? []).length;

afterEach(() => {
  globalThis.__SITE_KEY__ = undefined;
});

describe('phone header', () => {
  const css = read('components/showcase/PublishChrome.module.css');
  const phone = css.slice(css.indexOf('@media (max-width: 720px)'), css.indexOf('@media (max-width: 420px)'));

  it('keeps Pricing (and Templates, Hosted sites, Log in) visible, and hides the rest', () => {
    expect(phone).toMatch(/\.link \{ display: none; \}/);
    for (const href of ['/templates', '/pricing', '/hosted-sites']) expect(phone).toContain(`.link[href='${href}']`);
    expect(phone).toContain('.link.login');
  });

  it('is two rows: the Start button sits beside the wordmark, the links take the second row', () => {
    expect(phone).toMatch(/\.nav \{[^}]*flex: 1 1 100%/);
    expect(phone).toMatch(/\.cta \{[^}]*position: absolute/);
    // The header's own minimum height of 64px is dropped on phones, so the two rows are about 80px, not 130.
    expect(phone).toMatch(/\.top \.wrap \{[^}]*min-height: 0/);
  });

  it('still has the Start button and Pricing in the header markup', async () => {
    const { default: PublishChrome } = await import('@/components/showcase/PublishChrome');
    const html = renderToStaticMarkup(<PublishChrome current="/pricing" makers={false}><p>x</p></PublishChrome>);
    expect(html).toMatch(/<a href="\/pricing"[^>]*aria-current="page"/);
    expect(html).toMatch(/<a href="\/start"[^>]*>Start your site<\/a>/);
  });

  it('marks Start as the current page without a second filled action or a link that resets the request', async () => {
    const { default: PublishChrome } = await import('@/components/showcase/PublishChrome');
    const html = renderToStaticMarkup(<PublishChrome current="/start" makers><p>x</p></PublishChrome>);
    const header = html.slice(html.indexOf('<header'), html.indexOf('</header>'));
    expect(header).toMatch(/<span [^>]*aria-current="page">Start your site<\/span>/);
    expect(header).not.toContain('href="/start"');
    expect(header).not.toContain('class="btn ');
    expect(header).toContain('href="/login"');
  });
});

describe('Start form', () => {
  const css = read('components/showcase/PublishChrome.module.css');

  it('Send is the page’s filled primary button, and "(optional)" sits inline after the label', () => {
    expect(css).toMatch(/:global\(\.lhd-cf\) button \{[^}]*background: var\(--btn-bg\)[^}]*color: var\(--btn-text\)/);
    expect(css).toMatch(/:global\(\.lhd-cf\) > label \{ display: flex; flex-wrap: wrap; align-items: baseline; \}/);
    expect(css).toContain(':global(.lhd-cf .lhd-cf-hint)');
  });

  it('the form column lines up with the page heading: wide, like the heading', async () => {
    const { PUBLISH_PAGES } = await import('@/components/showcase/publish-pages');
    for (const d of PUBLISH_PAGES.start.designs) {
      const heading = d.sections[0];
      const form = d.sections.find((s) => s.type === 'contact')!;
      // The studio design opens with the form itself (its heading is the form's own), so it only needs to be self-consistent.
      if (heading.type !== 'contact') expect(form.layout.width, d.id).toBe(heading.layout.width ?? 'wide');
    }
  });

  it('the Start page has no fixed Try it bar at all (on any screen), so it never covers the fields', () => {
    // Was phones only; now only Home and Templates have the bar (__tests__/public-ux-followups.test.tsx).
    // Since council 4 the button is in the header, drawn only on Home and Templates (PublishChrome, hasTryIt); TryIt
    // itself draws no button at all, so it needs no hideButton.
    expect(read('components/showcase/PublishChrome.tsx')).toContain('{hasTryIt(current) && <TryItHeaderButton');
    expect(read('components/showcase/TryIt.tsx')).not.toMatch(/hideButton|styles\.dock|dockNoPhone/);
  });
});

describe('Pricing and Templates', () => {
  it('each plan card has one button to the start page; there is one h1', async () => {
    const { default: PlanTable } = await import('@/components/showcase/PlanTable');
    const html = renderToStaticMarkup(<PlanTable />);
    expect(count(html, /<h1[ >]/g)).toBe(1);
    expect(html).toMatch(/<h1[^>]*>Pricing<\/h1>/);
    expect(html).toMatch(/<a href="\/start" class="btn btn-outline">Start with Site<\/a>/);
    expect(html).toMatch(/<a href="\/start" class="btn">Start with Shop<\/a>/);
  });

  it('the Templates part carries the page’s one h1', async () => {
    const { default: TemplatesGrid } = await import('@/components/showcase/TemplatesGrid');
    const props = { templates: [], categories: [] };
    expect(renderToStaticMarkup(<TemplatesGrid {...props} art={false} />)).toMatch(/<h1[^>]*>Templates<\/h1>/);
    expect(renderToStaticMarkup(<TemplatesGrid {...props} art />)).toMatch(/<h1[^>]*>Art studies<\/h1>/);
  });

  it('each of those pages is built so that this part, and nothing else, owns the h1 (no second h1 from a hero)', async () => {
    const { PUBLISH_PAGES, designDoc } = await import('@/components/showcase/publish-pages');
    const { mainHeadingId } = await import('@/components/site-sections/render');
    for (const key of ['pricing', 'templates'] as const) {
      for (const d of PUBLISH_PAGES[key].designs) {
        const id = mainHeadingId(designDoc(d));
        expect(d.sections.find((s) => s.id === id)?.type, `${key}/${d.id}`).toBe('core');
      }
    }
  }, 30_000);

  it('prices are untouched: the plan prices still come from lib/hosting-plans.ts', () => {
    expect(read('components/showcase/PlanTable.tsx')).toContain('HOSTING_MONTHLY.site');
  });
});

describe('dead ends', () => {
  it('the invite page without an invite has a real button to the start page', () => {
    const src = read('components/showcase/JoinForm.tsx');
    expect(src).toMatch(/<Link href="\/start" className="btn">Ask about your site<\/Link>/);
  });

  it('the 404 has Go to the home page as its one button, with Pricing and Start your site as text links beside it', async () => {
    const { setSiteKey } = await import('@/lib/site');
    setSiteKey('showcase');
    const { default: NotFound } = await import('@/app/not-found');
    const html = renderToStaticMarkup(await NotFound());
    expect(html).toContain('Page not found');
    expect(html).toMatch(/<a href="\/" class="btn">Go to the home page<\/a>/);
    expect(html).toMatch(/<a href="\/pricing" style="[^"]*text-decoration:underline[^"]*">Pricing<\/a>/);
    expect(html).toMatch(/<a href="\/start" style="[^"]*min-height:44px[^"]*">Start your site<\/a>/);
    expect(count(html.slice(html.indexOf('id="page-content"')), /class="btn[ "]/g)).toBe(1);
  });

  it('the makers page hides its nine chips while nobody is listed, and shows them once somebody is', async () => {
    const { CraftChips } = await import('@/components/showcase/Makers');
    const { CRAFTS } = await import('@/lib/market-crafts');
    expect(renderToStaticMarkup(<CraftChips counts={{}} />)).toBe('');
    expect(renderToStaticMarkup(<CraftChips counts={Object.fromEntries(CRAFTS.map((c) => [c.slug, 0]))} />)).toBe('');
    const some = renderToStaticMarkup(<CraftChips counts={{ [CRAFTS[0].slug]: 2 }} />);
    expect(some).toContain('aria-label="Crafts"');
    expect(count(some, /<li>/g)).toBe(CRAFTS.length + 1);
  });

  it('the empty makers directory keeps its note', async () => {
    const { MakerGrid } = await import('@/components/showcase/Makers');
    expect(renderToStaticMarkup(<MakerGrid makers={[]} />)).toContain('No makers listed yet');
  });
});
