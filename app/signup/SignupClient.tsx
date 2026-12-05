'use client';

import { signIn, getProviders } from 'next-auth/react';
import { useState, useEffect, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';

export default function SignupPage() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  // Same gate as login — only show Google when the provider is registered.
  const [googleEnabled, setGoogleEnabled] = useState(false);
  useEffect(() => {
    getProviders().then((p) => setGoogleEnabled(Boolean(p?.google))).catch(() => setGoogleEnabled(false));
  }, []);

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
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email, password }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(data.error || 'Registration failed');
        setLoading(false);
        return;
      }

      const signInResult = await signIn('unified-credentials', {
        email,
        password,
        redirect: false,
      });
      if (signInResult?.error) {
        setError('Registered, but sign-in failed. Try logging in.');
        setLoading(false);
        return;
      }

      router.push('/account');
      router.refresh();
    } catch {
      setError('Something went wrong. Please try again.');
      setLoading(false);
    }
  }

  return (
    <div className="auth-shell">
      <div className="auth-card">
        <div className="auth-card-head">
          <h1 className="auth-card-title">Create Account</h1>
        </div>

        {googleEnabled && (
          <>
            <button
              type="button"
              onClick={() => signIn('google', { callbackUrl: '/account' })}
              className="btn btn-full"
              data-track="signup_google"
              data-ml-goal="signup_click"
            >
              Continue with Google
            </button>

            <p className="muted-text">
              By continuing you agree to our <Link href="/terms">Terms</Link> and <Link href="/privacy">Privacy Policy</Link>.
            </p>

            <div className="auth-divider"><span>Or</span></div>
          </>
        )}

        <form onSubmit={handleSubmit}>
          <div className="form-row--tight">
            <label htmlFor="name" className="form-label">Name</label>
            <input
              id="name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              autoComplete="name"
              className="form-input"
            />
          </div>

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

          <div className="form-row--tight">
            <label htmlFor="password" className="form-label">Password</label>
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

          {error && <p className="form-error auth-error" role="alert">{error}</p>}

          <button
            type="submit"
            disabled={loading}
            className="btn btn-full"
            data-track="signup_submit"
            data-ml-goal="signup_click"
          >
            {loading ? 'Creating account…' : 'Create Account'}
          </button>
        </form>

        {!googleEnabled && (
          <p className="muted-text">
            By continuing you agree to our <Link href="/terms">Terms</Link> and <Link href="/privacy">Privacy Policy</Link>.
          </p>
        )}
        <div className="auth-foot auth-foot--center">
          <Link href="/login">Already have an account? Sign in</Link>
        </div>
      </div>
    </div>
  );
}
