'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import Stars from '@/components/Stars';
import type { AdminEntry } from '@/lib/guest-book';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './ReviewRow.module.css';

/** One Guest Book entry in Admin → Reviews: reply publicly, or hide its words for breaking a rule. */
export default function ReviewRow({ entry, reasons }: { entry: AdminEntry; reasons: readonly string[] }) {
  const router = useRouter();
  const [reply, setReply] = useState(entry.makerReply ?? '');
  const [reason, setReason] = useState(reasons[0]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  async function send(body: object, done: string) {
    setBusy(true);
    setMsg(null);
    const res = await fetch(`/api/admin/reviews/${entry.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
    setBusy(false);
    if (res.ok && json.success) {
      setMsg({ tone: 'ok', text: done });
      router.refresh();
    } else setMsg({ tone: 'error', text: json.error || 'Could not save' });
  }

  return (
    <li className={styles.row} data-hidden={entry.hidden}>
      <div className={styles.meta}>
        <Stars value={entry.rating} size={15} />
        <strong>{entry.name}</strong>
        <Link href={`/admin/orders/${entry.orderId}`}>Order #{entry.orderId}</Link>
        <span>{entry.createdAt.slice(0, 10)}</span>
        {entry.quoteOk && <span className={`${ui.badge} ${ui.badgeCurrent}`}>May quote</span>}
        {entry.hidden && <span className={`${ui.badge} ${ui.badgeHidden}`}>Words hidden</span>}
      </div>
      {entry.comment && <p className={styles.comment}>{entry.comment}</p>}
      {entry.pieces.length > 0 && (
        <ul className={styles.pieces}>
          {entry.pieces.map((p) => (
            <li key={p.productId}>
              <Stars value={p.rating} size={12} /> <span>{p.name}</span>
              {p.comment && <em> &ldquo;{p.comment}&rdquo;</em>}
            </li>
          ))}
        </ul>
      )}
      {entry.hidden && <p className={ui.help}>Hidden for: {entry.hiddenReason}. The stars still count in the averages.</p>}

      <div className={ui.field}>
        <label htmlFor={`rr-${entry.id}`} className={ui.label}>Your public reply <span className={ui.optional}>optional</span></label>
        <textarea id={`rr-${entry.id}`} className={ui.textarea} rows={2} maxLength={1000} value={reply} onChange={(e) => setReply(e.target.value)} />
      </div>
      <div className={styles.actions}>
        <button type="button" className={ui.secondary} disabled={busy || reply.trim() === (entry.makerReply ?? '')} onClick={() => send({ reply }, reply.trim() ? 'Reply saved.' : 'Reply removed.')}>
          {entry.makerReply ? 'Update reply' : 'Post reply'}
        </button>
        {entry.hidden ? (
          <button type="button" className={ui.ghost} disabled={busy} onClick={() => send({ hidden: false }, 'Shown again.')}>Show the words again</button>
        ) : (
          <>
            <select className={ui.input} aria-label="Rule it breaks" value={reason} onChange={(e) => setReason(e.target.value)} style={{ width: 'auto', minHeight: 40 }}>
              {reasons.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
            <button
              type="button"
              className={ui.danger}
              disabled={busy}
              onClick={() => window.confirm(`Hide this review's words for "${reason}"? Only do this for a review that breaks the rules, never because the rating is low.`) && send({ hidden: true, reason }, 'Hidden.')}
            >
              Hide words
            </button>
          </>
        )}
        <span className={ui.saveStatus} data-tone={msg?.tone} role="status" aria-live="polite">{msg?.text}</span>
      </div>
    </li>
  );
}
