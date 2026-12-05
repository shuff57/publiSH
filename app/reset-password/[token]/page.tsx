'use client';

import { useState, type FormEvent, use } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';

export default function ResetPasswordPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = use(params);
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');

    if (password.length < 8) {
      setError('Password must be at least 8 characters');
      return;
    }
    if (password !== confirm) {
      setError('Passwords do not match');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch('/api/auth/password/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, password }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(data.error || 'Reset failed');
        setLoading(false);
        return;
      }
      router.push('/login?reset=1');
    } catch {
      setError('Something went wrong. Please try again.');
      setLoading(false);
    }
  }

  return (
    <div className="auth-shell">
      <div className="auth-card">
        <div className="auth-card-head">
          <h1 className="auth-card-title">New Password</h1>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="form-row--tight">
            <label htmlFor="password" className="form-label">New Password</label>
            <input
              id="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={8}
              maxLength={128}
              autoComplete="new-password"
              className="form-input"
            />
          </div>

          <div className="form-row--tight">
            <label htmlFor="confirm" className="form-label">Confirm Password</label>
            <input
              id="confirm"
              type="password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              required
              minLength={8}
              maxLength={128}
              autoComplete="new-password"
              className="form-input"
            />
          </div>

          {error && <p role="alert" className="form-error auth-error">{error}</p>}

          <button
            type="submit"
            disabled={loading}
            className="btn btn-full"
            data-track="reset_password_submit"
          >
            {loading ? 'Saving…' : 'Save Password'}
          </button>
        </form>

        <div className="auth-foot auth-foot--center">
          <Link href="/login">Back to sign in</Link>
        </div>
      </div>
    </div>
  );
}
