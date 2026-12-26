'use client';

import { useState } from 'react';
import styles from './BackInStock.module.css';

// "Email me when it's back", for a sold-out piece on a drop store's product page (POST /api/pieces/[id]/notify,
// lib/stock-notifications.ts). Render it only for a sold-out piece.
export default function BackInStock({ slug, productId }: { slug: string; productId: number }) {
  const [email, setEmail] = useState('');
  const [website, setWebsite] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const id = `restock-${slug}`;

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/pieces/${productId}/notify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, website }),
      });
      const json = (await res.json()) as { success: boolean; error?: string };
      if (json.success) setDone(true);
      else setError(json.error ?? 'Something went wrong. Please try again.');
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  if (done) {
    return (
      <p className={styles.done} role="status">
        Check your inbox and click the confirmation link, then we&apos;ll email you once when it&apos;s back. If you already
        asked, you’re still on the list.
      </p>
    );
  }

  return (
    <form className={styles.form} onSubmit={handleSubmit}>
      <label htmlFor={id} className="form-label">
        Email me when it&apos;s back
      </label>
      <div className={styles.row}>
        <input
          id={id}
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@email.com"
          className={`form-input ${styles.input}`}
          aria-describedby={`${id}-hint`}
        />
        <button type="submit" className="btn-outline" disabled={submitting}>
          {submitting ? 'Saving…' : 'Notify me'}
        </button>
      </div>
      {/* People never see this; a bot that fills it in is ignored. */}
      <input type="text" name="website" value={website} onChange={(e) => setWebsite(e.target.value)} tabIndex={-1} autoComplete="off" aria-hidden="true" className={styles.trap} />
      <p id={`${id}-hint`} className={styles.hint}>We&apos;ll email you once when this is back in stock. No marketing.</p>
      {error && <p className="form-error" role="alert">{error}</p>}
    </form>
  );
}
