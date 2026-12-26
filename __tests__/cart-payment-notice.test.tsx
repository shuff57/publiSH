import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import CartClient from '@/app/cart/CartClient';

const cart = vi.hoisted(() => ({
  hydrated: true, subtotal: 20, items: [{ productId: 1, name: 'River Stone', slug: 'river', qty: 1, price: 20 }],
}));
vi.mock('@/lib/cart', () => ({ useCart: () => cart, lineKey: () => 'line' }));

const render = (open: boolean | null) => renderToStaticMarkup(
  <CartClient settings={{ shippingFlat: 8, freeShippingOver: null, pickupEnabled: true } as never} paymentsOpen={open} />,
);

describe('card availability in the cart', () => {
  it('puts the email alternative before Checkout and associates it with the link', () => {
    const html = render(false);
    expect(html).toMatch(/id="cart-payment-note"[^>]*>Card payment isn’t open yet.*email us.*href="\/checkout\?f=ship"/i);
    expect(html).toContain('aria-describedby="cart-payment-note"');
    expect(html).not.toMatch(/Stripe|codes and gift cards|role="alert"/);
    expect(html).toContain('River Stone');
    expect(html).toContain('Local pickup');
  });

  it('retains the normal payment and discount information when open', () => {
    const html = render(true);
    expect(html).toContain('Secure payment by Stripe.');
    expect(html).toContain('codes and gift cards');
    expect(html).not.toMatch(/cart-payment-note|email us/);
  });

  it('does not promise either way to pay if the check fails', () => {
    const html = render(null);
    expect(html).toMatch(/couldn’t confirm.*href="\/checkout\?f=ship"/);
    expect(html).not.toMatch(/Stripe|email us|codes and gift cards/);
  });

  it('does not show a warning with no items', () => {
    const items = cart.items;
    try {
      cart.items = [];
      expect(render(false)).not.toContain('cart-payment-note');
    } finally { cart.items = items; }
  });
});
