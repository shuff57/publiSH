// publiSH's daily job (custom-worker.js scheduled(), publiSH's own Worker only): on the 1st, last month's
// report to every client switched on in the Marketing tab (lib/marketing.ts). For each: ask the site for its
// numbers (signed, lib/report-client.ts), add the operator's note for that month, email the client from
// publiSH, and record it. Each month is claimed before it is sent, so it goes once; a failure is recorded and
// tried again the next day, up to the 3rd. Days are the owner's (the site's time zone); visit counts are kept
// per UTC day. Relative imports only.
import { claimReport, finishReport, reportRecord } from './marketing';
import { localDay } from './monthly-report';
import { fetchSiteReport, reportMaster, FETCH_WHY } from './report-client';
import { monthlyReportEmail } from './email/templates/monthly-report';
import { SITES } from './sites';
import { site, siteTimeZone } from './site';

interface Binding {
  send(message: { from: { email: string; name?: string }; to: string; subject: string; text: string; html: string }): Promise<unknown>;
}
export interface MonthlySendEnv {
  EMAIL?: Binding;
  PUBLISH_REPORT_SECRET?: string;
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
  // The owner's calendar, not UTC: the cron runs at 04:41 UTC, which is still the last evening of the month
  // in California.
  const today = localDay(now, siteTimeZone());
  if (!SEND_DAYS.includes(today.day)) return { sent: 0, failed: 0, reason: 'not the start of a month' };
  if (!env.EMAIL) return { sent: 0, failed: 0, reason: 'EMAIL binding missing' };
  const master = reportMaster(env as Record<string, unknown>);
  if (!master) return { sent: 0, failed: 0, reason: 'PUBLISH_REPORT_SECRET not set' };
  const month = today.previous;
  const { results } = await db
    .prepare(
      `SELECT m.site_key, m.report_email, COALESCE(h.editor_email, '') AS editor_email, COALESCE(h.client, '') AS client
         FROM marketing_clients m LEFT JOIN hosted_sites h ON h.site_key = m.site_key WHERE m.enabled = 1`
    )
    .all<{ site_key: string; report_email: string; editor_email: string; client: string }>();
  let sent = 0;
  let failed = 0;
  for (const c of results ?? []) {
    const cfg = (SITES as Record<string, { name: string; showcase?: boolean; legal: { siteUrl: string } }>)[c.site_key];
    const to = (c.report_email || c.editor_email).trim();
    if (!cfg || cfg.showcase || !EMAIL_RE.test(to)) continue;
    if (!(await claimReport(db, c.site_key, month))) continue;
    const base = cfg.legal.siteUrl.replace(/\/$/, '');
    const got = await fetchSiteReport(base, c.site_key, month, master, fetcher);
    if (!got.ok) {
      failed++;
      await finishReport(db, c.site_key, month, FETCH_WHY[got.why]);
      continue;
    }
    const { note } = await reportRecord(db, c.site_key, month);
    const content = monthlyReportEmail({ siteName: c.client || cfg.name, report: got.report, note, adminUrl: `${base}/admin/report?month=${month}` });
    try {
      await env.EMAIL.send({ from: { ...site().emailFrom }, to, subject: content.subject, text: content.text, html: content.html });
      await finishReport(db, c.site_key, month, null);
      // The checklist's "Send the monthly report" is done for this month.
      await db.prepare('INSERT OR IGNORE INTO marketing_tasks (site_key, month, task) VALUES (?, ?, ?)').bind(c.site_key, today.month, 'report').run();
      sent++;
    } catch (err) {
      failed++;
      await finishReport(db, c.site_key, month, `Email failed: ${err instanceof Error ? err.name : 'error'}`);
    }
  }
  return { sent, failed };
}
