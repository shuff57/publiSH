'use client';

import { useState } from 'react';
import { rateLimitedMessage } from '@/lib/rate-limit-message';
import styles from '../[token]/review.module.css';

/**
 * The one button on a "Don't ask me again" page: posts the opt-out to `action` (app/api/review/[token]/stop for an order's
 * link, app/api/review/stop/[sig] for a Google review email's, app/api/contact/stop/[sig] for a contact form auto-reply's).
 * `label` is the button's words; `done` the line shown once it is saved.
 */
export default function StopButton({
  action,
  label = 'Don’t ask me again',
  done: doneLine = 'We won’t ask you for a review again.',
}: {
  action: string;
  label?: string;
  done?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  async function stop() {
    setBusy(true);
    setError('');
    const res = await fetch(action, { method: 'POST' }).catch(() => null);
    setBusy(false);
    if (!res) return setError('Could not reach the site. Please try again.');
    if (res.status === 429) return setError(rateLimitedMessage(res.headers.get('Retry-After')));
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
    if (res.ok && json.success) setDone(true);
    else setError(json.error || 'Could not save that. Please try again.');
  }

  if (done)
    return (
      <div className={styles.done} role="status">
        <p className={styles.doneTitle}>Done</p>
        <p className={styles.fine}>{doneLine}</p>
      </div>
    );
  return (
    <div className={styles.form}>
      <div>
        <button type="button" className="btn" onClick={stop} disabled={busy}>
          {busy ? 'Saving…' : label}
        </button>
      </div>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
