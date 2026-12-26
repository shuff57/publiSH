// The page editor's preview (/builder/...) shows 4U3D's finished mark, so the logo does not draw itself again each
// time the preview loads. Visitors still get the animated one.
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';

let pathname = '/';
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));

const { default: Header } = await import('@/components/Header');
const { CartProvider } = await import('@/lib/cart');
const { default: SiteProvider } = await import('@/components/SiteProvider');
const { publicSite, setSiteKey } = await import('@/lib/site');
const { TEST_SITES } = await import('./helpers/test-sites');
const { SITES } = await import('@/lib/sites');
// A made-up shop whose logo is a plain picture, which has no "finished" version to swap in.
const still = { src: '/brand/test-logo.jpeg', width: 134, height: 46, recolor: false };
(SITES as Record<string, object>).teststill = { ...TEST_SITES.testcandles, key: 'teststill', logo: still, wordmark: still };

afterEach(() => setSiteKey(undefined));

const at = (path: string, key: '4u3d' | 'teststill' = '4u3d') => {
  pathname = path;
  setSiteKey(key);
  return renderToStaticMarkup(
    <SiteProvider site={publicSite()}>
      <CartProvider>
        <Header />
      </CartProvider>
    </SiteProvider>
  );
};

it('shows the finished mark in the editor preview and the animated one to visitors', () => {
  expect(at('/')).toContain('/brand/4u3d-filament-trace.svg');
  expect(at('/builder/home')).toContain('/brand/4u3d-wordmark.svg');
  expect(at('/builder/home')).not.toContain('filament-trace');
  // In the animated logo's box (147 by 51), so it is the size visitors see it.
  expect(at('/builder/home')).toContain('aspect-ratio:147 / 51');
});

it('leaves a logo that does not move as it is', () => {
  expect(at('/builder/home', 'teststill')).toContain('%2Fbrand%2Ftest-logo.jpeg');
});
