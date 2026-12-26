import { seoView } from '@/lib/seo-report-view';
import type { SeoMonth } from '@/lib/seo-tracking';
import ui from '@/app/(admin)/admin/admin-ui.module.css';

// SEO tracking's month on Admin → Report (lib/seo-report-view.ts): where each search phrase shows up on Google phone
// searches, what moved, the competitor, and the site check's findings that publiSH's own Checks don't already show.
// Shown only with the add-on on; until the month's results come in, one line says when they will.
export default function SeoReport({ month, monthLabel }: { month: SeoMonth | null; monthLabel: string }) {
  if (!month) {
    return (
      <section className={ui.section} aria-label="Where you show up on Google">
        <h2 className={ui.sectionTitle}>Where you show up on Google</h2>
        <p className={ui.help}>The {monthLabel} rankings aren’t in yet. They come in the first days of the next month.</p>
      </section>
    );
  }
  const v = seoView(month);
  return (
    <section className={ui.section} aria-label={v.title}>
      <h2 className={ui.sectionTitle}>{v.title}</h2>
      <p className={ui.sectionHelp}>{v.summary}</p>
      {v.rows.length > 0 && (
        <ul className={ui.rows} aria-label="Your search phrases">
          {v.rows.map((r) => (
            <li key={r.phrase} className={ui.row}>
              <span className={ui.rowText}>
                <span style={{ fontSize: 16, color: 'var(--text-strong)' }}>{r.phrase}</span>
                <span className={ui.rowMeta}>
                  You: {r.place}
                  {r.change && ` · ${r.change} since last month`}
                  {v.competitor && ` · ${v.competitor}: ${r.competitor}`}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {v.incomplete && <p className={ui.help}>{v.incomplete}</p>}
      {v.audit.length > 0 && (
        <div>
          <h3 className={ui.label} style={{ margin: '0 0 6px' }}>Site check{v.pages !== null ? ` (${v.pages} pages)` : ''}</h3>
          <ul style={{ margin: 0, paddingLeft: 20, display: 'grid', gap: 4, fontSize: 14 }}>
            {v.audit.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </div>
      )}
      <p className={ui.help}>Phone searches on Google, checked once a month. Rankings move from day to day; what matters is the direction over a few months.</p>
    </section>
  );
}
