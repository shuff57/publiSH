'use client';

import { useState, FormEvent } from 'react';
import Link from 'next/link';
import styles from './AccountClaimCard.module.css';

interface Props {
  token: string;
  email: string;
  name: string | null;
}

export default function AccountClaimCard({ token, email, name }: Props) {
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');

    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/password/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, password }),
      });
      const data = (await res.json()) as { success?: boolean; error?: string };
      if (!res.ok || !data.success) {
        throw new Error(data.error ?? 'Could not create your account.');
      }
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create your account.');
    } finally {
      setSubmitting(false);
    }
  }

  if (done) {
    return (
      <div className={styles.card}>
        <p role="status" className={styles.successLabel}>Account created</p>
        <h2 className={styles.cardHeading}>
          You&apos;re all set{name ? `, ${name.split(' ')[0]}` : ''}.
        </h2>
        <p className={styles.cardBodyDone}>
          Sign in next time to see your orders in your account.
        </p>
        <Link
          href={`/login?callbackUrl=${encodeURIComponent('/account')}`}
          className="btn"
        >
          Sign In
        </Link>
      </div>
    );
  }

  return (
    <div className={styles.card}>
      <h2 className={styles.cardHeading}>Save your info for next time</h2>
      <p className={styles.cardBody}>
        Set a password for <strong className={styles.cardBodyEmail}>{email}</strong> to see
        what you&apos;ve bought in your account.
      </p>

      <form onSubmit={onSubmit}>
        <div className="form-row--tight">
          <label htmlFor="claim-password" className="form-label">
            New password
          </label>
          <input
            id="claim-password"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={8}
            className={`form-input ${styles.passwordInput}`}
            placeholder="At least 8 characters"
          />
        </div>

        {error && <p role="alert" className="form-error">{error}</p>}

        <button type="submit" disabled={submitting} className="btn" data-track="account_claim_submit">
          {submitting ? 'Saving…' : 'Create Account'}
        </button>
      </form>
    </div>
  );
}
