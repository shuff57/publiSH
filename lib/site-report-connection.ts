import { siteContactScope } from './publish-login-sites';
import { ownReportKey } from './signed-report';
import { STAGING_BOARD_ORIGIN } from './staging-isolation';

/** A scoped shop must have an explicit non-live board origin before it can send a report request. */
export function siteReportConnection(cf: Record<string, unknown>, fallback: Record<string, unknown>) {
  const base = typeof cf.TRIAL_STATUS_URL === 'string' ? cf.TRIAL_STATUS_URL : typeof fallback.TRIAL_STATUS_URL === 'string' ? fallback.TRIAL_STATUS_URL : undefined;
  if (siteContactScope(cf, fallback).active) {
    try {
      const u = new URL(base ?? '');
      if (u.protocol !== 'https:' || u.username || u.password || u.pathname !== '/' || u.search || u.hash || u.origin !== STAGING_BOARD_ORIGIN) return { key: null, base: undefined };
      return { key: ownReportKey(cf, fallback), base: u.origin };
    } catch { return { key: null, base: undefined }; }
  }
  return { key: ownReportKey(cf, fallback), base };
}
