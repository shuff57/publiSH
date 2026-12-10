// The monthly report email publiSH sends each marketing client on the 1st (lib/monthly-report-send.ts):
// last month's numbers from their site, and the operator's note. Relative imports only: sent from the cron.
import { wrapHtml, escapeHtml, type EmailContent, textFooter, EMAIL, button } from './_layout';
import { monthName, type MonthlyReport } from '../../monthly-report';

const money = (n: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(n);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The lines of the report, in words, as both the email and the admin show them. */
export function reportLines(r: MonthlyReport): { label: string; value: string }[] {
  const lines = [
    { label: 'Visits', value: plural(r.visits.total, 'page view') },
    { label: 'Most visited', value: r.visits.pages.slice(0, 3).map((p) => `${p.path === '/' ? 'Home' : p.path} (${p.views})`).join(', ') || 'None yet' },
    { label: 'Where visitors came from', value: r.visits.sites.slice(0, 3).map((s) => `${s.name === 'other' ? 'other websites' : s.name} (${s.visits})`).join(', ') || 'Typed in or bookmarked' },
    { label: 'New contacts', value: String(r.newContacts) },
    { label: 'Email sign-ups', value: String(r.signups) },
  ];
  if (r.orders.count) lines.push({ label: 'Orders', value: `${r.orders.count}, ${money(r.orders.revenue)}` });
  if (r.bookings.count) lines.push({ label: 'Bookings', value: `${r.bookings.count} (${plural(r.bookings.seats, 'seat')})` });
  lines.push({ label: 'Reviews', value: r.reviews.count ? `${r.reviews.count}, average ${r.reviews.average} of 5` : 'None this month' });
  if (r.visits.campaigns.length) lines.push({ label: 'Campaign links', value: r.visits.campaigns.slice(0, 3).map((c) => `${[c.source, c.campaign].filter(Boolean).join(' / ')} (${c.visits})`).join(', ') });
  return lines;
}

export function monthlyReportEmail(input: { siteName: string; report: MonthlyReport; note: string; adminUrl: string }): EmailContent {
  const { siteName, report, note, adminUrl } = input;
  const when = monthName(report.month);
  const subject = `${siteName}: your ${when} report`;
  const lines = reportLines(report);
  const html = wrapHtml(
    `
    <p style="margin:0 0 6px 0;font-family:${EMAIL.sans};font-size:10px;letter-spacing:0.2em;text-transform:uppercase;color:${EMAIL.bronze};">Monthly report</p>
    <h1 style="margin:0 0 18px 0;font-family:${EMAIL.serif};font-weight:400;font-size:28px;line-height:1.2;color:${EMAIL.ink};">${escapeHtml(siteName)} in ${escapeHtml(when)}</h1>
    ${note ? `<p style="margin:0 0 22px 0;white-space:pre-wrap;">${escapeHtml(note)}</p>` : ''}
    <table role="presentation" style="width:100%;border-collapse:collapse;margin:0 0 24px 0;">
      ${lines.map((l) => `<tr><td style="padding:8px 12px 8px 0;border-bottom:1px solid #e6e1d8;color:${EMAIL.muted};font-size:14px;vertical-align:top;">${escapeHtml(l.label)}</td><td style="padding:8px 0;border-bottom:1px solid #e6e1d8;font-size:15px;">${escapeHtml(l.value)}</td></tr>`).join('')}
    </table>
    <p style="margin:0 0 26px 0;">${button(adminUrl, 'See it in your admin')}</p>
    <p style="margin:0;color:${EMAIL.muted};font-size:13px;">Visits are counted without cookies and keep nothing about who visited.</p>
    `,
    `${siteName} in ${when}`
  );
  const text = [
    `${siteName} in ${when}`,
    '',
    ...(note ? [note, ''] : []),
    ...lines.map((l) => `${l.label}: ${l.value}`),
    '',
    `See it in your admin: ${adminUrl}`,
    '',
    'Visits are counted without cookies and keep nothing about who visited.',
    '',
    textFooter(),
  ].join('\n');
  return { subject, html, text };
}
