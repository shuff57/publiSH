// jsdom cannot start in this repo (missing canvas binding), so this renders to static markup.
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }), usePathname: () => '/checkout', useSearchParams: () => new URLSearchParams() }));
vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));

const { default: CheckoutClient } = await import('@/app/checkout/CheckoutClient');
const { CartProvider } = await import('@/lib/cart');

const settings = { freeShippingOver: null, shippingFlat: 8, pickupEnabled: true } as never;
const artist = { menuId: 3, baseCents: 5800, title: 'After the Rain', slug: 'after-the-rain', email: 'buyer@example.com' };

describe('checkout while card payments are not open', () => {
  const html = renderToStaticMarkup(
    <CartProvider><CheckoutClient artist={artist} settings={settings} initialFulfillment="pickup" publishableKey={null} /></CartProvider>,
  );

  it('says so in plain words, with no developer language and no alert', () => {
    expect(html).toContain('Card payment isn’t open yet');
    expect(html).toContain('Nothing has been charged');
    expect(html).not.toContain('Stripe key');
    expect(html).not.toContain('role="alert"');
  });

  it('offers one way forward: an email that already says what is being ordered', () => {
    const mail = /href="(mailto:[^"]+)"/.exec(html)?.[1] ?? '';
    expect(mail).toContain('mailto:');
    const body = decodeURIComponent(mail.split('body=')[1] ?? '');
    expect(body).toContain('Artist’s Pick · After the Rain');
    expect(body).toContain('Total shown:');
    expect(html).toContain('Email us to order');
  });

  it('puts the notice ahead of the order summary on a phone, where the page is one column', () => {
    expect(html).toMatch(/formColFirst/);
    const css = readFileSync('app/checkout/checkout.module.css', 'utf8');
    expect(css).toMatch(/@media \(max-width: 960px\) \{[^}]*\.formColFirst \{ order: -2; \}/);
  });

  it('does not invite a discount code that cannot be used', () => {
    expect(html).not.toMatch(/discount code/i);
    expect(html).not.toContain('>Apply<');
  });
});

describe('checkout when card payments are open', () => {
  it('keeps the discount box for a shop that has a payment key (source check: the page is only switched off without one)', () => {
    // A cart checkout (not the artist page) lists the code box in the order summary; the page shell is the same.
    const src = readFileSync('app/checkout/CheckoutClient.tsx', 'utf8');
    expect(src).toContain(': paymentsOff ? null : (');
    expect(src).toContain('const paymentsOff = !stripePromise;');
  });
});
