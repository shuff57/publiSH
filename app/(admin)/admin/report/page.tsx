import Link from 'next/link';
import { getD1 } from '@/lib/db';
import { buildReport, monthName, previousMonth } from '@/lib/monthly-report';
import { reportLines } from '@/lib/email/templates/monthly-report';
import { MONTH } from '@/lib/signed-report';
import ui from '../admin-ui.module.css';

export const metadata = { title: 'Monthly report' };
export const dynamic = 'force-dynamic';

const shift = (month: string, by: number) => {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};

// The site's monthly report (lib/monthly-report.ts): the same numbers publiSH emails on the 1st, read live from
// this site's own database. Visit counts are kept 90 days, so older months show no visits.
export default async function ReportPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const q = (await searchParams) ?? {};
  const thisMonth = new Date().toISOString().slice(0, 7);
  const asked = typeof q.month === 'string' && MONTH.test(q.month) && q.month <= thisMonth ? q.month : previousMonth();
  const r = await buildReport(getD1(), asked);
  const list = (title: string, rows: { name: string; n: number; unit: string }[]) =>
    rows.length > 0 && (
      <section className={ui.section} aria-label={title}>
        <h2 className={ui.sectionTitle}>{title}</h2>
        <ul className={ui.rows}>
          {rows.map((x) => (
            <li key={x.name} className={ui.row}>
              <span className={ui.rowText}>
                <span className={ui.rowName}>{x.name}</span>
                <span className={ui.rowMeta}>{x.n} {x.n === 1 ? x.unit : `${x.unit}s`}</span>
              </span>
            </li>
          ))}
        </ul>
      </section>
    );
  return (
    <div className={ui.form}>
      <div>
        <h1 className={ui.title}>{monthName(asked)}</h1>
        <p className={ui.sub}>
          Your monthly report. Visits are counted without cookies and keep nothing about who visited.{' '}
          <Link href={`/admin/report?month=${shift(asked, -1)}`}>← {monthName(shift(asked, -1))}</Link>
          {asked < thisMonth && (
            <>
              {' · '}
              <Link href={`/admin/report?month=${shift(asked, 1)}`}>{monthName(shift(asked, 1))} →</Link>
            </>
          )}
        </p>
      </div>
      <section className={ui.section} aria-label="In numbers">
        <dl style={{ display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: '8px 20px', margin: 0 }}>
          {reportLines(r).map((l) => (
            <div key={l.label} style={{ display: 'contents' }}>
              <dt className={ui.help} style={{ margin: 0 }}>{l.label}</dt>
              <dd style={{ margin: 0 }}>{l.value}</dd>
            </div>
          ))}
        </dl>
      </section>
      {list('Most visited pages', r.visits.pages.map((p) => ({ name: p.path === '/' ? 'Home' : p.path, n: p.views, unit: 'view' })))}
      {list('Where visitors came from', [
        ...r.visits.sites.map((s) => ({ name: s.name === 'other' ? 'Other websites' : s.name, n: s.visits, unit: 'visit' })),
        ...r.visits.campaigns.map((c) => ({ name: `Campaign link: ${[c.source, c.medium, c.campaign].filter(Boolean).join(' / ')}`, n: c.visits, unit: 'visit' })),
      ])}
    </div>
  );
}
