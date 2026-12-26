import { describe, it, expect, vi } from 'vitest';

vi.mock('@opennextjs/cloudflare', () => ({ initOpenNextCloudflareForDev: () => {} }));

import nextConfig from '../next.config';
import { buildCsp, securityHeaders } from '@/lib/security-headers';

const dev = process.env.NODE_ENV === 'development';

describe('next.config headers()', () => {
  it('applies securityHeaders to every path except the page editor preview and the template demos', async () => {
    const rules = await nextConfig.headers!();
    const all = rules.find((r) => r.source === '/:path((?!builder/|demo/).*)');
    expect(all).toBeDefined();
    expect(all!.headers).toEqual(securityHeaders(dev));
    expect(all!.headers.map((h) => h.key)).toContain('Content-Security-Policy');
    // The pattern really does exclude /builder/ and /demo/ and nothing else.
    const re = /^\/((?!builder\/|demo\/).*)$/;
    for (const p of ['/', '/admin/pages/home', '/builders', '/piece/x', '/demos']) expect(re.test(p), p).toBe(true);
    expect(re.test('/builder/home')).toBe(false);
    expect(re.test('/demo/kiln')).toBe(false);
  });

  it('lets only this site frame the page editor preview and the template demos', async () => {
    const rules = await nextConfig.headers!();
    for (const src of ['/builder/:path*', '/demo/:path*']) {
      const b = rules.find((r) => r.source === src);
      const h = Object.fromEntries(b!.headers.map((x) => [x.key, x.value]));
      expect(h['X-Frame-Options'], src).toBe('SAMEORIGIN');
      expect(h['Content-Security-Policy'], src).toContain("frame-ancestors 'self'");
    }
    const other = Object.fromEntries(securityHeaders(dev).map((x) => [x.key, x.value]));
    expect(other['X-Frame-Options']).toBe('DENY');
    expect(other['Content-Security-Policy']).toContain("frame-ancestors 'none'");
  });

  it('gives /maker no wider img-src at build time (its "Made together" photos come from publiSH, added at run time by lib/maker-csp.ts)', async () => {
    const rules = await nextConfig.headers!();
    expect(rules.find((r) => r.source === '/maker')).toBeUndefined();
    expect(buildCsp(dev)).not.toMatch(/img-src [^;]*https:(\s|;|$)/);
  });

  it('gives a review photo a policy that runs and loads nothing, after (so in place of) the site-wide one', async () => {
    const rules = await nextConfig.headers!();
    const at = rules.findIndex((r) => r.source === '/api/review-photos/:id');
    const all = rules.findIndex((r) => r.source === '/:path((?!builder/|demo/).*)');
    expect(at).toBeGreaterThan(all);
    expect(rules[at]!.headers).toEqual([{ key: 'Content-Security-Policy', value: "default-src 'none'; sandbox" }]);
  });
});
