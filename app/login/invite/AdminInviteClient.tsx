'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';

const MIN = 10;

/** The invited admin's password form (app/api/auth/admin-invite). The token comes from the #fragment and is cleared from the address at once. */
export default function AdminInviteClient() {
  const [token, setToken] = useState('');
  const [email, setEmail] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  // Read once and kept: the address loses its #fragment at once, and an effect that runs again (React's development
  // check runs it twice) must still find the token.
  const read = useRef<string | null>(null);

  useEffect(() => {
    if (read.current === null) {
      read.current = /^#([0-9a-f]{64})$/.exec(window.location.hash)?.[1] ?? '';
      if (window.location.hash) window.history.replaceState(null, '', window.location.pathname);
    }
    const t = read.current;
    if (!t) {
      setError('This invite link isn’t complete. Open it from the email again.');
      return;
    }
    setToken(t);
    fetch('/api/auth/admin-invite', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: t }) })
      .then((r) => r.json() as Promise<{ ok?: boolean; email?: string; error?: string }>)
      .then((j) => (j.ok && j.email ? setEmail(j.email) : setError(j.error || 'This invite link has expired or was already used. Ask for a new one.')))
      .catch(() => setError('Couldn’t check the invite. Try again in a minute.'));
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    if (password.length < MIN) return setError(`The password needs at least ${MIN} characters.`);
    if (password !== confirm) return setError('The two passwords don’t match.');
    setBusy(true);
    try {
      const r = await fetch('/api/auth/admin-invite', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, password }) });
      const j = (await r.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!j.ok) throw new Error(j.error || 'That didn’t work. Try again.');
      setPassword('');
      setConfirm('');
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That didn’t work. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-shell">
      <div className="auth-card">
        <div className="auth-card-head">
          <h1 className="auth-card-title">Set your password</h1>
        </div>
        {done ? (
          <>
            <p role="status">You’re an admin now. Sign in with {email} and the password you just chose.</p>
            <Link href="/login" className="btn btn-full">Sign in</Link>
          </>
        ) : email ? (
          <form onSubmit={submit}>
            <p style={{ marginBottom: 16 }}>You were invited as <strong>{email}</strong>.</p>
            <div className="form-row--tight">
              <label htmlFor="password" className="form-label">Password</label>
              <input id="password" type="password" autoComplete="new-password" minLength={MIN} maxLength={128} required className="form-input" value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
            <div className="form-row--tight">
              <label htmlFor="confirm" className="form-label">Password again</label>
              <input id="confirm" type="password" autoComplete="new-password" minLength={MIN} maxLength={128} required className="form-input" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
            </div>
            {error && <p role="alert" className="form-error auth-error">{error}</p>}
            <button type="submit" className="btn btn-full" disabled={busy}>{busy ? 'Saving…' : 'Set my password'}</button>
          </form>
        ) : (
          <p role={error ? 'alert' : 'status'} className={error ? 'form-error auth-error' : undefined}>{error || 'Checking the invite…'}</p>
        )}
      </div>
    </div>
  );
}
