// @vitest-environment happy-dom
// A menu link to a part of the page they are already at ("/#menu"): the browser does nothing for the same address, so
// the header goes there itself (components/Header.tsx). Made-up sites only.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import './helpers/test-sites';

vi.mock('next/navigation', () => ({ usePathname: () => '/', useRouter: () => ({ push: () => {} }) }));
vi.mock('next/link', () => ({ default: ({ href, onClick, children, ...rest }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...rest} href={href} onClick={(e) => { e.preventDefault(); onClick?.(e); }}>{children}</a> }));

const { default: Header } = await import('@/components/Header');
const { CartProvider } = await import('@/lib/cart');
const { default: SiteProvider } = await import('@/components/SiteProvider');
const { publicSite } = await import('@/lib/site');

let root: Root;
let box: HTMLDivElement;
beforeEach(async () => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '<div id="box"></div><section id="menu"></section>';
  box = document.querySelector('#box')!;
  root = createRoot(box);
  await act(async () => root.render(<SiteProvider site={publicSite()}><CartProvider><Header nav={[{ label: 'Home', href: '/' }, { label: 'Shop', href: '/#menu' }]} /></CartProvider></SiteProvider>));
});
afterEach(async () => {
  await act(async () => root.unmount());
  window.location.hash = '';
});
const press = (words: string) => act(async () => {
  [...box.querySelectorAll('a')].find((a) => a.textContent!.trim() === words)!.click();
  await new Promise((done) => setTimeout(done, 40));
});

it('goes to the part again when its address is the one shown, and to the top for the page itself', async () => {
  const part = vi.fn();
  document.getElementById('menu')!.scrollIntoView = part;
  const top = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  // Not there yet: the browser follows the link.
  await press('Shop');
  expect(part).not.toHaveBeenCalled();
  window.location.hash = '#menu';
  await press('Shop');
  expect(part).toHaveBeenCalledOnce();
  expect(top).not.toHaveBeenCalled();
  await press('Home');
  expect(top).toHaveBeenCalledWith(0, 0);
});
