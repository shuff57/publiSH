// How to order a thing from a shop that takes orders by message (app/piece/[slug]/PieceBuy.tsx): the site's own form
// first, because everyone can use it; the other way (Instagram, email) second. A shop with a cart is unchanged.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Piece } from '@/lib/catalog-types';

let site: Record<string, unknown> = {};
vi.mock('@/components/SiteProvider', () => ({ useSite: () => site }));
vi.mock('@/lib/cart', () => ({ useCart: () => ({ addItem: () => {} }) }));
vi.mock('next/link', () => ({ default: ({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) => <a href={href} className={className}>{children}</a> }));
const { default: PieceBuy } = await import('@/app/piece/[slug]/PieceBuy');

const piece = { slug: 'amber-candle', name: 'Amber candle', price: 18, finishes: [], sizes: [], images: [], stock: { kind: 'made-to-order', leadDays: 7 } } as unknown as Piece;
const links = (over: Record<string, unknown>, available = true) => {
  site = over;
  const html = renderToStaticMarkup(<PieceBuy piece={piece} available={available} stock="Ready to ship" />);
  return [...html.matchAll(/<a[^>]*href="([^"]*)"[^>]*>([^<]*)</g)].map((m) => [m[2], m[1]]);
};
const insta = { label: 'Order on Instagram', href: 'https://instagram.example/shop' };

describe('ordering by message', () => {
  it('puts the site’s form first and Instagram second', () => {
    expect(links({ orderBy: insta, contactForm: 'https://forms.example/x' })).toEqual([
      ['Ask to buy this', '/custom?piece=amber-candle#form'],
      ['Order on Instagram', insta.href],
    ]);
  });
  it('keeps to the one way there is: no form on the site, a number to call, or a page of its own', () => {
    expect(links({ orderBy: insta })).toEqual([['Order on Instagram', insta.href]]);
    expect(links({ orderBy: { label: 'Call to order', href: 'tel:+15305550100' }, contactForm: 'x' })).toEqual([['Call to order', 'tel:+15305550100']]);
    expect(links({ orderBy: { label: 'Ask us', href: '/custom' }, contactForm: 'x' })).toEqual([['Ask us', '/custom']]);
  });
  it('asks about a thing that is not for sale through the same form', () => {
    expect(links({ orderBy: insta, contactForm: 'x' }, false)).toEqual([['Ask about this one', '/custom?piece=amber-candle#form']]);
    expect(links({ orderBy: insta }, false)).toEqual([['Ask about this one', insta.href]]);
  });
  it('says what happens next before the button', () => {
    site = { orderBy: { ...insta, note: 'We write back with how to pay.' }, contactForm: 'x' };
    const html = renderToStaticMarkup(<PieceBuy piece={piece} available stock="" />);
    expect(html.indexOf('We write back with how to pay.')).toBeGreaterThan(-1);
    expect(html.indexOf('We write back with how to pay.')).toBeLessThan(html.indexOf('Ask to buy this'));
  });
  it('takes what was chosen along', () => {
    site = { orderBy: insta, contactForm: 'x' };
    const p = { ...piece, finishes: [{ name: 'Cedar & smoke', hex: '' }], sizes: [{ label: 'Small', priceDelta: 0 }] } as unknown as Piece;
    const html = renderToStaticMarkup(<PieceBuy piece={p} available stock="" />);
    expect(html).toContain('href="/custom?piece=amber-candle&amp;first=Cedar+%26+smoke&amp;second=Small#form"');
  });
  it('leaves a shop with a cart alone', () => {
    expect(links({ contactForm: 'x' })).toEqual([]);
  });
});
