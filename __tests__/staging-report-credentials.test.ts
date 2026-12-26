import { describe, expect, it } from 'vitest';
import { reportMaster } from '@/lib/report-client';
import { ownReportKey } from '@/lib/signed-report';
import { publishLhdConfig } from '@/lib/publish-lhd';
import { siteReportConnection } from '@/lib/site-report-connection';
import { STAGING_BOARD_ORIGIN } from '@/lib/staging-isolation';

const liveMaster = 'live-master-'.repeat(4);
const testMaster = 'test-master-'.repeat(4);
const liveKey = 'live-key-'.repeat(8);
const testKey = 'test-key-'.repeat(8);

describe('isolated staging bindings', () => {
  it('uses only the staging report master in scope and keeps the live master otherwise', () => {
    const live = { PUBLISH_REPORT_SECRET: liveMaster };
    expect(reportMaster(live)).toBe(liveMaster);
    expect(reportMaster({ ...live, PUBLISH_LOGIN_SITES: {} })).toBeNull();
    expect(reportMaster({ ...live, PUBLISH_LOGIN_SITES: '', PUBLISH_STAGING_REPORT_SECRET: testMaster })).toBe(testMaster);
  });

  it('never falls back to the existing shop key in scope, even across environments', () => {
    const live = { REPORT_KEY: liveKey };
    expect(ownReportKey(live)).toBe(liveKey);
    expect(ownReportKey({ PUBLISH_LOGIN_SITES: {} }, live)).toBeNull();
    expect(ownReportKey({}, { ...live, PUBLISH_LOGIN_SITES: '{}' })).toBeNull();
    expect(ownReportKey({ PUBLISH_LOGIN_SITES: {}, PUBLISH_STAGING_REPORT_KEY: '' }, { PUBLISH_STAGING_REPORT_KEY: testKey })).toBeNull();
    expect(ownReportKey({ PUBLISH_LOGIN_SITES: {}, PUBLISH_STAGING_REPORT_KEY: testKey }, live)).toBe(testKey);
  });

  it('refuses scoped outbound reports without an explicit non-live HTTPS board', () => {
    const scope = { PUBLISH_LOGIN_SITES: '{}', PUBLISH_STAGING_REPORT_KEY: testKey };
    expect(siteReportConnection(scope, {})).toMatchObject({ key: null });
    for (const base of ['https://publish.lefthanddev.com', 'https://publish.lefthanddev.com.', 'https://publish-demo.your-account.workers.dev', 'http://stage.example', 'https://stage.example/path']) {
      expect(siteReportConnection({ ...scope, TRIAL_STATUS_URL: base }, {}).key).toBeNull();
    }
    expect(siteReportConnection({ ...scope, TRIAL_STATUS_URL: STAGING_BOARD_ORIGIN }, {})).toEqual({ key: testKey, base: STAGING_BOARD_ORIGIN });
    expect(siteReportConnection({ REPORT_KEY: liveKey }, {}).key).toBe(liveKey);
  });

  it('requires an explicit, matching non-production HTTPS login origin while scoped', () => {
    const auth = { PUBLISH_LHD_ID: 'fixture', PUBLISH_LHD_SECRET: 'fixture', PUBLISH_LOGIN_SITES: {}, PUBLISH_LOGIN_ORIGIN: 'https://publish.lefthanddev.com' };
    expect(publishLhdConfig(auth)).toBeNull();
    for (const url of ['http://stage.example', 'https://publish.lefthanddev.com', 'https://publish.lefthanddev.com.', 'https://publish-demo.your-account.workers.dev', `${STAGING_BOARD_ORIGIN}/path`, 'https://other.example']) {
      expect(publishLhdConfig({ ...auth, NEXT_PUBLIC_SITE_URL: url, PUBLISH_STAGING_LOGIN_ORIGIN: url })).toBeNull();
    }
    expect(publishLhdConfig({ ...auth, NEXT_PUBLIC_SITE_URL: STAGING_BOARD_ORIGIN, PUBLISH_STAGING_LOGIN_ORIGIN: `${STAGING_BOARD_ORIGIN}/` })?.origin).toBe(STAGING_BOARD_ORIGIN);
    expect(publishLhdConfig({ ...auth, NEXT_PUBLIC_SITE_URL: 'https://other.example', PUBLISH_STAGING_LOGIN_ORIGIN: STAGING_BOARD_ORIGIN })).toBeNull();
  });
});
