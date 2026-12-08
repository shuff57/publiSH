'use client';

import { useState } from 'react';
import { signOut } from 'next-auth/react';
import styles from './DeleteAccountForm.module.css';

export default function DeleteAccountForm({ email }: { email: string }) {
  const [open, setOpen] = useState(false);
  const [confirmEmail, setConfirmEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/account/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmEmail }),
      });
      const json = (await res.json().catch(() => null)) as { success?: boolean; error?: string } | null;
      if (!res.ok || !json?.success) {
        setError(json?.error ?? 'Something went wrong. Please try again.');
        setBusy(false);
        return;
      }
      await signOut({ callbackUrl: '/' });
    } catch {
      setError('Something went wrong. Please try again.');
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button type="button" className={styles.danger} onClick={() => setOpen(true)}>
        Delete my account
      </button>
    );
  }

  return (
    <form onSubmit={onSubmit} className={styles.form}>
      <p className={styles.warn}>
        This permanently deletes your login, restock
        sign-ups made with your account email and reviews. Order records are kept for about 7 years for tax purposes: your name
        and email are removed, but the shipping address you typed at checkout stays on recent orders until 30 days after their last update.
        This can&rsquo;t be undone. Your LeftHandDev account is not deleted: it is your login for every Left Hand Dev
        app, and you manage it at lefthanddev.com.
      </p>
      <label className={styles.label}>
        Type <strong>{email}</strong> to confirm
        <input
          type="email"
          value={confirmEmail}
          onChange={(e) => setConfirmEmail(e.target.value)}
          autoComplete="off"
          required
          className={styles.input}
        />
      </label>
      {error && <p role="alert" className={styles.error}>{error}</p>}
      <div className={styles.row}>
        <button type="submit" className={styles.danger} disabled={busy}>
          {busy ? 'Deleting…' : 'Permanently delete my account'}
        </button>
        <button type="button" className="btn" onClick={() => setOpen(false)} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}
