// A site's own icons (lib/site-icons.ts, lib/sites.ts icons): only its own uploads, shown in the page's <head> and at
// /icon.svg and /favicon.ico, in place of the platform's (4U3D's) or publiSH's. Made-up sites only.
import { afterEach, describe, expect, it, vi } from 'vitest';
import stub from './helpers/open-next-worker-stub.js';
import { SITES, type SiteConfig } from '@/lib/sites';
import './helpers/test-sites';

vi.mock('../lib/shop-gate.ts', () => ({ gateResponse: async () => null }));
// The root layout's fonts come from next/font/google, which only works inside a Next.js build.
vi.mock('@/lib/font-loaders', () => ({ FONT_VARIABLE_CLASSES: '' }));

const ICONS = { svg: '/api/images/products/ti/favicon.svg', svgDark: '/api/images/products/ti/favicon-dark.svg', ico: '/api/images/products/ti/favicon.ico', apple: '/api/images/products/ti/apple-touch-icon.png' };
(SITES as Record<string, SiteConfig>).testicons = { ...(SITES as Record<string, SiteConfig>).testclub, key: 'testicons', name: 'Test Icons', icons: ICONS };

const { siteIcons, iconKeyFor, iconKeys, iconsMetadata, isOwnUpload, SVG_CSP } = await import('@/lib/site-icons');
const { setSiteKey } = await import('@/lib/site');
const { generateMetadata } = await import('@/app/layout');
const { default: worker } = await import('../custom-worker.js');
const app = vi.spyOn(stub, 'fetch');

afterEach(() => {
  setSiteKey(undefined);
  app.mockClear();
});

describe('which icons a site has', () => {
  it('only its own uploads, every one checked', () => {
    expect(siteIcons({ icons: ICONS })).toEqual(ICONS);
    expect(siteIcons({ icons: { svg: ICONS.svg } })).toEqual({ svg: ICONS.svg });
    for (const bad of ['/templates/x.svg', 'https://evil.example/x.svg', '//evil.example/x.svg', '/api/images/other/x.svg', '/api/images/products/../admin.svg', '/api/images/products/a/../../admin.svg', '/api/images/products/a//b.svg', 'api/images/products/x.svg', '/api/images/products/x.svg?y', '', 42]) {
      expect(isOwnUpload(bad), String(bad)).toBe(false);
      expect(siteIcons({ icons: { svg: bad } }), String(bad)).toBeNull();
      expect(siteIcons({ icons: { ...ICONS, apple: bad } }), `apple ${String(bad)}`).toBeNull();
    }
    expect(siteIcons({})).toBeNull();
    expect(siteIcons({ icons: 'x' })).toBeNull();
    // Each slot takes its own kind of file.
    expect(siteIcons({ icons: { svg: '/api/images/products/ti/page.html' } })).toBeNull();
    expect(siteIcons({ icons: { svg: '/api/images/products/ti/a.png' } })).toBeNull();
    expect(siteIcons({ icons: { ...ICONS, svgDark: '/api/images/products/ti/a.png' } })).toBeNull();
    expect(siteIcons({ icons: { ...ICONS, ico: '/api/images/products/ti/a.svg' } })).toBeNull();
    expect(siteIcons({ icons: { ...ICONS, apple: '/api/images/products/ti/a.svg' } })).toBeNull();
  });

  it('answer the site’s own icon addresses from its bucket, and nothing else', () => {
    expect(iconKeyFor({ icons: ICONS }, '/icon.svg')).toBe('products/ti/favicon.svg');
    expect(iconKeyFor({ icons: ICONS }, '/icon-dark.svg')).toBe('products/ti/favicon-dark.svg');
    expect(iconKeyFor({ icons: ICONS }, '/favicon.ico')).toBe('products/ti/favicon.ico');
    expect(iconKeyFor({ icons: ICONS }, '/apple-touch-icon.png')).toBe('products/ti/apple-touch-icon.png');
    expect(iconKeyFor({ icons: { svg: ICONS.svg } }, '/favicon.ico')).toBeNull();
    expect(iconKeyFor({ icons: { svg: ICONS.svg } }, '/icon-dark.svg')).toBeNull();
    expect(iconKeyFor({ icons: { svg: ICONS.svg } }, '/apple-touch-icon.png')).toBeNull();
    expect(iconKeys({ icons: ICONS })).toEqual(['products/ti/favicon.svg', 'products/ti/favicon-dark.svg', 'products/ti/favicon.ico', 'products/ti/apple-touch-icon.png']);
    expect(iconKeys({})).toEqual([]);
    expect(iconKeyFor({ icons: ICONS }, '/api/images/products/ti/favicon.ico')).toBeNull();
    expect(iconKeyFor({ icons: ICONS }, '/x/favicon.ico')).toBeNull();
    expect(iconKeyFor({ icons: ICONS }, '/x/icon.svg')).toBeNull();
    expect(iconKeyFor({ icons: ICONS }, '/icon.svg/')).toBeNull();
    expect(iconKeyFor({}, '/icon.svg')).toBeNull();
  });

  it('go in the page’s <head> at the site’s own addresses (sandboxed there), never the upload’s', () => {
    expect(iconsMetadata(ICONS)).toEqual({
      icon: [
        { url: '/favicon.ico', sizes: 'any' },
        { url: '/icon.svg', type: 'image/svg+xml', media: '(prefers-color-scheme: light)' },
        { url: '/icon-dark.svg', type: 'image/svg+xml', media: '(prefers-color-scheme: dark)' },
      ],
      apple: '/apple-touch-icon.png',
    });
    expect(iconsMetadata({ svg: ICONS.svg })).toEqual({ icon: [{ url: '/icon.svg', type: 'image/svg+xml' }] });
    expect(JSON.stringify(iconsMetadata(ICONS))).not.toContain('/api/images');
    setSiteKey('testicons');
    expect(generateMetadata().icons).toEqual(iconsMetadata(ICONS));
    setSiteKey('testclub');
    expect(generateMetadata().icons).toBeUndefined();
  });
});

describe('the Worker entry', () => {
  const bucket = { get: vi.fn(async (k: string) => (k.startsWith('products/ti/') ? { body: `bytes of ${k}`, httpMetadata: { contentType: 'text/html' } } : null)) };
  const go = (site: string, path: string, method = 'GET', images: unknown = bucket) =>
    worker.fetch(new Request(`https://${site}.lefthanddev.com${path}`, { method }), { SITE: site, DB: {}, IMAGES: images, ASSETS: { fetch: async () => new Response(null, { status: 404 }) } }, { waitUntil: () => {} });

  it('a site with icons answers /icon.svg and /favicon.ico from its uploads, before the app', async () => {
    const svg = await go('testicons', '/icon.svg?v=1');
    expect(svg.status).toBe(200);
    // The type comes from the name, never the stored one; no sniffing; an SVG opened on its own runs nothing.
    expect(svg.headers.get('content-type')).toBe('image/svg+xml');
    expect(svg.headers.get('x-content-type-options')).toBe('nosniff');
    expect(svg.headers.get('content-security-policy')).toMatch(/default-src 'none'.*sandbox/);
    expect(await svg.text()).toBe('bytes of products/ti/favicon.svg');
    const ico = await go('testicons', '/favicon.ico');
    expect(ico.headers.get('content-type')).toBe('image/x-icon');
    expect(await ico.text()).toBe('bytes of products/ti/favicon.ico');
    expect(await (await go('testicons', '/icon.svg', 'HEAD')).text()).toBe('');
    const dark = await go('testicons', '/icon-dark.svg');
    expect(dark.headers.get('content-type')).toBe('image/svg+xml');
    expect(dark.headers.get('content-security-policy')).toMatch(/sandbox/);
    expect(dark.headers.get('cache-control')).toBe('public, max-age=86400');
    expect(await dark.text()).toBe('bytes of products/ti/favicon-dark.svg');
    const apple = await go('testicons', '/apple-touch-icon.png');
    expect(apple.headers.get('content-type')).toBe('image/png');
    expect(await apple.text()).toBe('bytes of products/ti/apple-touch-icon.png');
    expect(app).not.toHaveBeenCalled();
  });

  it('its own come before publiSH’s, on an open preview too', async () => {
    const res = await worker.fetch(new Request('https://testicons.lefthanddev.com/icon.svg'), { SITE: 'testicons', PREVIEW: 'open', DB: {}, IMAGES: bucket, ASSETS: { fetch: async () => new Response('publish icon') } }, { waitUntil: () => {} });
    expect(await res.text()).toBe('bytes of products/ti/favicon.svg');
  });

  it('a missing file, another path, or a site without icons goes on as before', async () => {
    expect((await go('testicons', '/icon.svg', 'GET', { get: async () => null })).status).toBe(200);
    expect((await go('testicons', '/robots.txt')).status).toBe(200);
    expect((await go('testclub', '/icon.svg')).status).toBe(200);
    expect(app).toHaveBeenCalledTimes(3);
  });

  it('any upload answered as an SVG is sandboxed, whatever its name; other answers pass untouched', async () => {
    const answer = (type: string) => app.mockImplementationOnce(async () => new Response('<svg/>', { status: 200, headers: { 'content-type': type, 'content-security-policy': "default-src 'self'", 'cache-control': 'public, max-age=31536000, immutable' } }));
    for (const p of ['/api/images/products/ti/logo.svg', '/api/images/products/ti/logo%2Esvg', '/api/images/products/ti/LOGO.SVG']) {
      answer('image/svg+xml');
      const res = await go('testclub', p);
      expect(res.headers.get('content-security-policy'), p).toBe(SVG_CSP);
      expect(res.headers.get('x-content-type-options'), p).toBe('nosniff');
      expect(res.headers.get('cache-control'), p).toContain('immutable');
      expect(await res.text(), p).toBe('<svg/>');
    }
    answer('image/png');
    expect((await go('testclub', '/api/images/products/ti/a.png')).headers.get('content-security-policy')).toBe("default-src 'self'");
    answer('image/svg+xml');
    expect((await go('testclub', '/templates/x.svg')).headers.get('content-security-policy')).toBe("default-src 'self'");
  });
});
