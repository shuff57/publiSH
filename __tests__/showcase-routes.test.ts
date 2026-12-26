// The publiSH pages live in the same routes as every site's own pages (app/page.tsx and
// app/[slug]/page.tsx). On a real site those routes must behave exactly as before.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isValidElement } from 'react';

const { published, homeDoc } = vi.hoisted(() => ({
  published: vi.fn(async () => null as unknown),
  homeDoc: vi.fn(async () => ({ version: 1, sections: [] })),
}));
vi.mock('@/lib/db', () => ({ getD1: () => ({ prepare: () => ({ first: async () => null }) }) }));
vi.mock('@/lib/builder/store', () => ({ getPublishedBySlug: published }));
vi.mock('@/lib/site-pages', async (orig) => ({
  ...(await orig<typeof import('@/lib/site-pages')>()),
  getPageDoc: homeDoc,
  loadShopData: vi.fn(async () => ({ view: null, ratings: {}, shop: { average: 0, count: 0 }, quotes: [], orders: 0, soldMin: 0, past: [] })),
}));

import { setSiteKey } from '@/lib/site';
import HomePage from '@/app/page';
import CustomPage from '@/app/[slug]/page';
import PublishPage from '@/components/showcase/PublishPage';
import HostedSites from '@/components/showcase/HostedSites';

afterEach(() => {
  globalThis.__SITE_KEY__ = undefined;
  published.mockClear();
  homeDoc.mockClear();
});

const is404 = (e: unknown) => String((e as { digest?: string })?.digest ?? '').includes('404');
const slug = (s: string, template?: string) => CustomPage({ params: Promise.resolve({ slug: s }), searchParams: Promise.resolve(template ? { template } : {}) });

describe('on a real site', () => {
  it('/ is the site’s own home page', async () => {
    setSiteKey('4u3d');
    const el = await HomePage();
    expect(homeDoc).toHaveBeenCalledTimes(1);
    expect(isValidElement(el) && el.type === PublishPage).toBe(false);
  });

  it('publiSH marketing addresses can be the owner’s own pages, or not found', async () => {
    setSiteKey('4u3d');
    for (const s of ['pricing', 'start', 'templates', 'hosted-sites']) {
      const err = await slug(s).then(() => null, (e) => e);
      expect(is404(err), s).toBe(true);
      expect(published).toHaveBeenCalledWith(expect.anything(), s);
    }
  });
});

describe('on the showcase Worker', () => {
  it('/ and the publiSH pages are publiSH’s, without touching a database', async () => {
    setSiteKey('showcase');
    const home = await HomePage();
    expect(isValidElement(home) && home.type === PublishPage).toBe(true);
    for (const s of ['templates', 'pricing', 'start']) {
      const el = await slug(s);
      expect(isValidElement(el) && el.type === PublishPage, s).toBe(true);
    }
    const hosted = await slug('hosted-sites');
    expect(isValidElement(hosted) && hosted.type === HostedSites).toBe(true);
    expect(homeDoc).not.toHaveBeenCalled();
    expect(published).not.toHaveBeenCalled();
  });

  it('anything else is not found, and ?template only reaches the contact page', async () => {
    setSiteKey('showcase');
    expect(is404(await slug('faq').then(() => null, (e) => e))).toBe(true);
    expect(is404(await slug('home').then(() => null, (e) => e))).toBe(true);
    const contact = (await slug('start', 'kiln')) as { props: { template?: string } };
    expect(contact.props.template).toBe('kiln');
    const pricing = (await slug('pricing', 'kiln')) as { props: { template?: string } };
    expect(pricing.props.template).toBeUndefined();
  });
});
