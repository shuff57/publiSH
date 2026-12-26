// The owner board's Collab tab (publiSH's /admin/collab, lib/collab.ts): posts a maker reported, each hidden until
// the owner restores or deletes it (with its photo, and who reported it, each with a Block), and the makers blocked
// from the board. Kept on its own page, reached from the
// Makers tab, so OwnerAdmin.tsx is untouched. Plain forms, no client script; the board's own look.
import Link from 'next/link';
import type { OwnerSession } from '@/lib/publish-owner';
import type { BlockedMaker, ReportedPost } from '@/lib/collab';
import { craftOf, makerPath } from '@/lib/market-crafts';
import { Frame } from './OwnerAdmin';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './OwnerAdmin.module.css';

const DID: Record<string, string> = {
  restore: 'Restored. The post is back on the board.',
  delete: 'Deleted, with its photo.',
  block: 'Blocked. Their posts are hidden and they can’t post or reply. Their directory listing is unchanged.',
  unblock: 'Unblocked. They can use the board again, and their posts show again.',
};

const ACTION = '/api/publish/owner/collab';
const PHOTO = '/api/makers/collab/photo';

function Act({ action, id, label, primary }: { action: string; id: number; label: string; primary?: boolean }) {
  return (
    <form method="post" action={ACTION} style={{ minWidth: 0, maxWidth: '100%' }}>
      <input type="hidden" name="action" value={action} />
      <input type="hidden" name="id" value={id} />
      {/* Wraps: "Block <a 40-character name> from the board" is wider than a phone. */}
      <button type="submit" className={primary ? ui.primary : ui.secondary} style={{ whiteSpace: 'normal', maxWidth: '100%', textAlign: 'center', paddingBlock: 8 }}>
        {label}
      </button>
    </form>
  );
}

function Reported({ p }: { p: ReportedPost }) {
  return (
    <li id={`post-${p.id}`} className={styles.site} data-tone="warn" style={{ scrollMarginTop: 80 }}>
      <div className={styles.siteHead}>
        <div className={styles.siteId} style={{ minWidth: 0 }}>
          <span className={styles.siteName} style={{ overflowWrap: 'anywhere' }}>{p.title}</span>
          <span className={styles.address}>
            by <a href={makerPath(p.makerSlug)} target="_blank" rel="noreferrer">{p.makerName} ↗</a> · {p.crafts.map((c) => craftOf(c)?.label ?? c).join(', ')}
          </span>
        </div>
        <span className={styles.stage} data-tone="warn">
          {p.reports} {p.reports === 1 ? 'report' : 'reports'}
        </span>
      </div>
      {p.body && <p style={{ margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{p.body}</p>}
      {p.hasPhoto && (
        // The post's photo, served to the owner by the board's gated route (private, never cached).
        <a href={`${PHOTO}/${p.id}`} target="_blank" rel="noreferrer" title="Open the photo full size" style={{ display: 'block', width: 'fit-content', maxWidth: '100%' }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- a private photo, served only to the signed-in owner, never cached */}
          <img
            src={`${PHOTO}/${p.id}`}
            alt={`The photo on “${p.title}”`}
            loading="lazy"
            decoding="async"
            style={{ display: 'block', maxWidth: 'min(100%, 320px)', maxHeight: 240, height: 'auto', objectFit: 'contain', borderRadius: 6, border: '1px solid var(--border)', background: 'var(--surface)' }}
          />
        </a>
      )}
      <p className={styles.address}>
        Posted {p.createdAt.slice(0, 10)} · hidden since {p.reportedAt?.slice(0, 10)}
        {p.posterBlocked && ' · maker blocked'}
      </p>
      {p.reporters.length > 0 && (
        <div>
          <p className={styles.address} style={{ margin: '0 0 6px' }}>Reported by</p>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 6 }}>
            {p.reporters.map((r) => (
              <li key={r.id} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, minWidth: 0 }}>
                <a href={makerPath(r.slug)} target="_blank" rel="noreferrer" style={{ overflowWrap: 'anywhere' }}>{r.name} ↗</a>
                {r.blocked ? <span className={styles.address}>blocked</span> : <Act action="block" id={r.id} label={`Block ${r.name.slice(0, 40)}`} />}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className={styles.actions}>
        <span style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <Act action="restore" id={p.id} label="Restore" primary />
          <Act action="delete" id={p.id} label="Delete" />
        </span>
        {!p.posterBlocked && <Act action="block" id={p.makerId} label={`Block ${p.makerName.slice(0, 40)} from the board`} />}
      </div>
    </li>
  );
}

export default function CollabBoard({ owner, reported, blocked, blockable = [], total, did, error }: { owner: OwnerSession; reported: ReportedPost[] | null; blocked: BlockedMaker[] | null; blockable?: { id: number; name: string }[]; total: number; did?: string; error?: boolean }) {
  return (
    <Frame owner={owner}>
      <div className={`${ui.head} ${styles.pageHead}`}>
        <h1 className={ui.title}>Collab</h1>
        <p className={ui.sub}>
          The makers’ collab board. A reported post is hidden until you restore or delete it. {total} {total === 1 ? 'post' : 'posts'} on the board in all.{' '}
          <Link href="/admin/makers" className={styles.quietAction}>← Makers</Link>
        </p>
      </div>
      {did && DID[did] && <p className={styles.note} data-kind="ok" role="status">✓ {DID[did]}</p>}
      {error && <p className={styles.note} data-kind="alert" role="alert">That couldn’t be done just now, and nothing changed. Try again.</p>}
      {reported === null || blocked === null ? (
        <p className={styles.note} data-kind="warn">The board couldn’t be read. Its tables come with migration 0094.</p>
      ) : (
        <>
          <section aria-labelledby="collab-reported" className={styles.group}>
            <h2 id="collab-reported" className={styles.groupTitle}>
              Reported <span className={styles.groupCount}>{reported.length}</span>
            </h2>
            {reported.length === 0 ? (
              <div className={ui.empty}>
                <p>Nothing reported.</p>
                <p className={ui.help}>When a maker reports a post, it’s hidden from the board and shows here.</p>
              </div>
            ) : (
              <ul className={styles.list}>
                {reported.map((p) => (
                  <Reported key={p.id} p={p} />
                ))}
              </ul>
            )}
          </section>
          <section aria-labelledby="collab-blocked" className={styles.group}>
            <h2 id="collab-blocked" className={styles.groupTitle}>
              Blocked from the board <span className={styles.groupCount}>{blocked.length}</span>
            </h2>
            {blockable.length > 0 && (
              // Replies go by email and can't be reported here: a maker who sends abusive replies is blocked by name.
              <form method="post" action={ACTION} style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'end', marginBottom: 12 }}>
                <input type="hidden" name="action" value="block" />
                <label style={{ display: 'grid', gap: 4, minWidth: 0, flex: '1 1 220px' }}>
                  <span className={ui.help}>Block a maker (for example, one whose replies someone forwarded to you)</span>
                  <select name="id" required defaultValue="" style={{ minHeight: 40, maxWidth: '100%' }}>
                    <option value="" disabled>Pick a maker…</option>
                    {blockable.map((m) => (
                      <option key={m.id} value={m.id}>{m.name}</option>
                    ))}
                  </select>
                </label>
                <button type="submit" className={ui.secondary}>Block from the board</button>
              </form>
            )}
            {blocked.length === 0 ? (
              <div className={ui.empty}>
                <p>No one is blocked.</p>
              </div>
            ) : (
              <ul className={styles.list}>
                {blocked.map((m) => (
                  <li key={m.id} className={styles.site}>
                    <div className={styles.siteHead}>
                      <div className={styles.siteId}>
                        <span className={styles.siteName}>{m.name}</span>
                        <span className={styles.address}>
                          Blocked {m.blockedAt.slice(0, 10)} · {m.posts} hidden {m.posts === 1 ? 'post' : 'posts'}
                        </span>
                      </div>
                      <Act action="unblock" id={m.id} label="Unblock" />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </Frame>
  );
}
