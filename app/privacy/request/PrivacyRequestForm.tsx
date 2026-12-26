'use client';

import { useState } from 'react';
import styles from './request.module.css';
import { emailWords } from '@/lib/form-help';
import { rateLimitedMessage } from '@/lib/rate-limit-message';

export default function PrivacyRequestForm() {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [throttled, setThrottled] = useState(false);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    const data = new FormData(e.currentTarget);
    const email = String(data.get('email') ?? '').trim();
    try {
      const res = await fetch('/api/privacy/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, type: String(data.get('type') ?? ''), details: String(data.get('details') ?? '') }),
      });
      if (res.status === 429) {
        setError(rateLimitedMessage(res.headers.get('Retry-After')));
        return;
      }
      const json = (await res.json()) as { success: boolean; error?: string; data?: { status?: string } };
      if (!json.success) setError(json.error ?? 'Something went wrong. Please try again.');
      else {
        setThrottled(json.data?.status === 'throttled');
        setSentTo(email);
      }
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  if (sentTo && throttled) {
    return (
      <p role="status" className={styles.success}>
        We already emailed a confirmation link for this address and request type within the last hour, so we
        did not send another. Use that email (check your spam folder); it works once and expires in 24 hours.
        If it does not arrive, come back after an hour and ask again.
      </p>
    );
  }

  if (sentTo) {
    return (
      <p role="status" className={styles.success}>
        If {sentTo} is correct, a confirmation link has been sent to it. Click the link to finish: nothing is
        done until you do, the link works once, and it expires in 24 hours (our daily cleanup then deletes
        what you typed here, so it can take up to about two days). We send at most one link per hour for each
        address and request type, so if you asked less than an hour ago, use that email (check your spam
        folder) or come back after an hour to ask again. Asking again after that hour sends a new link and the older link stops working.
      </p>
    );
  }

  return (
    <form className={styles.form} onSubmit={handleSubmit}>
      <div>
        <label htmlFor="pr-email" className="form-label">The email address you used with us</label>
        <input id="pr-email" {...emailWords} type="email" name="email" required autoComplete="email" maxLength={254} className="form-input" />
      </div>

      <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="form-label">What do you want?</legend>
        <label className={styles.choice}>
          <input type="radio" name="type" value="export" defaultChecked /> A copy of my data
        </label>
        <label className={styles.choice}>
          <input type="radio" name="type" value="delete" /> Delete my data
        </label>
      </fieldset>

      <div>
        <label htmlFor="pr-details" className="form-label">Anything we should know <span className={styles.soft}>(you can leave this empty)</span></label>
        <textarea id="pr-details" name="details" rows={4} maxLength={1000} className="form-input form-textarea--resize-y" />
      </div>

      {error && <p role="alert" className="form-error">{error}</p>}

      <button type="submit" className={`btn ${styles.submit}`} disabled={submitting} data-working={submitting ? '' : undefined}>
        {submitting ? 'Sending…' : 'Email me a confirmation link'}
      </button>
    </form>
  );
}
