import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({
  env: {} as Record<string, unknown>,
  send: vi.fn(async () => ({ messageId: 'fixture' })),
  write: vi.fn(async () => ({})),
}));
vi.mock('@opennextjs/cloudflare', () => ({ getCloudflareContext: () => ({ env: fake.env }), initOpenNextCloudflareForDev: () => {} }));
vi.mock('@/lib/db', () => ({ getD1: () => ({ prepare: () => ({ bind: () => ({ run: fake.write }) }) }) }));

import { setSiteKey } from '@/lib/site';
import { loginSites, publishLoginEnv } from '@/lib/publish-login';
import { canSendEmail, sendEmail } from '@/lib/email/transport';
import { GET as flags } from '@/app/api/publish/marketing-flags/route';
import { reportMaster } from '@/lib/report-client';
import { reportRuntimeEnv } from '@/lib/report-runtime';

const mail = { to: 'fixture@example.test', subject: 'Fixture', text: 'Fixture', html: '<p>Fixture</p>', kind: 'quote' as const };

beforeEach(() => {
  fake.env = { PUBLISH_HANDOFF_SECRET: 'fixture', EMAIL: { send: fake.send } };
  fake.send.mockClear();
  fake.write.mockClear();
  setSiteKey('showcase');
});
afterEach(() => { vi.unstubAllEnvs(); setSiteKey(undefined); });

describe('scoped board isolation', () => {
  it('keeps the process-only report master in an unscoped mixed environment', () => {
    const master = 'live-report-master-'.repeat(3);
    vi.stubEnv('PUBLISH_REPORT_SECRET', master);
    expect(reportMaster(publishLoginEnv())).toBe(master);
    fake.env.PUBLISH_REPORT_SECRET = 'different-cloudflare-master-'.repeat(3);
    expect(reportMaster(reportRuntimeEnv(process.env))).toBe(master);
  });
  it('does not use a process-only live report master when Cloudflare supplies the scope', async () => {
    fake.env.PUBLISH_LOGIN_SITES = {};
    vi.stubEnv('PUBLISH_REPORT_SECRET', 'live-report-master-'.repeat(3));
    const res = await flags(new Request('https://board-staging.example/api/publish/marketing-flags?site=4u3d'));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'not_set_up' });
  });
  it('retains a process scope when Cloudflare supplies the handoff secret', () => {
    vi.stubEnv('PUBLISH_LOGIN_SITES', '{"4u3d":"https://4u3d-staging.your-account.workers.dev"}');
    vi.stubEnv('PUBLISH_STAGING_LOGIN_ORIGIN', 'https://board-staging.example');
    vi.stubEnv('PUBLISH_STAGING_REPORT_SECRET', 'test-report-master');
    expect(loginSites(publishLoginEnv()).map((s) => s.base)).toEqual(['https://4u3d-staging.your-account.workers.dev']);
    expect(publishLoginEnv()).toMatchObject({ PUBLISH_STAGING_LOGIN_ORIGIN: 'https://board-staging.example', PUBLISH_STAGING_REPORT_SECRET: 'test-report-master' });
    fake.env.PUBLISH_LOGIN_SITES = '';
    expect(loginSites(publishLoginEnv())).toEqual([]);
    fake.env.PUBLISH_LOGIN_SITES = { '4u3d': 'https://other-staging.example' };
    expect(loginSites(publishLoginEnv())).toEqual([]);
  });

  it('never sends or logs mail on a scoped board, including with process-only scope', async () => {
    vi.stubEnv('PUBLISH_LOGIN_SITES', '{}');
    expect(canSendEmail()).toBe(false);
    expect(await sendEmail(mail)).toMatchObject({ success: false, attempted: false });
    expect(fake.send).not.toHaveBeenCalled();
    expect(fake.write).not.toHaveBeenCalled();
  });

  it('also suppresses mail on the isolated shop', async () => {
    setSiteKey('4u3d');
    fake.env.PUBLISH_LOGIN_SITES = '{}';
    expect(canSendEmail()).toBe(false);
    expect(await sendEmail(mail)).toMatchObject({ success: false, attempted: false });
    expect(fake.send).not.toHaveBeenCalled();
  });

  it('preserves the unscoped board mail path', async () => {
    expect(canSendEmail()).toBe(true);
    expect(await sendEmail(mail)).toMatchObject({ success: true, messageId: 'fixture' });
    expect(fake.send).toHaveBeenCalledOnce();
    expect(fake.write).toHaveBeenCalledOnce();
  });
});
