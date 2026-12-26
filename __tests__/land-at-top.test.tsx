// @vitest-environment happy-dom
// A new page starts at its top (components/LandAtTop.tsx): Next.js keeps a small scroll, which puts half a heading under the bar.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import LandAtTop from '@/components/LandAtTop';

const at = { path: '/admin' };
vi.mock('next/navigation', () => ({ usePathname: () => at.path }));

it('goes to the top of a new page, but keeps the place on the way back, for a link to a place, and after a long scroll', async () => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  const to = vi.fn();
  vi.stubGlobal('scrollTo', to);
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  const go = async (path: string, y: number) => { to.mockClear(); Object.defineProperty(window, 'scrollY', { value: y, configurable: true }); at.path = path; await act(async () => root.render(<LandAtTop key="k" {...{ n: path }} />)); return to.mock.calls.length; };
  expect(await go('/admin', 70)).toBe(0);
  expect(await go('/admin/classes', 70)).toBe(1);
  expect(to).toHaveBeenCalledWith({ top: 0, behavior: 'instant' });
  expect(await go('/admin/classes', 70)).toBe(0);
  window.history.replaceState(null, '', '/admin');
  window.dispatchEvent(new PopStateEvent('popstate'));
  expect(await go('/admin', 70)).toBe(0);
  // A link to a place on the same page is not going back.
  window.dispatchEvent(new PopStateEvent('popstate'));
  expect(await go('/admin/facts', 70)).toBe(1);
  expect(await go('/admin/pieces', 900)).toBe(0);
  window.location.hash = '#last';
  expect(await go('/admin/orders', 70)).toBe(0);
  window.location.hash = '';
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});
