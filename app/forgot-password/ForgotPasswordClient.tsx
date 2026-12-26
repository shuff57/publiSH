'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { rateLimitedMessage } from '@/lib/rate-limit-message';
import { PASSWORD_RESET_EXPIRY_MINUTES } from '@/lib/auth/constants';

export default function ForgotPasswordClient() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await fetch('/api/auth/password/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      if (res.ok) {
        setSent(true);
      } else if (res.status === 403) {
        setError('Passwords on this site have ended. Sign in with LeftHandDev.');
      } else if (res.status === 429) {
        setError(rateLimitedMessage(res.headers.get('Retry-After')));
      } else {
        setError('Could not send reset email. Please try again.');
      }
    } catch {
      setError('Could not send reset email. Please check your connection and try again.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="auth-shell">
      <div className="auth-card">
        <div className="auth-card-head">
          <h1 className="auth-card-title">Reset your password</h1>
        </div>

        {sent ? (
          <p className="auth-message" role="status">
            If an account exists for that email, a reset link has been sent. The link
            expires in {PASSWORD_RESET_EXPIRY_MINUTES} minutes.
          </p>
        ) : (
          <form onSubmit={handleSubmit}>
            <p className="auth-intro">
              Enter your email and we&apos;ll send you a link to reset your password.
            </p>

            <div className="form-row--tight">
              <label htmlFor="email" className="form-label">Email</label>
              <input
                id="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
                className="form-input"
              />
            </div>

            {error && <p className="form-error auth-error" role="alert">{error}</p>}

            <button
              type="submit"
              disabled={loading}
              className="btn btn-full"
              data-track="forgot_password_submit"
            >
              {loading ? 'Sending…' : 'Send Reset Link'}
            </button>
          </form>
        )}

        <div className="auth-foot auth-foot--center">
          <Link href="/login">Back to sign in</Link>
        </div>
      </div>
    </div>
  );
}
