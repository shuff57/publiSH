'use client';

import Choices from './Choices';

import { Picker } from '@/components/admin-ui/Tasks';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, Plus, Trash } from '@phosphor-icons/react';
import type { RedirectRow } from '@/lib/redirects';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './RedirectsCard.module.css';

interface Props {
  rows: RedirectRow[];
  /** The pages a moved address can go to: the site's own and the owner's (href + name). */
  targets: { href: string; label: string }[];
  /** False while the site's database doesn't have the table yet (nothing can be added). */
  ready: boolean;
}

const WHY: Record<RedirectRow['source'], string> = { move: 'Page moved', gone: 'Page taken off', owner: 'Added by you' };

function day(iso: string): string {
  const d = new Date(iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

/**
 * Admin → Pages → Moved addresses (lib/redirects.ts): old addresses that send visitors to a page here.
 * Moves are added by themselves; the owner can add addresses from a site they had before, and remove any.
 */
export default function RedirectsCard({ rows, targets, ready }: Props) {
  const router = useRouter();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState(targets[0]?.href ?? '/');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  async function call(method: 'POST' | 'DELETE', body: unknown): Promise<string | null> {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch('/api/admin/redirects', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: { from?: string } };
      if (!res.ok || !json.success) {
        setMsg({ tone: 'error', text: json.error || 'Could not save' });
        return null;
      }
      router.refresh();
      return json.data?.from ?? '';
    } finally {
      setBusy(false);
    }
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const saved = await call('POST', { from, to });
    if (saved === null) return;
    setFrom('');
    setMsg({ tone: 'ok', text: `${saved} now sends visitors on.` });
  }

  const label = (r: RedirectRow) => {
    if (r.toPath !== null) return targets.find((t) => t.href === r.toPath)?.label ?? r.toPath;
    return r.toTitle ? `${r.toTitle} (/${r.toSlug})` : 'a deleted page';
  };

  return (
    <section className={ui.section} aria-labelledby="moved-title">
      <h2 id="moved-title" className={ui.sectionTitle}>Moved addresses</h2>
      <p className={ui.sectionHelp}>
        When a page gets a new address, the old one sends visitors to it, so saved links and search results keep working. You can also add
        addresses from a site you had before, so its links land on the right page here.
      </p>
      {rows.length > 0 && (
        <Choices as="ul" noun="addresses" className={ui.rows} labels={rows.map(row => row.from + " " + (row.toTitle ?? ""))}>
          {rows.map((r) => {
            const note = r.shadowedBy
              ? `Not used: your page “${r.shadowedBy}” is at this address now.`
              : r.toKey !== null && !r.toLive
                ? r.toTitle
                  ? `Shows “Page not found” while “${r.toTitle}” is off the site.`
                  : 'Shows “Page not found”.'
                : '';
            return (
              <li key={r.from} className={ui.row}>
                <span className={`${ui.rowText} ${styles.grow}`}>
                  <span className={`${ui.rowName} ${styles.path}`}>
                    {r.from} <ArrowRight size={13} aria-label="goes to" /> {label(r)}
                  </span>
                  <span className={ui.rowMeta}>
                    {WHY[r.source]}
                    {day(r.createdAt) ? `, ${day(r.createdAt)}` : ''}
                    {note ? `. ${note}` : ''}
                  </span>
                </span>
                <button
                  type="button"
                  className={ui.iconBtn}
                  disabled={busy}
                  aria-label={`Remove ${r.from}`}
                  title="Remove"
                  onClick={async () => {
                    if (!window.confirm(`Remove ${r.from}? Visitors who use it will see “Page not found”.`)) return;
                    if ((await call('DELETE', { from: r.from })) !== null) setMsg({ tone: 'ok', text: `${r.from} removed.` });
                  }}
                >
                  <Trash size={16} aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </Choices>
      )}
      {ready ? (
        <form className={styles.add} onSubmit={add} noValidate>
          <div className={ui.field}>
            <label htmlFor="mv-from" className={ui.label}>Old address</label>
            <input
              id="mv-from"
              className={ui.input}
              value={from}
              placeholder="/about-us"
              maxLength={600}
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setFrom(e.target.value)}
            />
          </div>
          <div className={ui.field}>
            <Picker label="Send visitors to" value={to} onChange={setTo}
              options={targets.map(t => ({ value: t.href, label: t.label }))} />
          </div>
          <button type="submit" className={ui.secondary} disabled={busy || !from.trim()}>
            <Plus size={14} aria-hidden="true" /> Add
          </button>
          <p className={`${ui.help} ${styles.wide}`}>Type the part after the site name, like /about-us, or paste a whole link to the old page.</p>
        </form>
      ) : (
        <p className={ui.help}>Moved addresses will be ready after the next site update.</p>
      )}
      {msg && <p className={ui.saveStatus} data-tone={msg.tone} role="status">{msg.text}</p>}
    </section>
  );
}
