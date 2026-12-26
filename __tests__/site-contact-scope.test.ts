import { describe, expect, it, vi } from 'vitest';
import { loginSiteBases, siteContactScope } from '@/lib/publish-login-sites';
import { reachability, setupProgress, visitTotals, type OwnerSiteRow } from '@/lib/publish-owner-sites';
import { readSignIns, signInLine } from '@/lib/sign-in-status';

describe('staging contact scope', () => {
  const live = 'https://live.example';
  it('preserves normal addresses when no scope is configured', () => {
    expect(siteContactScope({}).base('4u3d', live)).toBe(live);
  });
  it.each(['https://4u3d.lefthanddev.com', 'https://3d4u.your-account.workers.dev', 'https://4u3d-staging.your-account.workers.dev.', 'https://4u3d-staging.your-account.workers.dev/path', 'https://other-staging.your-account.workers.dev'])
    ('refuses an unapproved shop destination %s', (base) => {
      const env = { PUBLISH_LOGIN_SITES: JSON.stringify({ '4u3d': base }) };
      expect(siteContactScope(env).base('4u3d', live)).toBeNull();
      expect(loginSiteBases(env)).toEqual([]);
    });
  it('refuses other Workers even when their names end in staging', () => {
    const env = { PUBLISH_LOGIN_SITES: '{"othersite":"https://othersite-staging.your-account.workers.dev"}' };
    expect(siteContactScope(env).base('othersite', live)).toBeNull();
    expect(loginSiteBases(env, [{ key: 'othersite', name: 'Other' }])).toEqual([]);
  });
  it('uses the process fallback only when the Cloudflare binding is absent', () => {
    const fallback = { PUBLISH_LOGIN_SITES: '{"4u3d":"https://4u3d-staging.your-account.workers.dev"}' };
    expect(siteContactScope({}, fallback).base('4u3d', live)).toBe('https://4u3d-staging.your-account.workers.dev');
    expect(siteContactScope({ PUBLISH_LOGIN_SITES: '' }, fallback).base('4u3d', live)).toBeNull();
    expect(siteContactScope({ PUBLISH_LOGIN_SITES: null }, fallback).base('4u3d', live)).toBeNull();
  });
  it('only allows explicitly listed staging Workers, including the legacy key', () => {
    const env = { PUBLISH_LOGIN_SITES: JSON.stringify({ '3d4u': 'https://4u3d-staging.your-account.workers.dev/' }) };
    expect(siteContactScope(env).base('4u3d', live)).toBe('https://4u3d-staging.your-account.workers.dev');
    expect(siteContactScope(env).base('other', live)).toBeNull();
    expect(loginSiteBases(env).map((site) => [site.key, site.base, site.overridden])).toEqual([
      ['4u3d', 'https://4u3d-staging.your-account.workers.dev', true],
    ]);
  });
  it.each(['', '{', '{}', '{"4u3d":"http://test.example"}', '{"4u3d":"https://user:pass@test.example"}', '{"4u3d":false}', null, false, []])
    ('fails closed for %s', (raw) => {
      const env = { PUBLISH_LOGIN_SITES: raw };
      expect(siteContactScope(env).base('4u3d', live)).toBeNull();
      expect(loginSiteBases(env)).toEqual([]);
    });
  it('does not let an old alias override an invalid current key', () => {
    const scope = siteContactScope({ PUBLISH_LOGIN_SITES: JSON.stringify({ '3d4u': 'https://4u3d-staging.your-account.workers.dev', '4u3d': null }) });
    expect(scope.base('4u3d', live)).toBeNull();
  });
  it('accepts a JSON-valued binding without adding unlisted live sites', () => {
    const env = { PUBLISH_LOGIN_SITES: { '4u3d': 'https://4u3d-staging.your-account.workers.dev' } };
    expect(siteContactScope(env).active).toBe(true);
    expect(siteContactScope(env).base('other', live)).toBeNull();
    expect(loginSiteBases(env).map((s) => s.base)).toEqual(['https://4u3d-staging.your-account.workers.dev']);
  });
  it('probes only an allowed override and reports skipped rows honestly', async () => {
    const scope = siteContactScope({ PUBLISH_LOGIN_SITES: JSON.stringify({ '4u3d': 'https://4u3d-staging.your-account.workers.dev' }) });
    const rows: OwnerSiteRow[] = [
      { key: '4u3d', name: 'Test', url: 'https://live.example', open: 'handoff', staging: false },
      { key: 'other', name: 'Other', url: 'https://other.example', open: 'handoff', staging: false },
    ];
    const fetcher = vi.fn(async () => new Response(null, { status: 200 })) as unknown as typeof fetch;
    expect(await reachability(rows, fetcher, scope)).toEqual(['up', 'skipped']);
    expect(fetcher).toHaveBeenCalledExactlyOnceWith('https://4u3d-staging.your-account.workers.dev/', expect.objectContaining({ method: 'HEAD' }));
    const missing = [scope.base('other', 'https://other.example')];
    expect(await visitTotals(missing, fetcher)).toEqual([null]);
    expect(await setupProgress(missing, fetcher)).toEqual([null]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    const result = await readSignIns(rows.slice(1), [], 'x'.repeat(32), fetcher, true);
    expect(result).toEqual([{ kind: 'skipped' }]);
    expect(signInLine(rows[1], result[0])?.text).toContain('not checked');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
