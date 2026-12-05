'use client';

import { signIn, getSession, getProviders } from 'next-auth/react';
import { useState, useEffect, Suspense, type FormEvent } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';

// Only same-origin paths are honored for post-login redirect. Absolute
// URLs, protocol-relative `//evil.com`, and non-http schemes (javascript:,
// data:) all fall back to /account. Without this guard, an attacker could
// craft /login?callbackUrl=https://evil.com and turn the post-login
// router.push into an open redirect.
//
// The string literal '/\\' is JS source for the two characters slash +
// single-backslash — do NOT "fix" it to '/\' (a parse error) or remove the
// escape thinking it's a regex artifact. URL decoding by useSearchParams
// runs before this check, so percent-encoded variants (%2F%2F, %5C) are
// already normalized.
function safeCallback(raw: string | null): string {
  if (!raw) return '/account';
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) {
    return '/account';
  }
  return raw;
}

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const callbackUrl = safeCallback(searchParams.get('callbackUrl'));
  const justReset = searchParams.get('reset') === '1';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  // Google button is hidden when the provider isn't registered on the
  // server (env vars unset), otherwise clicking it 500s with "server
  // configuration" from NextAuth.
  const [googleEnabled, setGoogleEnabled] = useState(false);
  // "Sign in with LeftHandDev" (lib/auth/lefthanddev.ts): shop staff only, same hiding rule.
  const [lhdEnabled, setLhdEnabled] = useState(false);
  useEffect(() => {
    getProviders()
      .then((p) => {
        setGoogleEnabled(Boolean(p?.google));
        setLhdEnabled(Boolean(p?.lefthanddev));
      })
      .catch(() => {
        setGoogleEnabled(false);
        setLhdEnabled(false);
      });
  }, []);
  const lhdRefused = searchParams.get('error') === 'lhd_not_admin';
  // LeftHandDev only signs in admins, so the customer default (/account) becomes the admin's.
  const lhdCallback = callbackUrl === '/account' ? '/admin/pieces' : callbackUrl;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const result = await signIn('unified-credentials', {
        email,
        password,
        redirect: false,
      });
      if (result?.error) {
        setError(
          result.code === 'too_many_attempts'
            ? 'Too many failed sign-in attempts. Please wait up to 15 minutes and try again.'
            : 'Invalid email or password'
        );
      } else {
        const session = await getSession();
        const role = session?.user?.role;
        // Admins land on the catalog by default, but honor an explicit
        // callbackUrl. '/account' is the no-callback default.
        const target =
          role === 'admin'
            ? callbackUrl && callbackUrl !== '/account'
              ? callbackUrl
              : '/admin/pieces'
            : callbackUrl;
        router.push(target);
        router.refresh();
      }
    } catch {
      setError('Something went wrong. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="auth-shell">
      <div className="auth-card">
        <div className="auth-card-head">
          <h1 className="auth-card-title">Sign In</h1>
        </div>

        {justReset && (
          <p className="auth-message" role="status">
            Password updated. Please sign in with your new password.
          </p>
        )}

        {lhdRefused && (
          <p className="form-error auth-error" role="alert">
            That LeftHandDev account isn&rsquo;t on this shop&rsquo;s staff list. Sign in with your email and password below.
          </p>
        )}

        {googleEnabled && (
          <>
            <button
              type="button"
              onClick={() => signIn('google', { callbackUrl })}
              className="btn btn-full"
              data-track="login_google"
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
              maxLength={128}
              autoComplete="current-password"
              className="form-input"
            />
          </div>

          {error && <p className="form-error auth-error" role="alert">{error}</p>}

          <button
            type="submit"
            disabled={loading}
            className="btn btn-full"
            data-track="login_submit"
          >
            {loading ? 'Signing in…' : 'Sign In'}
          </button>
        </form>

        {!googleEnabled && (
          <p className="muted-text">
            By continuing you agree to our <Link href="/terms">Terms</Link> and <Link href="/privacy">Privacy Policy</Link>.
          </p>
        )}

        {lhdEnabled && (
          <>
            <div className="auth-divider"><span>Shop staff</span></div>
            <button
              type="button"
              onClick={() => signIn('lefthanddev', { callbackUrl: lhdCallback })}
              className="btn btn-full"
              data-track="login_lefthanddev"
            >
              Sign in with LeftHandDev
            </button>
          </>
        )}

        <div className="auth-foot">
          <Link href="/forgot-password">Forgot password?</Link>
          <Link href="/signup">Create account</Link>
        </div>
      </div>
    </div>
  );
}

export default function CustomerLoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginForm />
    </Suspense>
  );
}
