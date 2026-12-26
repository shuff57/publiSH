import { searchView, type SearchMonth } from '@/lib/search-view';
import ui from '@/app/(admin)/admin/admin-ui.module.css';

// Google Search Console's month on Admin → Report (lib/search-view.ts): clicks from Google, how often the site was
// shown and its average place, each against the month before, then the top searches and pages. Shown for a site that
// is in Search Console (part of hosting, not an add-on); until the month comes in, one line says when it will.
export default function SearchReport({ month, monthLabel, beforeLabel }: { month: SearchMonth | null; monthLabel: string; beforeLabel: string }) {
  if (!month) {
    return (
      <section className={ui.section} aria-label="Found on Google search">
        <h2 className={ui.sectionTitle}>Found on Google search</h2>
        <p className={ui.help}>Google’s numbers for {monthLabel} aren’t in yet. They come in the first days of the next month.</p>
      </section>
    );
  }
  const v = searchView(month, monthLabel, beforeLabel);
  const list = (title: string, rows: string[]) =>
    rows.length > 0 && (
      <div>
        <h3 className={ui.label} style={{ margin: '0 0 6px' }}>{title}</h3>
        <ul style={{ margin: 0, paddingLeft: 20, display: 'grid', gap: 4, fontSize: 14 }}>
          {rows.map((r, i) => (
            <li key={i}>{r}</li>
          ))}
        </ul>
      </div>
    );
  return (
    <section className={ui.section} aria-label={v.title}>
      <h2 className={ui.sectionTitle}>{v.title}</h2>
      <dl style={{ display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: '8px 20px', margin: 0 }}>
        {v.lines.map((l) => (
          <div key={l.label} style={{ display: 'contents' }}>
            <dt className={ui.help} style={{ margin: 0 }}>{l.label}</dt>
            <dd style={{ margin: 0 }}>{l.value}</dd>
          </div>
        ))}
      </dl>
      {v.none && <p className={ui.help}>{v.none}</p>}
      {list('Top searches', v.queries)}
      {list('Top pages', v.pages)}
      {v.early && <p className={ui.help}>{v.early}</p>}
      <p className={ui.help}>From Google Search Console: searches on Google, for this site’s own address. Google leaves out rare searches to keep searchers private.</p>
    </section>
  );
}
