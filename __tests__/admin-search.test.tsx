// @vitest-environment happy-dom
// "Find anything" in a site's admin: what it offers each kind of site (lib/admin-search-items.ts), how plain words find
// it (lib/admin-search.ts), and the box itself (components/admin-ui/AdminSearch.tsx). Made-up sites only.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import juniper from '../e2e/client-site.json';
import type { NavItem } from '@/components/AdminMobileMenu';
import AdminSearch from '@/components/admin-ui/AdminSearch';
import RevealOnHash from '@/components/admin-ui/RevealOnHash';
import { useUnsaved } from '@/components/admin-ui/useUnsaved';
import { searchAdmin, type AdminSearchItem } from '@/lib/admin-search';
import { adminSearchItems, type AdminSearchState } from '@/lib/admin-search-items';
import type { SiteConfig } from '@/lib/sites';

vi.mock('next/link', () => ({
  default: ({ href, onClick, children, ...rest }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    // The test stays on its page: what matters is which link was pressed.
    <a href={href} {...rest} onClick={(e) => { onClick?.(e); e.preventDefault(); }}>{children}</a>
  ),
}));

const byMessage = juniper as unknown as SiteConfig;
const cartShop = { ...byMessage, orderBy: undefined } as SiteConfig;
const club = { ...byMessage, orderBy: undefined, classes: false, noShop: true } as SiteConfig;
const state: AdminSearchState = { connect: false, askToOpen: false, ownPages: [{ key: 'p-weddings', title: 'Wedding favours' }] };
const menu: NavItem[] = [
  { href: '/admin', label: 'Home' },
  { href: '/admin/pages/home', label: 'Edit my site' },
  { href: '/admin/pages?view=facts', label: 'Phone, address and hours' },
  { href: '/admin/classes', label: 'Classes' },
  { label: 'More', children: [{ href: '/admin/pages', label: 'All pages' }, { href: '/admin/pages?view=tools', label: 'Site tools' }] },
  { label: 'Settings', children: [{ href: '/admin/settings', label: 'Site settings' }, { href: '/admin/domain', label: 'Domain' }] },
  { href: '/', label: 'See my site' },
];
const items = (s: SiteConfig, more: Partial<AdminSearchState> = {}, nav = menu) => adminSearchItems(s, nav, { ...state, ...more });
const hrefs = (s: SiteConfig, more?: Partial<AdminSearchState>) => items(s, more).map((i) => i.href);
const first = (list: AdminSearchItem[], query: string) => searchAdmin(list, query)[0]?.label;

describe('plain words', () => {
  const list = items(byMessage);
  it.each([
    ['opening hours', 'Phone, address and hours'],
    ['add a product', 'Add a product'],
    ['logo', 'Change your logo'],
    ['change my logo', 'Change your logo'],
    ['domain', 'Domain'],
    ['add a class', 'Add a class'],
    ['classes', 'Classes'],
    ['  PHONE  number ', 'Phone, address and hours'],
    ['wedding', 'Edit page: Wedding favours'],
    ['password', 'Your password'],
    ['site style', 'Colors and fonts'],
    ['style', 'Colors and fonts'],
  ])('"%s" finds %s first', (query, label) => expect(first(list, query)).toBe(label));

  it.each([
    ['take the shop offline', 'Open or close your site'],
    ['private pickup details', 'Local pickup'],
    ['shipping policy', 'Edit page: Shipping and pickup'],
  ])('a cart shop: the screen\u2019s own words "%s" find %s first', (query, label) => expect(first(items(cartShop), query)).toBe(label));

  it('“stripe” finds payment setup first, where the site has it', () => {
    expect(first(items(cartShop, { connect: true }), 'stripe')).toBe('Set up payments');
  });

  it('asks every word to fit', () => {
    expect(searchAdmin(list, 'logo zebra')).toEqual([]);
  });

  it('offers the everyday things before anything is typed', () => {
    expect(searchAdmin(list, '  ').map((i) => i.label)).toEqual(['Edit my site', 'Phone, address and hours', 'Add a product', 'Add a class', 'Change your logo']);
  });
});

describe('only what this site has', () => {
  it('takes the menu as it is, with the menu section as the place', () => {
    const found = items(byMessage);
    expect(found.slice(0, 9).map((i) => i.href)).toEqual(['/admin', '/admin/pages/home', '/admin/pages?view=facts', '/admin/classes', '/admin/pages', '/admin/pages?view=tools', '/admin/settings', '/admin/domain', '/']);
    expect(found.find((i) => i.href === '/admin/domain')?.hint).toBe('Settings');
    // A site with no web address of its own to set up has no Domain in its menu, so none here either.
    expect(searchAdmin(items(byMessage, {}, menu.filter((n) => n.label !== 'Settings')), 'domain')).toEqual([]);
  });

  it('keeps shipping and tax to a shop with a cart', () => {
    for (const href of ['/admin/settings#st-ship', '/admin/settings#st-pickup', '/admin/settings#settings-taxes', '/admin/pages/cart', '/admin/pages/shipping']) {
      expect(hrefs(cartShop)).toContain(href);
      expect(hrefs(byMessage)).not.toContain(href);
      expect(hrefs(club)).not.toContain(href);
    }
  });

  it('offers no shop or classes to a site without them', () => {
    const found = items(club, {}, menu.filter((n) => n.label !== 'Classes')).map((i) => i.href);
    for (const href of found) expect(href).not.toMatch(/\/admin\/(pieces|classes|menus|gift-cards|discounts|orders|pages\/(piece|menus|pastMenu))/);
    expect(hrefs(byMessage)).toEqual(expect.arrayContaining(['/admin/pieces/new', '/admin/classes/new', '/admin/classes/passes']));
  });

  it('offers payment setup and opening the site only where their screens do', () => {
    expect(hrefs(cartShop)).not.toContain('/admin/settings#stripe-connect');
    expect(hrefs(cartShop, { connect: true })).toContain('/admin/settings#stripe-connect');
    expect(hrefs(cartShop)).not.toContain('/admin/open');
    expect(hrefs(cartShop, { askToOpen: true })).toContain('/admin/open');
  });

  it('leads only to screens that exist, and to parts those screens have', () => {
    const root = path.resolve(__dirname, '..');
    const all = [cartShop, byMessage, club].flatMap((s) => items(s, { connect: true, askToOpen: true }));
    const source = (dir: string): string => readdirSync(dir).map((name) => {
      const full = path.join(dir, name);
      return statSync(full).isDirectory() ? source(full) : full.endsWith('.tsx') ? readFileSync(full, 'utf8') : '';
    }).join('\n');
    const screens = source(path.join(root, 'components/admin-ui')) + readFileSync(path.join(root, 'app/(admin)/admin/settings/page.tsx'), 'utf8');
    for (const { href } of all) {
      if (href === '/') continue;
      const url = new URL(href, 'http://admin.test');
      let dir = path.join(root, 'app/(admin)');
      for (const part of url.pathname.split('/').filter(Boolean)) {
        const dynamic = readdirSync(dir).find((n) => /^\[\w+\]$/.test(n));
        dir = path.join(dir, existsSync(path.join(dir, part)) ? part : dynamic ?? part);
      }
      expect(existsSync(path.join(dir, 'page.tsx')), href).toBe(true);
      if (url.hash) expect(screens, href).toContain(`id="${url.hash.slice(1)}"`);
    }
  });
});

describe('the box', () => {
  let root: Root;
  let pressed: string[];
  const press = (target: EventTarget, key: string, more: KeyboardEventInit = {}) => act(async () => { target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more })); });
  const dialog = () => document.querySelector('dialog')!;
  const field = () => document.querySelector<HTMLInputElement>('[role=combobox]')!;
  const chosen = () => document.getElementById(field().getAttribute('aria-activedescendant')!)!;
  const type = (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), value);
    field().dispatchEvent(new Event('input', { bubbles: true }));
  });
  function Unsaved({ on }: { on: boolean }) { useUnsaved(on); return null; }
  const render = (unsaved = false, extra: React.ReactNode = null) => act(async () => root.render(<><Unsaved on={unsaved} /><AdminSearch items={items(cartShop)} />{extra}</>));
  const openBox = () => press(window, 'k', { ctrlKey: true });

  beforeEach(async () => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    root = createRoot(document.body.appendChild(document.createElement('div')));
    pressed = [];
    document.addEventListener('click', note);
    await render();
  });
  const note = (e: Event) => { const a = (e.target as Element).closest('a'); if (a) pressed.push(a.getAttribute('href')!); };
  afterEach(async () => {
    document.removeEventListener('click', note);
    await act(async () => root.unmount());
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('opens from its button and with Ctrl or Cmd+K, with the keyboard in the field', async () => {
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Find anything"]')!.click());
    expect(dialog().open).toBe(true);
    expect(document.activeElement).toBe(field());
    await openBox();
    expect(dialog().open).toBe(false);
    await press(window, 'K', { metaKey: true });
    expect(dialog().open).toBe(true);
  });

  it('stays shut in the page editor, which saves before it lets you leave', async () => {
    await render(false, <div data-page-editor="" />);
    await openBox();
    expect(dialog().open).toBe(false);
  });

  it('stays shut while another window is open', async () => {
    await render(false, <div role="dialog" aria-modal="true" />);
    await openBox();
    expect(dialog().open).toBe(false);
  });

  it('moves with the arrows, says how many there are, and Enter opens the chosen one', async () => {
    await openBox();
    await type('page');
    const options = document.querySelectorAll('[role=option]');
    expect(document.querySelector('[role=status]')!.textContent).toBe(`${options.length} results`);
    await press(field(), 'ArrowUp');
    expect(chosen()).toBe(options[options.length - 1]);
    await press(field(), 'ArrowDown');
    await press(field(), 'ArrowDown');
    expect(chosen().getAttribute('aria-selected')).toBe('true');
    const href = chosen().getAttribute('href');
    await press(field(), 'Enter');
    expect(pressed).toEqual([href]);
    expect(dialog().open).toBe(false);
  });

  it('says so when nothing fits, and points to Help', async () => {
    await openBox();
    await type('zebra');
    expect(dialog().textContent).toContain('Nothing found for “zebra”');
    expect(dialog().querySelector('a')!.getAttribute('href')).toBe('/admin/help');
  });

  it('asks before leaving unsaved work, as any link does', async () => {
    await render(true);
    const ask = vi.fn(() => false);
    window.confirm = ask;
    await openBox();
    await type('add a product');
    await press(field(), 'Enter');
    expect(ask).toHaveBeenCalledOnce();
    expect(pressed).toEqual([]);
  });

  it('opens the fold around a part of the screen already open, and moves the keyboard there', async () => {
    await render(false, <><RevealOnHash /><details><summary>Orders and delivery</summary><section id="settings-taxes">Sales tax</section></details></>);
    await openBox();
    await type('sales tax');
    await press(field(), 'Enter');
    await act(async () => { await new Promise((r) => setTimeout(r, 80)); });
    expect(document.querySelector('details')!.open).toBe(true);
    expect(document.activeElement?.id).toBe('settings-taxes');
  });
});
