import Link from 'next/link';
import { ArrowLeft, ArrowRight } from '@phosphor-icons/react/dist/ssr';
import { getD1 } from '@/lib/db';
import { buildReport, monthName, previousMonth } from '@/lib/monthly-report';
import { reportLines } from '@/lib/email/templates/monthly-report';
import { MONTH } from '@/lib/signed-report';
import { buildTodo, ownFlags, ownSearchMonth, ownSeoMonth } from '@/lib/marketing-todo';
import { seoTrackingOn } from '@/lib/seo-phrase-boxes';
import SeoReport from '@/components/admin-ui/SeoReport';
import SearchReport from '@/components/admin-ui/SearchReport';
import { isOpenPreview, isTrial } from '@/lib/preview';
import MarketingTodo from '@/components/admin-ui/MarketingTodo';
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
// Above them, "This month": the client's own marketing to-do (lib/marketing-todo.ts), which the email links to.
// With SEO tracking on, where they show up on Google that month (components/admin-ui/SeoReport.tsx). For a site in
// Google Search Console (part of hosting), Google's own numbers for it (components/admin-ui/SearchReport.tsx).
export default async function ReportPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const q = (await searchParams) ?? {};
  const thisMonth = new Date().toISOString().slice(0, 7);
  const asked = typeof q.month === 'string' && MONTH.test(q.month) && q.month <= thisMonth ? q.month : previousMonth();
  const db = getD1();
  const [r, todo, seoOn, found] = await Promise.all([buildReport(db, asked), ownFlags().then((f) => buildTodo(db, new Date(), f)), seoTrackingOn(), ownSearchMonth(asked)]);
  // SEO tracking's month (lib/signed-seo-report.ts): asked from publiSH only with the add-on on.
  const seo = seoOn ? await ownSeoMonth(asked) : null;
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
          Your monthly report. Visits are counted without cookies and keep nothing about who visited.
        </p>
        <p className={ui.rowNav}>
          <Link href={`/admin/report?month=${shift(asked, -1)}`}><ArrowLeft size={14} aria-hidden="true" /> {monthName(shift(asked, -1))}</Link>
          {asked < thisMonth && (
            <>
              <Link href={`/admin/report?month=${shift(asked, 1)}`}>{monthName(shift(asked, 1))} <ArrowRight size={14} aria-hidden="true" /></Link>
            </>
          )}
        </p>
      </div>
      <MarketingTodo todo={todo} monthLabel={monthName(todo.month)} beforeLive={isOpenPreview() || isTrial()} />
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
      {found.listed && <SearchReport month={found.search} monthLabel={monthName(asked)} beforeLabel={monthName(shift(asked, -1)).split(' ')[0]} />}
      {seoOn && <SeoReport month={seo} monthLabel={monthName(asked)} />}
      {list('Most visited pages', r.visits.pages.map((p) => ({ name: p.path === '/' ? 'Home' : p.path, n: p.views, unit: 'view' })))}
      {list('Where visitors came from', [
        ...r.visits.sites.map((s) => ({ name: s.name === 'other' ? 'Other websites' : s.name, n: s.visits, unit: 'visit' })),
        ...r.visits.campaigns.map((c) => ({ name: `Campaign link: ${[c.source, c.medium, c.campaign].filter(Boolean).join(' / ')}`, n: c.visits, unit: 'visit' })),
      ])}
    </div>
  );
}
