'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import type { BusinessKind } from '@/lib/privacy-kinds';
import type { PolicyPack } from '@/lib/policy-packs';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './PolicyPicker.module.css';

/** The packs as cards (Admin → Policies): what each suits, read it first, use it, follow the template. */
export default function PolicyPicker({
  packs,
  current,
  pinned,
  locked,
  templateTitle,
  readable,
}: {
  packs: PolicyPack[];
  current: BusinessKind;
  pinned: boolean;
  /** The platform owner locked the choice: the cards only show. */
  locked: boolean;
  /** The pack the last published Home template would give: the "Follow my template" button names it. */
  templateTitle: string;
  /** The public pages that read differently by pack, as links to each pack's preview. */
  readable: { path: string; label: string }[];
}) {
  const router = useRouter();
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  async function send(body: { action: 'use'; kind: BusinessKind } | { action: 'follow' }, done: string) {
    setBusy(true);
    setStatus('');
    const res = await fetch('/api/admin/policies', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
    setBusy(false);
    if (!res.ok || !json.success) return setStatus(json.error || 'That did not work. Try again.');
    setStatus(done);
    router.refresh();
  }

  return (
    <>
      <p className={styles.status} role="status" aria-live="polite">{status}</p>
      <ul className={styles.list}>
        {packs.map((p) => {
          const isCurrent = p.kind === current;
          return (
            <li key={p.kind} className={styles.card} data-current={isCurrent || undefined}>
              <div className={styles.head}>
                <h3 className={styles.title}>{p.title}</h3>
                {isCurrent && <span className={`${ui.badge} ${ui.badgeCurrent}`}>In use</span>}
              </div>
              <p className={styles.suits}>{p.suits}</p>
              <p className={styles.meta}>{p.differs}</p>
              <p className={styles.meta}>Wording last changed {p.updated}.</p>
              {p.note && <p className={styles.note}>{p.note}</p>}
              <div className={styles.actions}>
                {readable.map((r) => (
                  <a key={r.path} className={ui.ghost} href={`${r.path}?pack=${p.kind}`} target="_blank" rel="noopener noreferrer">
                    Read the {r.label}<span className={styles.sr}> ({p.title}, opens in a new tab)</span>
                  </a>
                ))}
                {!locked && (
                  <button
                    type="button"
                    className={ui.secondary}
                    disabled={busy || (isCurrent && pinned)}
                    onClick={() => send({ action: 'use', kind: p.kind }, `Now using ${p.title}.`)}
                  >
                    {isCurrent && pinned ? 'Your pick' : 'Use this one'}
                    <span className={styles.sr}> ({p.title})</span>
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {!locked && pinned && (
        <p className={styles.follow}>
          <button type="button" className={ui.ghost} disabled={busy} onClick={() => send({ action: 'follow' }, 'Now following your Home template.')}>
            Follow my Home template again ({templateTitle})
          </button>
        </p>
      )}
    </>
  );
}
