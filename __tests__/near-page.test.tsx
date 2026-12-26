// "Page not found" offers the page a mistyped address most likely meant (lib/near-page.ts, components/NearPage.tsx).
import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { lettersApart, nearPage } from '@/lib/near-page';

let path = '/';
vi.mock('next/navigation', () => ({ usePathname: () => path }));
const { default: NearPage } = await import('@/components/NearPage');

const LINKS = [
  { href: '/', label: 'Home' }, { href: '/#menu', label: 'Shop' }, { href: '/classes', label: 'Classes' },
  { href: '/maker', label: 'Our story' }, { href: '/custom', label: 'Contact' }, { href: 'https://example.test/classe', label: 'Elsewhere' },
];

describe('the page a mistyped address meant', () => {
  it('finds a page one or two slips away, by its address or its name in the menu', () => {
    expect(nearPage('/clases', LINKS)?.href).toBe('/classes');
    expect(nearPage('/Class', LINKS)?.href).toBeUndefined();
    expect(nearPage('/calsses/', LINKS)?.href).toBe('/classes');
    expect(nearPage('/contact', LINKS)?.href).toBe('/custom');
    expect(nearPage('/contcat', LINKS)?.href).toBe('/custom');
    expect(nearPage('/our-story', LINKS)?.href).toBe('/maker');
  });
  it('never guesses: far words, short words, broken addresses and other sites give nothing', () => {
    for (const p of ['/pricing', '/xy', '/', '/%E0%A4%A', '/wp-login.php']) expect(nearPage(p, LINKS)).toBeNull();
    expect(nearPage('/elsewhere', LINKS)).toBeNull();
  });
  it('counts letters added, dropped, changed or swapped', () => {
    expect(lettersApart('classes', 'classes')).toBe(0);
    expect(lettersApart('clases', 'classes')).toBe(1);
    expect(lettersApart('calsses', 'classes')).toBe(1);
    expect(lettersApart('cat', 'dog')).toBe(3);
  });
  it('shows one button to it, or nothing at all', () => {
    path = '/clases';
    const html = renderToStaticMarkup(createElement(NearPage, { links: LINKS }));
    expect(html).toContain('Did you mean Classes?');
    expect(html).toMatch(/href="\/classes"[^>]*>Go to Classes</);
    path = '/nothing-like-it';
    expect(renderToStaticMarkup(createElement(NearPage, { links: LINKS }))).toBe('');
  });
  it('stands under the page’s own heading: what happened, then the page they meant, then the ways on', async () => {
    const { default: PageView } = await import('@/components/site-sections/render');
    const { defaultDoc } = await import('@/components/site-sections/defaults');
    path = '/clases';
    const html = renderToStaticMarkup(createElement(PageView, { doc: defaultDoc('notFound', {} as never), shop: {} as never, title: 'Page not found', ctx: { near: createElement(NearPage, { links: LINKS }) } }));
    const [heading, meant, others] = [html.indexOf('</h1>'), html.indexOf('Did you mean Classes?'), html.lastIndexOf('btn')];
    expect(heading).toBeGreaterThan(0);
    expect(meant).toBeGreaterThan(heading);
    // What happened is said first, right under the title.
    expect(html.indexOf('We can’t find that page')).toBeGreaterThan(heading);
    expect(html.indexOf('We can’t find that page')).toBeLessThan(meant);
    expect(others).toBeGreaterThan(meant);
  });
});
