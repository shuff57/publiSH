// A drop shop's 404 is the bare one its old site showed, until the owner publishes a page of their own. Made-up shops.
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

let shop: object = {};
let published: object | null = null;
vi.mock('next/server', () => ({ connection: async () => {} }));
vi.mock('@/lib/site', async (orig) => ({ ...(await orig<typeof import('@/lib/site')>()), site: () => shop }));
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => ({}) }));
vi.mock('@/lib/builder/store', () => ({ getPublishedDoc: async () => published }));
vi.mock('@/lib/site-menus', () => ({ getSiteMenus: async () => null }));
vi.mock('@/lib/site-pages', () => ({ getPageDoc: async () => ({ sections: [] }) }));
vi.mock('@/lib/site-theme', async (orig) => ({ ...(await orig<typeof import('@/lib/site-theme')>()), getSiteCss: async () => '' }));
vi.mock('@/components/NearPage', () => ({ default: () => null }));
vi.mock('@/components/site-sections/BuiltPage', () => ({ default: () => <div>the built page</div> }));

const { default: NotFound } = await import('@/app/not-found');
const html = async () => renderToStaticMarkup(await NotFound());

beforeEach(() => {
  shop = { storefront: 'drop' };
  published = null;
});

describe('the 404 of a drop shop', () => {
  it('is the bare line while no Page not found is published', async () => {
    const out = await html();
    expect(out).toContain('This page could not be found.');
    expect(out).toMatch(/<h1 [^>]*>404<\/h1>/);
    expect(out).not.toContain('the built page');
  });

  it('is the owner’s page once one is published', async () => {
    published = {};
    expect(await html()).toContain('the built page');
  });

  it('leaves every other shop on its built page', async () => {
    shop = {};
    expect(await html()).toContain('the built page');
  });
});
