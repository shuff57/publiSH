// The owner board's Notes tab (publiSH's /admin/notes, lib/preview-notes.ts): per preview, the notes its client
// left by clicking a part of a page, read from the site over a signed request. Mark one done (the client then
// sees "Done" and the date on their list) or open it again. Plain forms, no client script; the board's own
// look (OwnerAdmin.module.css, docs/ux-council.md): one card per site, folds for the rest.
import Link from 'next/link';
import type { OwnerSession } from '@/lib/publish-owner';
import type { PreviewNote } from '@/lib/preview-notes';
import { Frame } from './OwnerAdmin';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './OwnerAdmin.module.css';
import own from './NotesBoard.module.css';

export interface NotesCard {
  key: string;
  name: string;
  url: string;
  notes: { ok: true; notes: PreviewNote[] } | { ok: false; why: string };
}

/** "Dec 9" (stored as UTC "2026-12-09 17:04:05"). */
export const noteDay = (at: string) => {
  const d = new Date(`${at.slice(0, 10)}T12:00:00Z`);
  return Number.isFinite(d.getTime()) ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : at;
};

function Note({ n, site, url }: { n: PreviewNote; site: string; url: string }) {
  return (
    <li className={own.note} id={`note-${site}-${n.id}`} data-done={n.doneAt ? '' : undefined}>
      <p className={own.place}>{n.place}</p>
      <p className={own.body}>{n.body}</p>
      <p className={own.meta}>
        <a href={`${url}${n.path}`} target="_blank" rel="noreferrer">{n.path === '/' ? 'Home page' : n.path} ↗</a>
        <span> · {n.screen === 'phone' ? 'on a phone' : 'on a computer'} · {noteDay(n.createdAt)}</span>
        {n.doneAt && <span className={own.done}> · ✓ Done {noteDay(n.doneAt)}</span>}
      </p>
      <form method="post" action="/api/publish/owner/notes" className={own.act}>
        <input type="hidden" name="site" value={site} />
        <input type="hidden" name="id" value={n.id} />
        <input type="hidden" name="action" value={n.doneAt ? 'reopen' : 'done'} />
        {n.doneAt ? (
          <button type="submit" className={ui.ghost} data-busy="Reopening…">Reopen</button>
        ) : (
          <button type="submit" className={ui.secondary} data-busy="Marking it done…">Mark done</button>
        )}
      </form>
    </li>
  );
}

const DID: Record<string, string> = { done: 'Marked done. The client sees it as done on their preview.', reopen: 'Opened again.' };

function Card({ c, saved, did, error }: { c: NotesCard; saved: boolean; did?: string; error?: string | null }) {
  const all = c.notes.ok ? c.notes.notes : [];
  const open = all.filter((n) => !n.doneAt);
  const done = all.filter((n) => n.doneAt);
  const tone = !c.notes.ok ? 'warn' : open.length ? undefined : 'ok';
  return (
    <li id={`notes-${c.key}`} className={styles.site} data-tone={tone} style={{ scrollMarginTop: 80 }}>
      <div className={styles.siteHead}>
        <div className={styles.siteId}>
          <span className={styles.siteName}>{c.name}</span>
          <a className={styles.address} href={c.url} target="_blank" rel="noreferrer">{c.url.replace(/^https:\/\//, '')}</a>
        </div>
        {c.notes.ok && (
          <span className={styles.stage} data-tone={open.length ? 'warn' : 'ok'}>{open.length ? `${open.length} open` : all.length ? '✓ All done' : 'No notes yet'}</span>
        )}
      </div>
      {saved && did && <p className={styles.note} data-kind="ok" role="status">✓ {DID[did] ?? 'Saved.'}</p>}
      {error && <p className={styles.note} data-kind="alert" role="alert">{error}</p>}
      {!c.notes.ok ? (
        <p className={styles.note} data-kind="warn">{c.notes.why}</p>
      ) : all.length === 0 ? (
        <p className={styles.quiet}>When {c.name} signs in to their preview, they can press “Leave a note” and click any part of a page. Their notes show here.</p>
      ) : (
        <>
          {open.length > 0 && (
            <ol className={own.notes}>
              {open.map((n) => <Note key={n.id} n={n} site={c.key} url={c.url} />)}
            </ol>
          )}
          {done.length > 0 && (
            <div className={styles.panels}>
              <details className={styles.panel} open={(saved && did === 'done' && open.length === 0) || undefined}>
                <summary>Done ({done.length})</summary>
                <ol className={own.notes}>
                  {done.map((n) => <Note key={n.id} n={n} site={c.key} url={c.url} />)}
                </ol>
              </details>
            </div>
          )}
        </>
      )}
    </li>
  );
}

export default function NotesBoard({
  owner,
  cards,
  saved,
  did,
  error,
  notesOff,
}: {
  owner: OwnerSession;
  cards: NotesCard[];
  saved?: string;
  did?: string;
  error?: string | null;
  /** PUBLISH_HANDOFF_SECRET is not set: no site can be asked. */
  notesOff: boolean;
}) {
  const errorOnCard = error && saved && cards.some((c) => c.key === saved);
  const open = cards.reduce((n, c) => n + (c.notes.ok ? c.notes.notes.filter((x) => !x.doneAt).length : 0), 0);
  return (
    <Frame owner={owner}>
      <div className={`${ui.head} ${styles.pageHead}`}>
        <h1 className={ui.title}>Notes</h1>
        <p className={ui.sub}>
          What clients said about their previews, by clicking a part of a page. <Link href="/admin" className={styles.quietAction}>← Hosted sites</Link>
        </p>
      </div>
      {error && !errorOnCard && <p className={styles.note} data-kind="alert" role="alert">{error}</p>}
      {notesOff && <div className={styles.quiet}>Notes are off until PUBLISH_HANDOFF_SECRET is set on publiSH.</div>}
      {cards.length === 0 ? (
        <div className={ui.empty}>
          <p>No previews on the board right now.</p>
          <p className={ui.help}>Notes are only on previews. A site shows here while the board has it as a preview.</p>
        </div>
      ) : (
        <section aria-labelledby="notes-previews" className={styles.group}>
          <h2 id="notes-previews" className={styles.groupTitle}>
            Previews <span className={styles.groupCount}>{cards.length}</span>
            {open > 0 && <span className={styles.address}>· {open} open {open === 1 ? 'note' : 'notes'}</span>}
          </h2>
          <ul className={styles.list}>
            {cards.map((c) => (
              <Card key={c.key} c={c} saved={saved === c.key && !error} did={did} error={saved === c.key ? error : null} />
            ))}
          </ul>
        </section>
      )}
    </Frame>
  );
}
