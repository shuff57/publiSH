'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import type { ShopStatus } from '@/lib/go-live';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './GoLiveCard.module.css';

/** Admin → Settings: take the shop live or offline, and the message shown while it is offline. */
export default function GoLiveCard({ status, problems }: { status: ShopStatus; problems: string[] }) {
  const router = useRouter();
  const [message, setMessage] = useState(status.offlineMessage);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'error' | 'ok'; text: string } | null>(null);
  const blocked = !status.live && problems.length > 0;

  async function send(body: { live?: boolean; offlineMessage?: string }, done: string) {
    setBusy(true);
    setMsg(null);
    const res = await fetch('/api/admin/live', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
    setBusy(false);
    if (res.ok && json.success) {
      setMsg({ tone: 'ok', text: done });
      router.refresh();
    } else {
      setMsg({ tone: 'error', text: json.error || 'Could not save' });
    }
  }

  function toggle() {
    const goingLive = !status.live;
    const question = goingLive
      ? 'Open the shop? Everyone will be able to see the menu and buy.'
      : 'Take the shop offline? Visitors will see your offline message and checkout stops. You can still use the admin.';
    if (!window.confirm(question)) return;
    send({ live: goingLive, offlineMessage: message }, goingLive ? 'The shop is live.' : 'The shop is offline.');
  }

  return (
    <section className={`${ui.section} ${styles.card}`} data-live={status.live} aria-labelledby="gl-title">
      <div className={styles.head}>
        <span className={styles.dot} aria-hidden="true" />
        <h2 id="gl-title" className={ui.sectionTitle}>{status.live ? 'Your shop is live' : 'Your shop is offline'}</h2>
      </div>
      <p className={ui.sectionHelp}>
        {status.live
          ? 'Anyone can see the menu and place orders.'
          : 'Visitors see the message below and can still request a custom print. You can use the admin and see the whole shop while signed in.'}
      </p>

      <div className={ui.field}>
        <label htmlFor="gl-msg" className={ui.label}>Message while offline</label>
        <textarea id="gl-msg" className={ui.textarea} value={message} maxLength={300} onChange={(e) => setMessage(e.target.value)} />
        {message.trim() !== status.offlineMessage && (
          <div>
            <button type="button" className={ui.secondary} disabled={busy || !message.trim()} onClick={() => send({ offlineMessage: message }, 'Message saved.')}>
              Save message
            </button>
          </div>
        )}
      </div>

      {blocked && (
        <div className={styles.blocked} role="note">
          <strong>Not ready to go live yet:</strong>
          <ul>{problems.map((p) => <li key={p}>{p}</li>)}</ul>
        </div>
      )}

      <div className={styles.actions}>
        <button type="button" className={status.live ? ui.danger : ui.primary} disabled={busy || blocked} onClick={toggle}>
          {status.live ? 'Take the shop offline' : 'Go live'}
        </button>
        <span className={ui.saveStatus} data-tone={msg?.tone} role="status" aria-live="polite">{msg?.text}</span>
      </div>
      <p className={ui.help}>Changes reach every visitor within about a minute.</p>
    </section>
  );
}
