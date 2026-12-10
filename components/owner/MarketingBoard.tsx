// The owner board's Marketing tab (publiSH's /admin/marketing, lib/marketing.ts): per client switched on, this
// month's checklist with the dates each task was last done, last month's report (its numbers, fetched signed
// from the site, the note that goes with it, and whether it was sent), and the client's report email and
// notes. Records only. Plain forms, no client script; the board's own look (OwnerAdmin.module.css,
// docs/ux-council.md): one card per site, one filled button per card, folds for the rest.
import Link from 'next/link';
import type { OwnerSession } from '@/lib/publish-owner';
import { NOTE_MAX, REPORT_NOTE_MAX, TASKS } from '@/lib/marketing';
import { monthName, type MonthlyReport } from '@/lib/monthly-report';
import { reportLines } from '@/lib/email/templates/monthly-report';
import { Frame } from './OwnerAdmin';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './OwnerAdmin.module.css';

export interface MarketingCard {
  key: string;
  name: string;
  url: string;
  /** Where the report goes: its own address, else the client's editor email on the board. */
  reportEmail: string;
  editorEmail: string;
  notes: string;
  done: string[];
  last: Record<string, string>;
  report: { ok: true; report: MonthlyReport } | { ok: false; why: string };
  note: string;
  sentAt: string | null;
  error: string | null;
}

const day = (at: string) => {
  const d = new Date(`${at.slice(0, 10)}T12:00:00Z`);
  return Number.isFinite(d.getTime()) ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : at;
};

const DID: Record<string, string> = { enable: 'Added to Marketing.', disable: 'Taken off Marketing. Its records are kept.', tasks: 'Checklist saved.', note: 'Report note saved.', client: 'Saved.' };

function Card({ c, month, lastMonth, saved, did, error }: { c: MarketingCard; month: string; lastMonth: string; saved: boolean; did?: string; error?: string | null }) {
  const done = new Set(c.done);
  const count = TASKS.filter((t) => done.has(t.id)).length;
  const to = c.reportEmail || c.editorEmail;
  return (
    <li id={`mk-${c.key}`} className={styles.site} data-tone={count === TASKS.length ? 'ok' : undefined} style={{ scrollMarginTop: 80 }}>
      <div className={styles.siteHead}>
        <div className={styles.siteId}>
          <span className={styles.siteName}>{c.name}</span>
          <a className={styles.address} href={c.url} target="_blank" rel="noreferrer">{c.url.replace(/^https:\/\//, '')}</a>
        </div>
        <span className={styles.stage} data-tone={count === TASKS.length ? 'ok' : undefined}>{count === TASKS.length ? `✓ All ${TASKS.length} done` : `${count} of ${TASKS.length} done`}</span>
      </div>
      {saved && did && <p className={styles.note} data-kind="ok" role="status">✓ {DID[did] ?? 'Saved.'}</p>}
      {error && <p className={styles.note} data-kind="alert" role="alert">{error}</p>}

      <form method="post" action="/api/publish/owner/marketing" className={styles.fields}>
        <input type="hidden" name="site" value={c.key} />
        <input type="hidden" name="action" value="tasks" />
        <fieldset style={{ border: 0, margin: 0, padding: 0, display: 'grid', gap: 8 }}>
          <legend className={ui.label}>{monthName(month)} checklist</legend>
          {TASKS.map((t) => (
            <label key={t.id} className={styles.check}>
              <input type="checkbox" name="task" value={t.id} defaultChecked={done.has(t.id)} />
              <span>
                {t.label}
                {c.last[t.id] && <span className={styles.address}> · last done {day(c.last[t.id])}</span>}
              </span>
            </label>
          ))}
        </fieldset>
        <div className={styles.saveRow}>
          <button type="submit" className={ui.secondary} data-busy="Saving…">Save checklist</button>
        </div>
      </form>

      <div className={styles.panels}>
        <details className={styles.panel} open={(saved && did === 'note') || undefined}>
          <summary>{monthName(lastMonth)} report</summary>
          <p className={ui.help}>
            {c.sentAt
              ? `Sent ${day(c.sentAt)} to ${to}.`
              : c.error
                ? `Not sent: ${c.error} It is tried again each day until the 3rd.`
                : to
                  ? `Goes to ${to} on the 1st, with your note.`
                  : 'No email to send it to: add one under Client below.'}
          </p>
          {c.report.ok ? (
            <dl className={styles.facts}>
              {reportLines(c.report.report).map((l) => (
                <div key={l.label} style={{ display: 'contents' }}>
                  <dt>{l.label}</dt>
                  <dd>{l.value}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className={styles.note} data-kind="warn">{c.report.why}</p>
          )}
          <form method="post" action="/api/publish/owner/marketing" className={styles.fields} style={{ marginTop: 12 }}>
            <input type="hidden" name="site" value={c.key} />
            <input type="hidden" name="action" value="note" />
            <input type="hidden" name="month" value={lastMonth} />
            <div className={ui.field}>
              <label htmlFor={`mk-note-${c.key}`} className={ui.label}>Your note for the {monthName(lastMonth)} report</label>
              <textarea id={`mk-note-${c.key}`} name="note" className={ui.textarea} rows={3} maxLength={REPORT_NOTE_MAX} defaultValue={c.note} placeholder="What you did this month, and what is next." />
            </div>
            <div className={styles.saveRow}>
              <button type="submit" className={ui.secondary} data-busy="Saving…">Save note</button>
            </div>
          </form>
        </details>
        <details className={styles.panel} open={(saved && did === 'client') || undefined}>
          <summary>Client</summary>
          <form method="post" action="/api/publish/owner/marketing" className={styles.fields}>
            <input type="hidden" name="site" value={c.key} />
            <input type="hidden" name="action" value="client" />
            <div className={ui.field}>
              <label htmlFor={`mk-email-${c.key}`} className={ui.label}>Report email</label>
              <input id={`mk-email-${c.key}`} name="email" className={ui.input} inputMode="email" defaultValue={c.reportEmail} placeholder={c.editorEmail || 'name@example.com'} />
              <p className={ui.help}>{c.editorEmail ? `Empty: the report goes to their editor email, ${c.editorEmail}.` : 'Where the monthly report goes.'}</p>
            </div>
            <div className={ui.field}>
              <label htmlFor={`mk-notes-${c.key}`} className={ui.label}>Notes</label>
              <textarea id={`mk-notes-${c.key}`} name="notes" className={ui.textarea} rows={3} maxLength={NOTE_MAX} defaultValue={c.notes} placeholder="Their Google profile, what they want posted, who to ask for photos." />
            </div>
            <div className={styles.saveRow}>
              <button type="submit" className={ui.secondary} data-busy="Saving…">Save</button>
            </div>
          </form>
          <form method="post" action="/api/publish/owner/marketing" style={{ marginTop: 12 }}>
            <input type="hidden" name="site" value={c.key} />
            <input type="hidden" name="action" value="disable" />
            <button type="submit" className={ui.ghost} data-busy="Taking it off…">Take off Marketing</button>
          </form>
        </details>
      </div>
    </li>
  );
}

export default function MarketingBoard({
  owner,
  month,
  lastMonth,
  cards,
  others,
  saved,
  did,
  error,
  reportsOff,
}: {
  owner: OwnerSession;
  month: string;
  lastMonth: string;
  cards: MarketingCard[];
  others: { key: string; name: string }[];
  saved?: string;
  did?: string;
  error?: string | null;
  /** PUBLISH_REPORT_SECRET is not set: reports can't be fetched or sent. */
  reportsOff: boolean;
}) {
  const errorOnCard = error && saved && cards.some((c) => c.key === saved);
  return (
    <Frame owner={owner}>
      <div className={`${ui.head} ${styles.pageHead}`}>
        <h1 className={ui.title}>Marketing</h1>
        <p className={ui.sub}>
          The monthly checklist for each client you do marketing for, and the report that goes to them on the 1st. <Link href="/admin" className={styles.quietAction}>← Hosted sites</Link>
        </p>
      </div>
      {error && !errorOnCard && <p className={styles.note} data-kind="alert" role="alert">{error}</p>}
      {reportsOff && (
        <div className={styles.quiet}>Reports are off until PUBLISH_REPORT_SECRET is set on publiSH and each client site has its REPORT_KEY (scripts/report-key.ts).</div>
      )}
      {cards.length === 0 ? (
        <div className={ui.empty}>
          <p>No clients on Marketing yet.</p>
          <p className={ui.help}>Add a client below to give them a monthly checklist and a report on the 1st.</p>
        </div>
      ) : (
        <section aria-labelledby="mk-clients" className={styles.group}>
          <h2 id="mk-clients" className={styles.groupTitle}>
            Clients <span className={styles.groupCount}>{cards.length}</span>
          </h2>
          <ul className={styles.list}>
            {cards.map((c) => (
              <Card key={c.key} c={c} month={month} lastMonth={lastMonth} saved={saved === c.key && !error} did={did} error={saved === c.key ? error : null} />
            ))}
          </ul>
        </section>
      )}
      {others.length > 0 && (
        <details className={styles.staging}>
          <summary>Add a client ({others.length})</summary>
          <ul className={styles.list}>
            {others.map((o) => (
              <li key={o.key} className={styles.row}>
                <span className={styles.siteName}>{o.name}</span>
                <span />
                <form method="post" action="/api/publish/owner/marketing">
                  <input type="hidden" name="site" value={o.key} />
                  <input type="hidden" name="action" value="enable" />
                  <button type="submit" className={ui.secondary} data-busy="Adding…">Add to Marketing</button>
                </form>
              </li>
            ))}
          </ul>
        </details>
      )}
    </Frame>
  );
}
