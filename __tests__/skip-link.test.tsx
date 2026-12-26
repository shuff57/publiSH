// @vitest-environment happy-dom
// "Skip to main content" (WCAG 2.4.1): on a hosted site and on publiSH's own pages it is the first thing the keyboard
// reaches, and it lands after the header's last link, on an element that takes focus (tabindex -1). publiSH's header
// (PublishChrome) is inside the layout’s one main landmark, so there it points at the page just after that header; a
// template's sample site (/demo/<key>, DemoSite) does the same, past publiSH's bar and the sample header. Made-up sites only.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/font-loaders', () => ({ FONT_VARIABLE_CLASSES: '' }));
const cf = vi.hoisted(() => ({ env: {} as Record<string, unknown> }));
vi.mock('@opennextjs/cloudflare', () => ({ getCloudflareContext: () => ({ env: cf.env }), initOpenNextCloudflareForDev: () => {} }));
vi.mock('next/script', () => ({ default: ({ src }: { src: string }) => <script async src={src} /> }));
vi.mock('next/navigation', () => ({ usePathname: () => '/', useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }), useSearchParams: () => new URLSearchParams() }));

const { default: RootLayout } = await import('@/app/layout');
const { default: ContactEmbed } = await import('@/components/ContactEmbed');
const { default: PublishChrome } = await import('@/components/showcase/PublishChrome');
const { default: DemoSite } = await import('@/components/showcase/DemoSite');
const { resetMenusCache } = await import('@/lib/site-menus');

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  resetMenusCache();
});
afterEach(() => {
  vi.unstubAllEnvs();
  cf.env = {};
  globalThis.__SITE_KEY__ = undefined;
});

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

async function page(siteKey: string, children: React.ReactNode) {
  vi.stubEnv('SITE', siteKey);
  const html = renderToStaticMarkup(await RootLayout({ children }));
  return new DOMParser().parseFromString(html, 'text/html');
}

/** The first focusable element (outside anything hidden), the skip link's target, and the header's last link. */
function check(doc: Document) {
  const focusable = [...doc.body.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((e) => !e.closest('[hidden]'));
  const skip = focusable[0] as HTMLAnchorElement;
  const id = skip.getAttribute('href')?.replace(/^#/, '') ?? '';
  const target = doc.getElementById(id);
  const header = doc.querySelector('header');
  const lastInHeader = [...(header?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].pop();
  return { skip, target, header, lastInHeader };
}
const follows = (a: Node, b: Node) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

describe('Skip to main content', () => {
  it.each(['showcase', '4u3d'])('renders the sample contact form on a scoped %s Worker', async (key) => {
    cf.env.PUBLISH_LOGIN_SITES = {};
    const doc = await page(key, <ContactEmbed />);
    expect(doc.querySelector('form textarea[name="message"]')).toBeTruthy();
    expect(doc.querySelector('[data-lhd-contact]')).toBeNull();
    expect(doc.querySelector('script[src*="contact.lefthanddev.com"]')).toBeNull();
  });

  it('honors a process-only scope in the root layout and keeps the unscoped form', async () => {
    vi.stubEnv('PUBLISH_LOGIN_SITES', '{}');
    const scoped = await page('showcase', <ContactEmbed />);
    expect(scoped.querySelector('[data-lhd-contact]')).toBeNull();
    vi.unstubAllEnvs();
    const normal = await page('showcase', <ContactEmbed />);
    expect(normal.querySelector('[data-lhd-contact]')).toBeTruthy();
    expect(normal.querySelector('script[src*="contact.lefthanddev.com"]')).toBeTruthy();
  });
  it('on a hosted site: first, and lands on <main> after the site header', async () => {
    const doc = await page('testcandles', <p>Test page</p>);
    const { skip, target, header, lastInHeader } = check(doc);
    expect(skip.className).toBe('skip-link');
    expect(skip.textContent).toBe('Skip to main content');
    expect(target?.tagName).toBe('MAIN');
    expect(target?.getAttribute('tabindex')).toBe('-1');
    expect(header?.getAttribute('data-part')).toBe('header');
    expect(lastInHeader).toBeTruthy();
    expect(follows(lastInHeader!, target!)).toBe(true);
    expect(doc.querySelectorAll('.skip-link')).toHaveLength(1);
  });

  it('on publiSH’s own pages: first, and lands on the page just after publiSH’s header, inside <main>', async () => {
    const doc = await page('showcase', <PublishChrome current="/" makers>
      <h1>Test page</h1>
    </PublishChrome>);
    const { skip, target, lastInHeader } = check(doc);
    expect(skip.className).toBe('skip-link');
    expect(skip.textContent).toBe('Skip to main content');
    expect(target?.getAttribute('tabindex')).toBe('-1');
    expect(target?.closest('main')?.id).toBe('main-content');
    expect(target?.querySelector('h1')?.textContent).toBe('Test page');
    expect(lastInHeader?.textContent).toBe('Start your site');
    expect(follows(lastInHeader!, target!)).toBe(true);
    expect(doc.querySelectorAll('.skip-link')).toHaveLength(1);
  });

  it.each([false, true])('on a template’s sample site (framed: %s): first, and lands on the sample page after its header, inside <main>', async (framed) => {
    const doc = await page('showcase', <DemoSite name="Test Pottery" label="Ceramics" templateKey="kiln" category="shops" framed={framed} art={false}>
      <h1>Test page</h1>
    </DemoSite>);
    const { skip, target, header, lastInHeader } = check(doc);
    expect(skip.className).toBe('skip-link');
    expect(skip.textContent).toBe('Skip to main content');
    // Outside the sample site, whose click handler keeps its links from navigating.
    expect(skip.closest('[data-demo-site]')).toBeNull();
    expect(target?.id).toBe('demo-content');
    expect(target?.getAttribute('tabindex')).toBe('-1');
    expect(target?.closest('main')?.id).toBe('main-content');
    expect(target?.querySelector('h1')?.textContent).toBe('Test page');
    expect(header?.closest('[data-demo-site]')).toBeTruthy();
    expect(lastInHeader?.textContent).toBe('Visit');
    expect(follows(lastInHeader!, target!)).toBe(true);
    // publiSH's bar (unframed) comes before it too.
    if (!framed) expect(follows(doc.querySelector('a[href="/templates"]')!, target!)).toBe(true);
    expect(doc.querySelectorAll('main')).toHaveLength(1);
    expect(doc.querySelectorAll('.skip-link')).toHaveLength(1);
  });
});
