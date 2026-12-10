import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { rateLimitedMessage } from '@/lib/rate-limit-message';
import { rateLimitStoreHealthy } from '@/lib/rate-limit';

vi.mock('@/lib/db', () => ({ getD1: () => ({}) }));

describe('rateLimitedMessage', () => {
  it('mentions shared networks and a wait derived from Retry-After', () => {
    expect(rateLimitedMessage('120')).toMatch(/shared school or office/);
    expect(rateLimitedMessage('120')).toMatch(/2 minute/);
    expect(rateLimitedMessage('3500')).toMatch(/59 minute/);
    expect(rateLimitedMessage('7200')).toMatch(/2 hour/);
  });
  it('falls back when the header is missing or junk', () => {
    expect(rateLimitedMessage(null)).toMatch(/wait a while/);
    expect(rateLimitedMessage('abc')).toMatch(/wait a while/);
  });
});

describe('rateLimitStoreHealthy', () => {
  it('is false when the counter table is missing', async () => {
    const db = { prepare: () => ({ first: async () => { throw new Error('no such table: rate_limits'); } }) };
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await rateLimitStoreHealthy(db as unknown as D1Database)).toBe(false);
  });
  it('is true when readable', async () => {
    const db = { prepare: () => ({ first: async () => null }) };
    expect(await rateLimitStoreHealthy(db as unknown as D1Database)).toBe(true);
  });
});

describe('client wiring', () => {
  const read = (p: string) => readFileSync(p, 'utf8');
  it('checkout page handles a 429 before parsing JSON', () => {
    const src = read('app/checkout/CheckoutClient.tsx');
    expect(src).toMatch(/res\.status === 429[\s\S]*rateLimitedMessage\(res\.headers\.get\('Retry-After'\)\)/);
    expect(src.indexOf('res.status === 429')).toBeLessThan(src.indexOf('await res.json()'));
  });
  it('login password input is capped at 128 like reset', () => {
    expect(read('app/login/LoginClient.tsx')).toMatch(/maxLength=\{128\}/);
  });
  it('privacy page tells users about shared-network blocking', () => {
    expect(read('components/policies/PrivacyBody.tsx')).toMatch(/share one network/);
  });
});

describe('forgot-password page', () => {
  it('shows the shared wait message on a 429', () => {
    const src = readFileSync('app/forgot-password/ForgotPasswordClient.tsx', 'utf8');
    expect(src).toMatch(/res\.status === 429/);
    expect(src).toMatch(/rateLimitedMessage\(res\.headers\.get\('Retry-After'\)\)/);
  });
});
