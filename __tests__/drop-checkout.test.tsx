// jsdom cannot start in this repo (missing canvas binding), so this renders to static markup.
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ storefront: 'drop' as string | undefined, giftBalanceCents: 0 }));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }), usePathname: () => '/checkout', useSearchParams: () => new URLSearchParams() }));
vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock('@/components/SiteProvider', () => ({ useSite: () => ({ storefront: state.storefront, name: 'Example', supportEmail: 'hello@example.com' }) }));
vi.mock('@/lib/cart', () => ({ useCart: () => ({ hydrated: true, subtotal: 1250, items: [{ productId: 1, qty: 1, name: 'Example vest', price: 1250, image: '/a.jpg' }] }) }));
vi.mock('@/app/checkout/GiftBox', () => ({
  GiftBox: () => null,
  useGiftCard: () => ({ applied: state.giftBalanceCents ? { balanceCents: state.giftBalanceCents, last4: '1234' } : null }),
}));

const { default: CheckoutClient } = await import('@/app/checkout/CheckoutClient');
const settings = { freeShippingOver: null, shippingFlat: 0, pickupEnabled: false } as never;
const render = () => renderToStaticMarkup(<CheckoutClient settings={settings} initialFulfillment="ship" publishableKey={null} />);
const headerAmount = (html: string) => /dropToggleAmount[^>]*>([^<]*)</.exec(html)?.[1]?.trim();

beforeEach(() => { state.storefront = 'drop'; state.giftBalanceCents = 0; });

describe('a drop shop’s checkout', () => {
  it('writes prices with cents and thousands, in a labelled summary that starts open', () => {
    const html = render();
    expect(html).toMatch(/<aside[^>]*aria-label="Order summary"><details[^>]*open/);
    expect(headerAmount(html)).toBe('$1,250.00');
    expect(html).toContain('<span>Example vest × 1</span><span>$1,250.00</span>');
    expect(html).not.toContain('Subtotal');
  });

  it('names what is left to pay in the folded header when a gift card covers part or all of it', () => {
    state.giftBalanceCents = 30000;
    expect(headerAmount(render())).toBe('$950.00');
    state.giftBalanceCents = 200000;
    expect(headerAmount(render())).toBe('Nothing');
  });

  it('keeps a folded summary reachable at any width, and only its own page is narrowed', () => {
    const css = readFileSync('app/checkout/checkout.module.css', 'utf8');
    expect(css).toContain('.dropSummary:not([open]) > .dropToggle { display: flex; }');
    expect(css).toContain('.dropPage > .grid { grid-template-columns: minmax(0, 1fr); gap: 32px; }');
    expect(render()).toMatch(/class="site-container [^"]*dropPage/);
    state.storefront = undefined;
    const other = render();
    expect(other).not.toContain('dropPage');
    expect(other).toContain('Your order');
  });
});
