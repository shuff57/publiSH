// The owner board's Policies tab (publiSH's /admin/policies, slice 3 of docs/policy-picker-design.md): per hosted
// site, how its policy wording stands (asked over a signed call, lib/policy-lock.ts) and a lock to pick it for
// the site. Plain forms, no client script; the board's own look (OwnerAdmin.module.css), like the Marketing tab.
import type { OwnerSession } from '@/lib/publish-owner';
import type { LockState } from '@/lib/policy-lock';
import { POLICY_PACKS } from '@/lib/policy-packs';
import type { BusinessKind } from '@/lib/privacy-kinds';
import { Frame } from './OwnerAdmin';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './OwnerAdmin.module.css';

export interface PolicyLockCard {
  key: string;
  name: string;
  url: string;
  /** What the site said, or why it could not be asked. */
  state: { ok: true; state: LockState } | { ok: false; why: string };
}

const title = (k: BusinessKind) => POLICY_PACKS.find((p) => p.kind === k)?.title ?? k;

const DID: Record<string, string> = { locked: 'Locked.', unlocked: 'Lock lifted. The site’s own choice shows again.', same: 'Nothing changed.' };

function Card({ c, saved, did, error }: { c: PolicyLockCard; saved: boolean; did?: string; error?: string | null }) {
  const s = c.state.ok ? c.state.state : null;
  return (
    <li id={`pl-${c.key}`} className={styles.site} style={{ scrollMarginTop: 80 }}>
      <div className={styles.siteHead}>
        <div className={styles.siteId}>
          <span className={styles.siteName}>{c.name}</span>
          <a className={styles.address} href={c.url} target="_blank" rel="noreferrer">{c.url.replace(/^https:\/\//, '')}</a>
        </div>
        {s && <span className={styles.stage} data-tone={s.locked ? 'ok' : undefined}>{s.locked ? `Locked: ${title(s.locked)}` : 'Not locked'}</span>}
      </div>
      {saved && did && <p className={styles.note} data-kind="ok" role="status">✓ {DID[did] ?? 'Saved.'}</p>}
      {error && <p className={styles.note} data-kind="alert" role="alert">{error}</p>}
      {!s ? (
        <p className={styles.note} data-kind="warn">{c.state.ok ? '' : c.state.why}</p>
      ) : (
        <>
          <p className={ui.help}>
            {s.locked
              ? `It shows ${title(s.locked)} wording and its owner cannot change it. ${s.by === 'code' ? 'This lock is in the site’s code, so only a deploy lifts it.' : `Without the lock it would show ${title(s.underlying)}.`}`
              : `It shows ${title(s.shown)} wording, chosen by its owner or its Home template.`}
          </p>
          {s.by === 'code' ? null : (
            <form method="post" action="/api/publish/owner/policy-lock" className={styles.fields}>
              <input type="hidden" name="site" value={c.key} />
              <div className={ui.field}>
                <label htmlFor={`pl-kind-${c.key}`} className={ui.label}>Lock this site’s wording to</label>
                <select id={`pl-kind-${c.key}`} name="kind" className={ui.select} defaultValue={s.locked ?? ''}>
                  <option value="">No lock (its owner chooses)</option>
                  {POLICY_PACKS.map((p) => (
                    <option key={p.kind} value={p.kind}>{p.title}</option>
                  ))}
                </select>
              </div>
              <div className={styles.saveRow}>
                <button type="submit" className={ui.secondary} data-busy="Saving…">Save lock</button>
              </div>
            </form>
          )}
        </>
      )}
    </li>
  );
}

export default function PolicyLocksBoard({ owner, cards, saved, did, error, locksOff }: { owner: OwnerSession; cards: PolicyLockCard[]; saved?: string; did?: string; error?: string | null; locksOff: boolean }) {
  return (
    <Frame owner={owner}>
      <div className={`${ui.head} ${styles.pageHead}`}>
        <h1 className={ui.title}>Policies</h1>
        <p className={ui.sub}>Lock a site’s policy wording to one ready-made pack. A locked site’s owner sees the choice but cannot change or copy it; lifting the lock gives it back.</p>
      </div>
      {locksOff && <p className={styles.note} data-kind="warn" role="status">Locking is off: PUBLISH_REPORT_SECRET is not set on publiSH yet.</p>}
      {error && !saved && <p className={styles.note} data-kind="alert" role="alert">{error}</p>}
      {cards.length === 0 ? (
        <div className={ui.empty}><p>No hosted sites yet.</p></div>
      ) : (
        <ul className={styles.list}>
          {cards.map((c) => (
            <Card key={c.key} c={c} saved={saved === c.key} did={did} error={saved === c.key ? error : null} />
          ))}
        </ul>
      )}
    </Frame>
  );
}
