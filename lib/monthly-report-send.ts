// publiSH's daily job (custom-worker.js scheduled(), publiSH's own Worker only): on the 1st, last month's
// report to every client whose site is Live (lib/marketing.ts marketingSites: live and not paused), unless the
// owner switched it off on the board or the client switched it off on their Admin → Report. A site with no
// Marketing row counts as on. Trials and previews don't get it.
// For each: ask the site for its numbers and its to-do list (signed, lib/report-client.ts), email the client from
// publiSH with a short "This month" list, and record it. Each month is claimed before it is sent, so it goes once;
// a failure is recorded and tried again the next day, up to the 3rd. Days are the owner's (the site's time zone);
// visit counts are kept per UTC day. Relative imports only.
import { claimReport, CLIENT_OFF, finishReport, marketingSites } from './marketing';
import { localDay } from './monthly-report';
import { asClientSees, fetchSiteReport, reportMaster, FETCH_WHY } from './report-client';
import { monthlyReportEmail } from './email/templates/monthly-report';
import { site, siteTimeZone } from './site';
import { ADD_ON_READY } from './hosting-plans';
import { seoMonthOf } from './seo-tracking';
import { searchMonthFor } from './search-numbers';
import { readSearch } from './search-console';
import { readDomains } from './custom-domains';
import { siteContactScope } from './publish-login-sites';

interface Binding {
  send(message: { from: { email: string; name?: string }; to: string; subject: string; text: string; html: string }): Promise<unknown>;
}
export interface MonthlySendEnv {
  EMAIL?: Binding;
  PUBLISH_REPORT_SECRET?: string;
  PUBLISH_LOGIN_SITES?: unknown;
}

/** The days of the month the job sends on (the 1st, and two more tries). */
export const SEND_DAYS = [1, 2, 3];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export async function sendMonthlyReports(
  db: D1Database,
  env: MonthlySendEnv,
  now: Date = new Date(),
  fetcher: typeof fetch = fetch
): Promise<{ sent: number; failed: number; reason?: string }> {
  if (!site().showcase) return { sent: 0, failed: 0, reason: 'not publiSH' };
  // A copied staging ledger may contain real client email addresses: a scoped test never sends reports.
  if (siteContactScope(env, process.env).active) return { sent: 0, failed: 0, reason: 'test scope' };
  // The owner's calendar, not UTC: the cron runs at 04:41 UTC, which is still the last evening of the month
  // in California.
  const today = localDay(now, siteTimeZone());
  if (!SEND_DAYS.includes(today.day)) return { sent: 0, failed: 0, reason: 'not the start of a month' };
  if (!env.EMAIL) return { sent: 0, failed: 0, reason: 'EMAIL binding missing' };
  const master = reportMaster(env as Record<string, unknown>);
  if (!master) return { sent: 0, failed: 0, reason: 'PUBLISH_REPORT_SECRET not set' };
  const month = today.previous;
  // Google Search Console's numbers (lib/search-numbers.ts), for every site in it: read once for all sites.
  const searchRead = { search: await readSearch(db), domains: await readDomains(db) };
  let sent = 0;
  let failed = 0;
  for (const s of await marketingSites(db, now)) {
    // Live clients only, and only with the board's switch on (no row: on).
    if (!s.live || !s.client.enabled) continue;
    const to = (s.client.reportEmail || s.editorEmail).trim();
    if (!EMAIL_RE.test(to)) continue;
    if (!(await claimReport(db, s.key, month))) continue;
    const got = asClientSees(await fetchSiteReport(s.url, s.key, month, master, fetcher), s.client);
    if (!got.ok) {
      failed++;
      await finishReport(db, s.key, month, FETCH_WHY[got.why]);
      continue;
    }
    // The client's own switch comes back with the numbers. Recorded (not sent), and looked at again tomorrow.
    if (got.report.todo?.reportOff) {
      await finishReport(db, s.key, month, CLIENT_OFF);
      continue;
    }
    // SEO tracking's month, for a client with the add-on (on the board; for sale): null until the job has sent it.
    const seo = ADD_ON_READY.seo && s.client.seo ? await seoMonthOf(db, s.key, month) : undefined;
    const found = await searchMonthFor(db, s, month, searchRead);
    const content = monthlyReportEmail({ siteName: s.name, report: got.report, todo: got.report.todo ?? null, todoUrl: `${s.url}/admin/report`, seo, search: found.listed ? found.search : undefined });
    try {
      await env.EMAIL.send({ from: { ...site().emailFrom }, to, subject: content.subject, text: content.text, html: content.html });
      await finishReport(db, s.key, month, null);
      sent++;
    } catch (err) {
      failed++;
      await finishReport(db, s.key, month, `Email failed: ${err instanceof Error ? err.name : 'error'}`);
    }
  }
  return { sent, failed };
}
