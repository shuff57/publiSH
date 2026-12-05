import { describe, it, expect } from 'vitest';
import { buildCsp, securityHeaders } from '@/lib/security-headers';

describe('security headers', () => {
  const csp = buildCsp(false);
  const dir = (name: string) => csp.split('; ').find((d) => d.startsWith(`${name} `)) ?? '';

  it('keeps Stripe Elements working', () => {
    expect(dir('script-src')).toContain('https://js.stripe.com');
    expect(dir('frame-src')).toContain('https://js.stripe.com');
    expect(dir('frame-src')).toContain('https://hooks.stripe.com');
    expect(dir('connect-src')).toContain('https://api.stripe.com');
  });

  it('keeps Google sign-in redirect working and blocks framing', () => {
    expect(dir('form-action')).toContain('https://accounts.google.com');
    expect(dir('frame-ancestors')).toBe("frame-ancestors 'none'");
    expect(dir('object-src')).toBe("object-src 'none'");
  });

  it('allows own images, R2 and fonts; unsafe-eval only in dev', () => {
    expect(dir('img-src')).toContain("'self'");
    expect(dir('img-src')).toContain('https://*.r2.cloudflarestorage.com');
    expect(dir('font-src')).toBe("font-src 'self' data:");
    expect(csp).not.toContain('unsafe-eval');
    expect(buildCsp(true)).toContain("'unsafe-eval'");
    expect(buildCsp(true)).not.toContain('upgrade-insecure-requests');
  });

  it('sends the other headers', () => {
    const h = Object.fromEntries(securityHeaders(false).map((x) => [x.key, x.value]));
    expect(h['X-Frame-Options']).toBe('DENY');
    expect(h['X-Content-Type-Options']).toBe('nosniff');
    expect(h['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
    expect(h['Strict-Transport-Security']).toContain('max-age=');
  });
});
