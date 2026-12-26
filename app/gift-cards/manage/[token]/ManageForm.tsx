'use client';

import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import styles from '@/app/checkout/checkout.module.css';

type Initial = { recipientName: string; recipientEmail: string; note: string; sendOn: string | null };

const addDays = (ymd: string, n: number) => {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

export default function ManageForm({ token, initial, scheduled, today, aheadDays, noteMax }: { token: string; initial: Initial; scheduled: boolean; today: string; aheadDays: number; noteMax: number }) {
  const id = useId();
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  async function post(body: object, done: string) {
    setBusy(true);
    setMsg(null);
    const res = await fetch(`/api/gift-cards/manage/${encodeURIComponent(token)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    const json = (await res?.json().catch(() => ({}))) as { success?: boolean; error?: string } | undefined;
    setBusy(false);
    if (json?.success) {
      setMsg({ tone: 'ok', text: done });
      router.refresh();
    } else setMsg({ tone: 'error', text: json?.error || 'That didn’t work. Please try again.' });
  }

  return (
    <form
      className={styles.form}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void post({ recipientName: v.recipientName, recipientEmail: v.recipientEmail, note: v.note, sendOn: v.sendOn }, 'Saved.');
      }}
    >
      <div className={styles.two}>
        <div className={styles.field}>
          <label className={styles.label} htmlFor={`${id}-rn`}>Their name</label>
          <input id={`${id}-rn`} className={styles.input} maxLength={60} value={v.recipientName} onChange={(e) => setV({ ...v, recipientName: e.target.value })} />
        </div>
        <div className={styles.field}>
          <label className={styles.label} htmlFor={`${id}-re`}>Their email</label>
          <input id={`${id}-re`} type="email" className={styles.input} value={v.recipientEmail} onChange={(e) => setV({ ...v, recipientEmail: e.target.value })} />
        </div>
      </div>
      <div className={styles.field}>
        <label className={styles.label} htmlFor={`${id}-note`}>A note <span className={styles.optional}>(optional)</span></label>
        <textarea id={`${id}-note`} className={`${styles.input} ${styles.textarea}`} maxLength={noteMax} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} />
      </div>
      {scheduled && (
        <div className={styles.field}>
          <label className={styles.label} htmlFor={`${id}-date`}>Send it on</label>
          <input id={`${id}-date`} type="date" className={styles.input} min={today} max={addDays(today, aheadDays)} value={v.sendOn ?? today} onChange={(e) => setV({ ...v, sendOn: e.target.value })} />
        </div>
      )}
      <button type="submit" className={`btn ${styles.pay}`} disabled={busy}>Save changes</button>
      <button type="button" className="btn" disabled={busy} onClick={() => void post({ sendNow: true }, 'Sent.')}>Send it now</button>
      {msg && <p className={msg.tone === 'error' ? styles.error : styles.codeOn} role="status">{msg.text}</p>}
    </form>
  );
}
