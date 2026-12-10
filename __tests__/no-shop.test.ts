// A site with nothing for sale (SiteConfig.noShop: a booster club, a school group, a nonprofit) shows no cart,
// no Shop column, no Shipping or Returns, and no "Cart and checkout" note on its preview. Every other site keeps
// its shop exactly as before.
import { afterEach, describe, expect, it } from 'vitest';
import { SITES, type SiteConfig } from '@/lib/sites';
import { publicSite, setSiteKey } from '@/lib/site';
import { hasOrderPolicies, hasShop } from '@/lib/legal';
import { previewOff } from '@/lib/preview';
import { siteLinks } from '@/components/site-sections/links';
import { parseRuntimeSiteConfig } from '@/lib/site-config';
import { TEST_SITES } from './helpers/test-sites';

afterEach(() => {
  globalThis.__SITE_KEY__ = undefined;
});

const open = { PREVIEW: 'open' } as unknown as Parameters<typeof previewOff>[1];
const cfg = (k: keyof typeof SITES | keyof typeof TEST_SITES) => (SITES as Record<string, SiteConfig>)[k];

describe('noShop', () => {
  it('drops the shop and its order policies', () => {
    expect(hasShop(cfg('testclub'))).toBe(false);
    expect(hasOrderPolicies(cfg('testclub'))).toBe(false);
    expect(hasShop(cfg('testdiner'))).toBe(true);
    expect(hasOrderPolicies(cfg('testdiner'))).toBe(false); // orders by phone: a shop, but no checkout policies
    expect(hasOrderPolicies(cfg('testcandles'))).toBe(false);
    expect(hasOrderPolicies(cfg('3d4u'))).toBe(true);
  });

  it('reaches client components, so the header can drop the cart', () => {
    setSiteKey('testclub');
    expect(publicSite().noShop).toBe(true);
    setSiteKey('testdiner');
    expect(publicSite().noShop).toBeUndefined();
  });

  it('leaves the shop pages out of link pickers', () => {
    const hrefs = siteLinks(cfg('testclub')).map((l) => l.href);
    expect(hrefs).not.toContain('/menus');
    expect(hrefs).not.toContain('/shipping');
    expect(hrefs).not.toContain('/returns');
    expect(hrefs).toEqual(expect.arrayContaining(['/', '/maker', '/custom']));
  });

  it('has no cart or checkout note on its preview, and no Shipping or Returns in the policy note', () => {
    const off = previewOff(TEST_SITES.testclub, open) ?? [];
    expect(off.some((o) => o.title === 'Cart and checkout')).toBe(false);
    expect(off.find((o) => o.title === 'Policies')?.text).not.toMatch(/shipping|returns/i);
    const shop = previewOff({ contactForm: null, classes: false }, open) ?? [];
    expect(shop.find((o) => o.title === 'Policies')?.text).toMatch(/^Shipping, returns/);
  });

  it('is only ever true in a runtime config', () => {
    const base = JSON.parse(JSON.stringify({ ...TEST_SITES.testclub, key: 'tryout-b2', legal: { ...TEST_SITES.testclub.legal, siteUrl: 'https://tryout-b2.your-account.workers.dev' } }));
    delete base.previousHosts;
    expect(parseRuntimeSiteConfig(JSON.stringify(base)).noShop).toBe(true);
    expect(() => parseRuntimeSiteConfig(JSON.stringify({ ...base, noShop: false }))).toThrow(/noShop must be true/);
  });
});
