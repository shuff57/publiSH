// The monthly report email publiSH sends each Live client on the 1st (lib/monthly-report-send.ts): last month's
// numbers from their site, then a short "This month" list from their own to-do (lib/marketing-todo-items.ts) and a
// button to it on their Admin → Report. Relative imports only: sent from the cron.
import { wrapHtml, escapeHtml, type EmailContent, textFooter, EMAIL, button } from './_layout';
import { monthName, type MonthlyReport } from '../../monthly-report';
import { todoItem, type TodoSummary } from '../../marketing-todo-items';
import { seoView } from '../../seo-report-view';
import type { SeoMonth } from '../../seo-tracking';
import { noAutoLink, searchView, type SearchMonth } from '../../search-view';

/** "February" for "2027-02". */
const monthOnly = (month: string) => monthName(month).split(' ')[0];
const before = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 2, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};

const money = (n: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(n);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The lines of the report, in words, as both the email and the admin show them. */
export function reportLines(r: MonthlyReport): { label: string; value: string }[] {
  const lines = [
    { label: 'Visits', value: plural(r.visits.total, 'page view') },
    { label: 'Most visited', value: r.visits.pages.slice(0, 3).map((p) => `${p.path === '/' ? 'Home' : p.path} (${p.views})`).join(', ') || 'None yet' },
    // With no visits there is nowhere they came from: "None yet", like Most visited, never "Typed in or bookmarked".
    { label: 'Where visitors came from', value: r.visits.total ? r.visits.sites.slice(0, 3).map((s) => `${s.name === 'other' ? 'other websites' : s.name} (${s.visits})`).join(', ') || 'Typed in or bookmarked' : 'None yet' },
    { label: 'New contacts', value: String(r.newContacts) },
    { label: 'Email sign-ups', value: String(r.signups) },
  ];
  if (r.orders.count) lines.push({ label: 'Orders', value: `${r.orders.count}, ${money(r.orders.revenue)}` });
  if (r.bookings.count) lines.push({ label: 'Bookings', value: `${r.bookings.count} (${plural(r.bookings.seats, 'place')})` });
  lines.push({ label: 'Reviews', value: r.reviews.count ? `${r.reviews.count}, average ${r.reviews.average} of 5` : 'None this month' });
  if (r.visits.campaigns.length) lines.push({ label: 'Campaign links', value: r.visits.campaigns.slice(0, 3).map((c) => `${[c.source, c.campaign].filter(Boolean).join(' / ')} (${c.visits})`).join(', ') });
  return lines;
}

/** The "This month" lines: the items that apply to this client, in words from the shared table. */
export function todoLines(todo: TodoSummary | null): string[] {
  return (todo?.items ?? []).map((i) => todoItem(i.id).label);
}

/**
 * `search`: Google Search Console's month, for a site in Search Console (part of hosting, lib/search-numbers.ts): the
 * month, or null when it isn't in yet. Left out for a site that isn't in Search Console.
 * `seo`: SEO tracking's month, for a client with the add-on (lib/seo-tracking.ts): the month itself, or null when it
 * hasn't come in yet (one line says it will be on Admin → Report). Left out for everyone else.
 */
export function monthlyReportEmail(input: { siteName: string; report: MonthlyReport; todo: TodoSummary | null; todoUrl: string; seo?: SeoMonth | null; search?: SearchMonth | null }): EmailContent {
  const { siteName, report, todo, todoUrl } = input;
  const seo = input.seo === undefined ? undefined : input.seo ? seoView(input.seo) : null;
  const seoLate = `Your Google rankings for ${monthName(report.month)} aren’t in yet: they’ll be on your Admin → Report in a few days.`;
  const cell = `padding:6px 10px 6px 0;border-bottom:1px solid #e6e1d8;font-size:14px;vertical-align:top;`;
  const when = monthName(report.month);
  const found = input.search === undefined ? undefined : input.search ? searchView(input.search, when, monthOnly(before(report.month))) : null;
  const foundLate = `Google’s numbers for ${when} aren’t in yet: they’ll be on your Admin → Report in a few days.`;
  const h2 = `margin:0 0 8px 0;font-family:${EMAIL.serif};font-weight:400;font-size:20px;color:${EMAIL.ink};`;
  const small = `margin:0 0 10px 0;font-size:14px;color:${EMAIL.muted};`;
  const smallList = (title: string, rows: string[]) => (rows.length ? `<p style="margin:0 0 4px 0;font-size:14px;color:${EMAIL.muted};">${escapeHtml(title)}</p><ul style="margin:0 0 14px 0;padding:0 0 0 20px;font-size:14px;">${rows.map((r) => `<li style="margin:0 0 4px 0;">${escapeHtml(r)}</li>`).join('')}</ul>` : '');
  const subject = `${siteName}: your ${when} report`;
  const lines = reportLines(report);
  const month = todoLines(todo);
  const html = wrapHtml(
    `
    <p style="margin:0 0 6px 0;font-family:${EMAIL.sans};font-size:10px;letter-spacing:0.2em;text-transform:uppercase;color:${EMAIL.bronze};">Monthly report</p>
    <h1 style="margin:0 0 18px 0;font-family:${EMAIL.serif};font-weight:400;font-size:28px;line-height:1.2;color:${EMAIL.ink};">${escapeHtml(siteName)} in ${escapeHtml(when)}</h1>
    <table role="presentation" style="width:100%;border-collapse:collapse;margin:0 0 24px 0;">
      ${lines.map((l) => `<tr><td style="padding:8px 12px 8px 0;border-bottom:1px solid #e6e1d8;color:${EMAIL.muted};font-size:14px;vertical-align:top;">${escapeHtml(l.label)}</td><td style="padding:8px 0;border-bottom:1px solid #e6e1d8;font-size:15px;">${escapeHtml(l.value)}</td></tr>`).join('')}
    </table>
    ${
      month.length
        ? `<h2 style="margin:0 0 8px 0;font-family:${EMAIL.serif};font-weight:400;font-size:20px;color:${EMAIL.ink};">This month</h2>
    <ul style="margin:0 0 20px 0;padding:0 0 0 20px;font-size:15px;">${month.map((m) => `<li style="margin:0 0 4px 0;">${escapeHtml(m)}</li>`).join('')}</ul>`
        : ''
    }
    ${
      found === undefined
        ? ''
        : found === null
          ? `<h2 style="${h2}">Found on Google search</h2>
    <p style="margin:0 0 20px 0;font-size:15px;">${escapeHtml(foundLate)}</p>`
          : `<h2 style="${h2}">${escapeHtml(found.title)}</h2>
    <table role="presentation" style="width:100%;border-collapse:collapse;margin:0 0 14px 0;">
      ${found.lines.map((l) => `<tr><td style="${cell}color:${EMAIL.muted};">${escapeHtml(l.label)}</td><td style="${cell}">${escapeHtml(l.value)}</td></tr>`).join('')}
    </table>
    ${found.none ? `<p style="${small}">${escapeHtml(found.none)}</p>` : ''}
    ${smallList('Top searches', found.queries.map(noAutoLink))}
    ${smallList('Top pages', found.pages.map(noAutoLink))}
    ${found.early ? `<p style="${small}">${escapeHtml(found.early)}</p>` : ''}`
    }
    ${
      seo === undefined
        ? ''
        : seo === null
          ? `<h2 style="margin:0 0 8px 0;font-family:${EMAIL.serif};font-weight:400;font-size:20px;color:${EMAIL.ink};">Where you show up on Google</h2>
    <p style="margin:0 0 20px 0;font-size:15px;">${escapeHtml(seoLate)}</p>`
          : `<h2 style="margin:0 0 8px 0;font-family:${EMAIL.serif};font-weight:400;font-size:20px;color:${EMAIL.ink};">${escapeHtml(seo.title)}</h2>
    <p style="margin:0 0 10px 0;font-size:15px;">${escapeHtml(seo.summary)}</p>
    ${
      seo.rows.length
        ? `<table role="presentation" style="width:100%;border-collapse:collapse;margin:0 0 14px 0;">
      ${seo.rows.map((r) => `<tr><td style="${cell}">${escapeHtml(r.phrase)}</td><td style="${cell}white-space:nowrap;">${escapeHtml(r.place)}${r.change ? `<br><span style="color:${EMAIL.muted};font-size:13px;">${escapeHtml(r.change)}</span>` : ''}</td>${seo.competitor ? `<td style="${cell}color:${EMAIL.muted};white-space:nowrap;">${escapeHtml(seo.competitor)}: ${escapeHtml(r.competitor)}</td>` : ''}</tr>`).join('')}
    </table>`
        : ''
    }
    ${seo.incomplete ? `<p style="margin:0 0 10px 0;font-size:14px;color:${EMAIL.muted};">${escapeHtml(seo.incomplete)}</p>` : ''}
    ${seo.audit.length ? `<p style="margin:0 0 4px 0;font-size:14px;color:${EMAIL.muted};">Site check${seo.pages !== null ? ` (${seo.pages} pages)` : ''}</p><ul style="margin:0 0 20px 0;padding:0 0 0 20px;font-size:14px;">${seo.auditParts.map((a) => `<li style="margin:0 0 4px 0;">${escapeHtml(a.lead)}${a.pages.map((p) => (p.startsWith('/') ? `<code style="font-family:Menlo,Consolas,monospace;font-size:13px;">${escapeHtml(p)}</code>` : escapeHtml(p))).join(', ')}${escapeHtml(a.tail)}</li>`).join('')}</ul>` : ''}`
    }
    <p style="margin:0 0 26px 0;">${button(todoUrl, 'Open your to-do list')}</p>
    <p style="margin:0;color:${EMAIL.muted};font-size:13px;">Visits are counted without cookies and keep nothing about who visited.</p>
    `,
    `${siteName} in ${when}`
  );
  const text = [
    `${siteName} in ${when}`,
    '',
    ...lines.map((l) => `${l.label}: ${l.value}`),
    '',
    ...(month.length ? ['This month', ...month.map((m) => `- ${m}`), ''] : []),
    ...(found === undefined
      ? []
      : found === null
        ? ['Found on Google search', foundLate, '']
        : [
            found.title,
            ...found.lines.map((l) => `${l.label}: ${l.value}`),
            ...(found.none ? [found.none] : []),
            ...(found.queries.length ? ['Top searches:', ...found.queries.map((q) => `- ${noAutoLink(q)}`)] : []),
            ...(found.pages.length ? ['Top pages:', ...found.pages.map((p) => `- ${noAutoLink(p)}`)] : []),
            ...(found.early ? [found.early] : []),
            '',
          ]),
    ...(seo === undefined
      ? []
      : seo === null
        ? ['Where you show up on Google', seoLate, '']
        : [
            seo.title,
            seo.summary,
            ...seo.rows.map((r) => `- ${r.phrase}: ${r.place}${r.change ? ` (${r.change.toLowerCase()})` : ''}${seo.competitor ? `; ${seo.competitor}: ${r.competitor}` : ''}`),
            ...(seo.incomplete ? [seo.incomplete] : []),
            ...(seo.audit.length ? [`Site check${seo.pages !== null ? ` (${seo.pages} pages)` : ''}:`, ...seo.audit.map((a) => `- ${a}`)] : []),
            '',
          ]),
    `Open your to-do list: ${todoUrl}`,
    '',
    'Visits are counted without cookies and keep nothing about who visited.',
    '',
    textFooter(),
  ].join('\n');
  return { subject, html, text };
}
