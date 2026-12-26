// @vitest-environment happy-dom
// The drop storefront's moving parts in a browser: the phone menu's links, the menu's drag preview, the announcement's
// pause button and the admin card when the network drops. Made-up shops only.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import './helpers/test-sites';

let pathname = '/';
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: null, status: 'unauthenticated' }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { default: Header } = await import('@/components/storefront/drop/Header');
const { default: Ticker } = await import('@/components/storefront/drop/Ticker');
const { default: AnnouncementCard } = await import('@/components/admin-ui/AnnouncementCard');
const { CartProvider } = await import('@/lib/cart');
const { default: SiteProvider } = await import('@/components/SiteProvider');
const { publicSite } = await import('@/lib/site');

let root: Root;
beforeEach(() => {
  pathname = '/';
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});
const show = (el: React.ReactNode) =>
  act(async () =>
    root.render(
      <SiteProvider site={publicSite()}>
        <CartProvider>{el}</CartProvider>
      </SiteProvider>
    )
  );
const header = (nav: { label: string; href: string }[]) => <Header name="Thread Club" logo={null} nav={nav} instagram={null} themeToggle={false} />;
const words = (sel: string) => [...document.querySelectorAll(sel)].map((a) => a.textContent);
const click = (sel: string) => act(async () => document.querySelector<HTMLElement>(sel)!.click());

describe('phone menu', () => {
  const links = () => words('[aria-label="Mobile navigation"] a').slice(0, -2);

  it('has its own Home link, then the menu', async () => {
    await show(header([{ label: 'Pieces', href: '/products' }, { label: 'Story', href: '/about' }]));
    await click('[aria-label="Open navigation menu"]');
    expect(links()).toEqual(['Home', 'Pieces', 'Story']);
  });

  it('does not link the front page twice when the menu already has it', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    await show(header([{ label: 'Shop', href: '/' }, { label: 'Story', href: '/about' }]));
    await click('[aria-label="Open navigation menu"]');
    expect(links()).toEqual(['Shop', 'Story']);
    expect(errors.mock.calls.filter((c) => /same key/.test(String(c[0])))).toEqual([]);
    errors.mockRestore();
  });
});

it('the page editor sees a dragged menu link move at once', async () => {
  pathname = '/builder/home';
  const nav = [{ label: 'Pieces', href: '/products' }, { label: 'Story', href: '/about' }];
  await show(header(nav));
  await act(async () => void window.dispatchEvent(new CustomEvent('builder:nav-move', { detail: { nav: 'header', from: 0, to: 1 } })));
  expect(words('[data-nav="header"] [data-nav-item]')).toEqual(['Story', 'Pieces']);
});

it('the announcement stops and starts by its button', async () => {
  await show(<Ticker text="New drop Friday" />);
  const state = () => document.querySelector('button')!.parentElement!.getAttribute('data-paused');
  expect(state()).toBeNull();
  await click('button');
  expect(state()).toBe('true');
  expect(document.querySelector('button')!.textContent).toBe('Play announcement');
  await click('button');
  expect(state()).toBe('false');
});

it('a dropped network says so and lets the owner save again', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
  await show(<AnnouncementCard initial={{ text: 'Hi', visible: true, bgColor: '#000000', textColor: '#ffffff' }} />);
  await click('button[type="submit"]');
  expect(document.querySelector('[role="status"]')!.textContent).toContain('Could not reach the site');
  expect(document.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(false);
});
