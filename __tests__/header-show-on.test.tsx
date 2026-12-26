// Header links that show on some pages only (Admin → Menus, lib/site-menus.ts): each link shows on every page, the
// home page only, or the other pages only, and at most MAX_HEADER_LINKS show on any one page. Made-up sites only.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let sqlite: DatabaseSync;
let pathname = '/';
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));

const menus = await import('@/lib/site-menus');
const { default: Header } = await import('@/components/Header');
const { default: MenusForm, LinkRows } = await import('@/components/admin-ui/MenusForm');
const { CartProvider } = await import('@/lib/cart');
const { default: SiteProvider } = await import('@/components/SiteProvider');
const { publicSite } = await import('@/lib/site');

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  menus.resetMenusCache();
  pathname = '/';
});

const footer = { heading: 'Pages', items: [{ label: 'About', href: '/maker' }] };
const L = (label: string, show?: 'home' | 'others', button?: true) => ({ label, href: `/${label.toLowerCase()}`, ...(button ? { button } : {}), ...(show ? { show } : {}) });
const check = (header: unknown[]) => menus.validateMenus({ header, footer });

describe('checked on save', () => {
  it('keeps "home" and "others", and drops the choice on a footer link', () => {
    const v = check([L('Home', 'others'), L('Projects', 'home'), L('Apps'), L('Contact', 'home', true)]);
    expect(v).toMatchObject({ ok: true });
    if (!v.ok) return;
    expect(v.value.header).toEqual([L('Home', 'others'), L('Projects', 'home'), L('Apps'), L('Contact', 'home', true)]);
    const f = menus.validateMenus({ header: [L('Home')], footer: { heading: 'Pages', items: [{ label: 'About', href: '/maker', show: 'home' }] } });
    expect(f.ok && f.value.footer.items[0]).toEqual({ label: 'About', href: '/maker' });
  });

  it('refuses any other "show"', () => {
    for (const show of ['all', 'HOME', 1, true]) expect(check([{ label: 'A', href: '/a', show }]), String(show)).toMatchObject({ ok: false, error: expect.stringMatching(/pick where it shows/) });
    expect(check([{ label: 'A', href: '/a', show: null }])).toMatchObject({ ok: true });
  });

  it('counts the links showing on each page, not the links in the menu', () => {
    const every = Array.from({ length: 4 }, (_, i) => L(`E${i}`));
    // 4 everywhere + 2 home-only + 2 others-only: 6 on each page, 8 in the menu.
    expect(check([...every, L('H1', 'home'), L('H2', 'home'), L('O1', 'others'), L('O2', 'others')])).toMatchObject({ ok: true });
    expect(check([...every, L('H1', 'home'), L('H2', 'home'), L('H3', 'home')])).toMatchObject({ ok: false, error: expect.stringMatching(/^The home page would show 7 header links; at most 6 .*"Other pages"/) });
    expect(check([...every, L('O1', 'others'), L('O2', 'others'), L('O3', 'others')])).toMatchObject({ ok: false, error: expect.stringMatching(/^Every other page would show 7 header links; at most 6 .*"Home only"/) });
    // Six home-only and six others-only is the most the menu holds.
    const twelve = [...Array.from({ length: 6 }, (_, i) => L(`H${i}`, 'home')), ...Array.from({ length: 6 }, (_, i) => L(`O${i}`, 'others'))];
    expect(menus.MAX_HEADER_STORED).toBe(12);
    expect(check(twelve)).toMatchObject({ ok: true });
    expect(check([...twelve, L('X', 'home')])).toMatchObject({ ok: false, error: expect.stringMatching(/at most 12 links/) });
  });

  it('adding a page to the header (Page settings) is refused only when a page that would show it is full', async () => {
    const db = d1(sqlite);
    const homeOnly = Array.from({ length: 6 }, (_, i) => L(`H${i}`, 'home'));
    await menus.saveSiteMenus(db, { ...menus.DEFAULT_MENUS, header: homeOnly });
    expect(await menus.setHeaderLink(db, '/x', 'X', true)).toMatch(/full .*the home page/);
    await menus.saveSiteMenus(db, { ...menus.DEFAULT_MENUS, header: homeOnly.slice(0, 5).concat(Array.from({ length: 6 }, (_, i) => L(`O${i}`, 'others'))) });
    expect(await menus.setHeaderLink(db, '/x', 'X', true)).toMatch(/full .*the other pages/);
    await menus.saveSiteMenus(db, { ...menus.DEFAULT_MENUS, header: homeOnly.slice(0, 5).concat(Array.from({ length: 5 }, (_, i) => L(`O${i}`, 'others'))) });
    expect(await menus.setHeaderLink(db, '/x', 'X', true)).toBeNull();
    expect((await menus.getSiteMenus(db)).header).toHaveLength(11);
  });
});

describe('shown on the page', () => {
  const nav = [L('Home', 'others'), L('Projects', 'home'), L('Apps'), L('Contact', 'home', true)];
  const render = () =>
    renderToStaticMarkup(
      <SiteProvider site={publicSite()}>
        <CartProvider>
          <Header nav={nav} />
        </CartProvider>
      </SiteProvider>
    );
  // The desktop menu and the phone sheet each list the links.
  const desktop = (html: string) => html.slice(html.indexOf('data-nav="header"'), html.indexOf('</nav>'));
  const sheet = (html: string) => html.slice(html.indexOf('id="mobile-nav"'));
  const hrefs = (part: string) => [...part.matchAll(/href="([^"]+)"/g)].map((m) => m[1]).filter((h) => !['/account', '/cart'].includes(h));

  it('the home page shows its own links, keeping each link’s place number for the editor’s drag', () => {
    const html = render();
    expect(hrefs(desktop(html))).toEqual(['/projects', '/apps', '/contact']);
    expect(desktop(html)).toMatch(/data-nav-item="1"[^>]*href="\/projects"|href="\/projects"[^>]*data-nav-item="1"/);
    expect(desktop(html)).toMatch(/data-nav-item="3"/);
    expect(desktop(html)).not.toMatch(/data-nav-item="0"/);
    expect(hrefs(sheet(html))).toEqual(['/projects', '/apps', '/contact']);
  });

  it('other pages show theirs', () => {
    pathname = '/about';
    const html = render();
    expect(hrefs(desktop(html))).toEqual(['/home', '/apps']);
    expect(hrefs(sheet(html))).toEqual(['/home', '/apps']);
  });

  it('the page editor’s preview of the home page counts as the home page; of another page, as another page', () => {
    pathname = '/builder/home';
    expect(hrefs(desktop(render()))).toEqual(['/projects', '/apps', '/contact']);
    pathname = '/builder/about';
    expect(hrefs(desktop(render()))).toEqual(['/home', '/apps']);
  });

  it('links saved before the choice existed show everywhere', () => {
    expect(menus.showsOn({}, true)).toBe(true);
    expect(menus.showsOn({}, false)).toBe(true);
    expect(menus.headerCounts([{}, { show: 'home' }, { show: 'others' }])).toEqual({ home: 2, others: 2 });
  });
});

describe('Admin → Menus', () => {
  it('each header link has a "shows on" choice, and the form says how many show on each page', () => {
    const html = renderToStaticMarkup(
      <>
      <LinkRows legend="Header menu" buttons links={[L('Home', 'others'), L('Projects', 'home'), L('Apps')]} max={12} pages={[]} onChange={() => {}} />
      <LinkRows legend="Footer menu" links={[L('Footer')]} max={12} pages={[]} onChange={() => {}} />
      <MenusForm menus={{ header: [L('Home', 'others'), L('Projects', 'home'), L('Apps')], footer: { ...footer, tagline: '' } }} pages={[]} />
      </>
    );
    expect(html.match(/shows on<\/label>/g)).toHaveLength(3);
    expect(html).toMatch(/<option value="" selected="">All pages<\/option>/);
    expect(html).toContain('The home page shows 2 of 6. Other pages show 2 of 6.');
    // The footer links have no such choice.
    expect(html.match(/<select/g)).toHaveLength(3);
  });

  it('the header menu can hold more than six links, since some may show on one kind of page only', () => {
    const six = Array.from({ length: 6 }, (_, i) => L(`H${i}`, 'home'));
    const html = renderToStaticMarkup(<MenusForm menus={{ header: six, footer: { ...footer, tagline: '' } }} pages={[]} />);
    expect(html.match(/Add a link/g)).toHaveLength(2);
    expect(html).toContain('The home page shows 6 of 6. Other pages show 0 of 6.');
    const twelve = [...six, ...Array.from({ length: 6 }, (_, i) => L(`O${i}`, 'others'))];
    expect(renderToStaticMarkup(<MenusForm menus={{ header: twelve, footer: { ...footer, tagline: '' } }} pages={[]} />)).toContain('the most this menu can hold (12)');
  });
});
