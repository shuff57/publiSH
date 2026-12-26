// publiSH asks a client site for a month's report (lib/signed-report.ts): signed with that site's own key,
// derived from PUBLISH_REPORT_SECRET; the answer is accepted only if the site signed it for this request.
// Runs on publiSH's Worker (the Marketing tab and the cron on the 1st): relative imports only.
import { readReport, type MonthlyReport } from './monthly-report';
import { forClient } from './marketing-todo-items';
import { checkReportResponse, H, REPORT_PATH, signReportRequest, siteReportKey } from './signed-report';
import { siteContactScope } from './publish-login-sites';

export type Fetched = { ok: true; report: MonthlyReport } | { ok: false; why: 'no_secret' | 'refused' | 'busy' | 'unsigned' | 'unreadable' | 'unreachable' };

/** The master secret on publiSH's Worker, or null (then no report is asked for). */
export function reportMaster(env: Record<string, unknown>): string | null {
  const v = siteContactScope(env).active ? env.PUBLISH_STAGING_REPORT_SECRET : env.PUBLISH_REPORT_SECRET;
  return typeof v === 'string' && v.length >= 32 ? v : null;
}

export async function fetchSiteReport(baseUrl: string, siteKey: string, month: string, master: string | null, fetcher: typeof fetch = fetch): Promise<Fetched> {
  if (!master) return { ok: false, why: 'no_secret' };
  try {
    const key = await siteReportKey(master, siteKey);
    const headers = await signReportRequest(key, siteKey, month);
    const res = await fetcher(`${baseUrl.replace(/\/$/, '')}${REPORT_PATH}?month=${encodeURIComponent(month)}`, { headers, redirect: 'manual', signal: AbortSignal.timeout(8000) });
    const body = await res.text();
    if (res.status === 429) return { ok: false, why: 'busy' };
    if (!res.ok) return { ok: false, why: 'refused' };
    if (!(await checkReportResponse(key, headers[H.nonce], body, res.headers.get(H.sig) ?? ''))) return { ok: false, why: 'unsigned' };
    const report = readReport(JSON.parse(body), month);
    return report ? { ok: true, report } : { ok: false, why: 'unreadable' };
  } catch {
    return { ok: false, why: 'unreachable' };
  }
}

/**
 * A fetched report as publiSH shows and emails it: the site lists every add-on's item (it answers without its private
 * flags), so only the add-ons the board has on for this client are kept.
 */
export function asClientSees(got: Fetched, has: { hashtag: boolean; newsletters: boolean; ownMail: boolean; seo?: boolean }): Fetched {
  if (!got.ok || !got.report.todo) return got;
  return { ok: true, report: { ...got.report, todo: forClient(got.report.todo, has) } };
}

export const FETCH_WHY: Record<Exclude<Fetched, { ok: true }>['why'], string> = {
  no_secret: 'Reports are off: PUBLISH_REPORT_SECRET is not set on publiSH yet.',
  refused: 'The site refused (its REPORT_KEY may not be set yet).',
  busy: 'The site has answered its hourly number of report requests. Try again in an hour.',
  unsigned: 'The site’s answer was not signed with its key.',
  unreadable: 'The site’s answer could not be read.',
  unreachable: 'The site did not answer.',
};
