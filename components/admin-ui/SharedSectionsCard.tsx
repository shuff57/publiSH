'use client';

import Choices from './Choices';

import { useState } from 'react';
import { PencilSimple, Trash } from '@phosphor-icons/react';
import { SHARED_NAME_MAX } from '@/lib/builder/shared';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './SiteFactsCard.module.css';

export interface SharedRowView {
  id: string;
  name: string;
  /** The kind of section, in words ("Text"). */
  kind: string;
  hasDraft: boolean;
  live: string[];
  draft: string[];
}

const list = (names: string[]) => (names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

/**
 * Admin → Pages: the site's shared sections (lib/builder/shared.ts), where each one shows, and rename or
 * delete. They are made and changed in the page editor ("Share this section").
 */
export default function SharedSectionsCard({ items: start }: { items: SharedRowView[] }) {
  const [items, setItems] = useState(start);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [msg, setMsg] = useState<{ tone: 'error' | 'ok' | 'info'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function send(id: string, method: 'PATCH' | 'DELETE', body?: unknown) {
    setBusy(true);
    const res = await fetch(`/api/admin/shared/${id}`, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: { name?: string } };
    setBusy(false);
    if (!res.ok || !json.success) throw new Error(json.error || 'Could not save');
    return json.data ?? {};
  }

  return (
    <section className={ui.section} aria-labelledby="sh-title">
      <h2 id="sh-title" className={ui.sectionTitle}>Shared sections</h2>
      <p className={ui.sectionHelp}>
        Sections kept once and shown on many pages. Make one in the page editor with <strong>Share this section</strong>, add it to other pages from Add,
        and change it on any of them. Its own Publish changes every page at once.
      </p>
      {items.length === 0 ? (
        <p className={ui.help}>None yet.</p>
      ) : (
        <Choices as="ul" noun="shared sections" className={ui.rows} labels={items.map(item => item.name)}>
          {items.map((it) => (
            <li key={it.id} className={ui.row}>
              {renaming?.id === it.id ? (
                <form
                  className={styles.renameRow}
                  onSubmit={async (e) => {
                    e.preventDefault();
                    try {
                      const r = await send(it.id, 'PATCH', { name: renaming.name });
                      setItems((x) => x.map((y) => (y.id === it.id ? { ...y, name: r.name ?? renaming.name } : y)));
                      setRenaming(null);
                      setMsg({ tone: 'ok', text: 'Renamed.' });
                    } catch (err) {
                      setMsg({ tone: 'error', text: (err as Error).message });
                    }
                  }}
                >
                  <label htmlFor={`sh-name-${it.id}`} className={ui.label}>New name</label>
                  <input id={`sh-name-${it.id}`} className={ui.input} autoFocus maxLength={SHARED_NAME_MAX} value={renaming.name} onChange={(e) => setRenaming({ id: it.id, name: e.target.value })} />
                  <div className={styles.confirmButtons}>
                    <button type="button" className={ui.ghost} onClick={() => setRenaming(null)}>Cancel</button>
                    <button type="submit" className={ui.primary} disabled={busy || !renaming.name.trim()}>Save name</button>
                  </div>
                </form>
              ) : (
                <>
                  <span className={ui.rowText}>
                    <span className={ui.rowName}>{it.name}</span>
                    <span className={ui.rowMeta}>
                      {it.kind}. {it.live.length ? `On ${list(it.live)}.` : 'Not on a published page yet.'}
                      {it.draft.length > 0 && ` In the draft of ${list(it.draft)}.`}
                      {it.hasDraft && ' Has changes not published.'}
                    </span>
                  </span>
                  <span className={styles.rowActions}>
                    <button type="button" className={ui.iconBtn} aria-label={`Rename ${it.name}`} title="Rename" onClick={() => setRenaming({ id: it.id, name: it.name })}>
                      <PencilSimple size={15} />
                    </button>
                    <button
                      type="button"
                      className={ui.iconBtn}
                      aria-label={`Delete ${it.name}`}
                      title="Delete"
                      disabled={busy}
                      onClick={async () => {
                        const used = [...it.live, ...it.draft];
                        const ask = used.length
                          ? `Delete “${it.name}”? ${list(used)} keep${used.length === 1 ? 's' : ''} a copy of ${used.length === 1 ? 'its' : 'their'} own, which no longer changes with the others.`
                          : `Delete “${it.name}”? No page uses it.`;
                        if (!window.confirm(ask)) return;
                        try {
                          await send(it.id, 'DELETE');
                          setItems((x) => x.filter((y) => y.id !== it.id));
                          setMsg({ tone: 'ok', text: `“${it.name}” deleted.` });
                        } catch (err) {
                          setMsg({ tone: 'error', text: (err as Error).message });
                        }
                      }}
                    >
                      <Trash size={15} />
                    </button>
                  </span>
                </>
              )}
            </li>
          ))}
        </Choices>
      )}
      <span className={ui.saveStatus} data-tone={msg?.tone} role="status" aria-live="polite">{msg?.text}</span>
    </section>
  );
}
