// The header's Shop link ("/#menu") always lands on something for sale, or isn't there (lib/shop-section.ts,
// lib/home-shop.ts); the footer's address and hours follow Home (lib/visit-site.ts).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import PageView from '@/components/site-sections/render';
import { TEMPLATES, templateDoc } from '@/components/site-sections/templates';
import { headerThatLeads } from '@/lib/home-shop';
import { shopSection } from '@/lib/shop-section';
import type { PageDoc } from '@/lib/builder/types';
import type { ShopData } from '@/lib/site-pages';

const { getPageDoc, profileFacts, getSiteCss } = vi.hoisted(() => ({ getPageDoc: vi.fn(), profileFacts: vi.fn(), getSiteCss: vi.fn(async () => '') }));
vi.mock('@/lib/site-pages', () => ({ getPageDoc }));
vi.mock('@/lib/structured-data-site', () => ({ profileFacts }));
vi.mock('@/lib/site-theme', async (orig) => ({ ...(await orig<object>()), getSiteCss }));

const piece = { id: 1, slug: 'tin', name: 'Tin', short: '', price: 12, images: ['/x.webp'], sizes: [], swatches: [], stock: 3, menuId: 1 };
const view = { menu: { slug: 'winter', title: 'Winter', served: '', accent: '' }, pieces: [piece], courses: [{ name: 'Tins', pieces: [piece] }] };
const shop = { view, ratings: {}, shop: { count: 0, average: 0 }, quotes: [], orders: 0, soldMin: 0, past: [] } as unknown as ShopData;
const doc = (...sections: { id: string; type: string; hidden?: boolean; content?: object }[]) =>
  ({ version: 1, sections: sections.map((s) => ({ content: {}, layout: {}, ...s })) }) as unknown as PageDoc;
const draw = (d: PageDoc) => renderToStaticMarkup(<PageView doc={d} shop={shop} title="Home" />);
const count = (html: string) => html.split('id="menu"').length - 1;

describe('where the Shop link lands', () => {
  it('a page with only products answers to #menu as well as #products', () => {
    const html = draw(doc({ id: 'p', type: 'products', content: { title: 'Shop' } }, { id: 'q', type: 'products' }));
    expect(html).toContain('id="products"');
    expect(count(html)).toBe(1);
  });
  it('the kinds above the products say that they lead down the page, and one kind needs none of them', () => {
    const two = { ...shop, view: { ...view, courses: [...view.courses, { name: 'Tapers', pieces: [piece] }] } } as unknown as ShopData;
    const html = renderToStaticMarkup(<PageView doc={doc({ id: 'p', type: 'products' })} shop={two} title="Home" />);
    expect(html).toMatch(/aria-label="Categories"[^>]*><span[^>]*>Jump to<\/span><a href="#p-c0"[^>]*>Tins</);
    expect(draw(doc({ id: 'p', type: 'products' }))).not.toContain('Jump to');
  });
  it('a menu card keeps the place, and a hidden one gives it up', () => {
    expect(shopSection(doc({ id: 'p', type: 'products' }, { id: 'm', type: 'menuCard' }))).toBe('m');
    expect(shopSection(doc({ id: 'm', type: 'menuCard', hidden: true }, { id: 'p', type: 'products' }))).toBe('p');
    expect(shopSection(doc({ id: 't', type: 'text' }))).toBeNull();
  });
  it('every template with something for sale has exactly one place for it', () => {
    for (const { key } of TEMPLATES) {
      const d = templateDoc(key, 'Juniper');
      expect(count(draw(d)), key).toBe(shopSection(d) ? 1 : 0);
    }
  });
});

describe('the built-in header', () => {
  const builtIn = [{ href: '/', label: 'Home' }, { href: '/#menu', label: 'Shop' }, { href: '/maker', label: 'Our story' }];
  it('leaves Shop out when Home has no shop; an owner’s own menu is never changed', () => {
    expect(headerThatLeads(builtIn, builtIn, true)).toEqual(builtIn);
    expect(headerThatLeads(builtIn, builtIn, false).map((l) => l.label)).toEqual(['Home', 'Our story']);
    const own = [{ href: '/#menu', label: 'Buy' }];
    expect(headerThatLeads(own, builtIn, false)).toBe(own);
  });
});

describe('the address and hours in the footer', () => {
  beforeEach(() => vi.resetModules());
  const saved = { tagline: '', phone: '(530) 555-0142', address: '1 Old Street', hours: [{ days: 'Every day', time: '10 am – 5 pm' }], logo: '', photos: [] };
  const read = async () => (await import('@/lib/visit-site')).visitInfo({} as D1Database);

  it('are the ones on Home when Home has them, else the saved answers', async () => {
    profileFacts.mockResolvedValue(saved);
    getPageDoc.mockResolvedValue(doc({ id: 'h', type: 'hours', content: { hours: [{ days: 'Tuesday – Saturday', time: '11 am – 4 pm' }], address: '214 Orchard Street', phone: '' } }));
    expect(await read()).toMatchObject({ address: '214 Orchard Street', phone: '(530) 555-0142', hours: [{ days: 'Tuesday – Saturday', time: '11 am – 4 pm' }] });
  });
  it('still show from Home when nothing was answered, and from the answers when Home can’t be read', async () => {
    profileFacts.mockResolvedValue(null);
    getPageDoc.mockResolvedValue(doc({ id: 'h', type: 'hours', content: { hours: [], address: '214 Orchard Street' } }));
    expect(await read()).toMatchObject({ address: '214 Orchard Street', hours: [] });
    vi.resetModules();
    profileFacts.mockResolvedValue(saved);
    getPageDoc.mockRejectedValue(new Error('no database'));
    expect(await read()).toMatchObject({ address: '1 Old Street' });
  });
});
