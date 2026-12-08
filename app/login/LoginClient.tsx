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

function LoginForm({ passwordLogin, lhdReady }: { passwordLogin: boolean; lhdReady: boolean }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const callbackUrl = safeCallback(searchParams.get('callbackUrl'));
  const justReset = passwordLogin && searchParams.get('reset') === '1';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  // Google (the grace period only, lib/auth/grace.ts) is hidden when the provider isn't registered on the
  // server (env vars unset), otherwise clicking it 500s with "server configuration" from NextAuth.
  const [googleEnabled, setGoogleEnabled] = useState(false);
  useEffect(() => {
    if (!passwordLogin) return;
    getProviders()
      .then((p) => setGoogleEnabled(Boolean(p?.google)))
      .catch(() => setGoogleEnabled(false));
  }, [passwordLogin]);
  // Arriving from publiSH's one login page (lib/auth/handoff.ts) with a one-time pass in the address's
  // #fragment (never sent to a server, so it stays out of logs): trade it for a session, then the admin.
  const [handoff, setHandoff] = useState<'idle' | 'working' | 'failed'>('idle');
  useEffect(() => {
    const m = /^#handoff=([0-9a-f]{64})$/.exec(window.location.hash);
    if (!m) return;
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    setHandoff('working');
    signIn('handoff', { token: m[1], redirect: false })
      .then((r) => {
        if (r?.error) throw new Error(r.error);
        router.push('/admin');
        router.refresh();
      })
      .catch(() => setHandoff('failed'));
  }, [router]);
  const lhdRefused = searchParams.get('error') === 'lhd_unverified';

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

  const terms = (
    <p className="muted-text">
      By continuing you agree to our <Link href="/terms">Terms</Link> and <Link href="/privacy">Privacy Policy</Link>.
    </p>
  );

  return (
    <div className="auth-shell">
      <div className="auth-card">
        <div className="auth-card-head">
          <h1 className="auth-card-title">Sign In</h1>
        </div>

        {handoff === 'working' && (
          <p className="auth-message" role="status">Signing you in…</p>
        )}
        {handoff === 'failed' && (
          <p className="form-error auth-error" role="alert">
            That sign-in link has expired. Sign in again{passwordLogin ? ' below' : ' with LeftHandDev'}.
          </p>
        )}

        {justReset && (
          <p className="auth-message" role="status">
            Password updated. Please sign in with your new password.
          </p>
        )}

        {lhdRefused && (
          <p className="form-error auth-error" role="alert">
            LeftHandDev hasn&rsquo;t verified that email address yet. Open the verification email it sent you, then try again.
          </p>
        )}

        {lhdReady ? (
          <button
            type="button"
            onClick={() => signIn('lefthanddev', { callbackUrl })}
            className="btn btn-full"
            data-track="login_lefthanddev"
          >
            Sign in with LeftHandDev
          </button>
        ) : (
          <p className="auth-message" role="status">
            Signing in with LeftHandDev isn&rsquo;t set up on this site yet.
          </p>
        )}

        {terms}

        {passwordLogin && (
          <>
            <div className="auth-divider"><span>{lhdReady ? 'Or, for a little longer' : 'Sign in'}</span></div>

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
          </>
        )}

        <div className="auth-foot">
          {passwordLogin ? <Link href="/forgot-password">Forgot password?</Link> : <span />}
          <a href="https://lefthanddev.com/signup/">Create account</a>
        </div>
      </div>
    </div>
  );
}

export default function CustomerLoginPage({
  passwordLogin = true,
  lhdReady = true,
}: {
  /** The grace period (lib/auth/grace.ts): the old email and password form, Google and "Forgot password?". */
  passwordLogin?: boolean;
  /** The LeftHandDev secrets are set (lib/auth/lefthanddev.ts). */
  lhdReady?: boolean;
}) {
  return (
    <Suspense fallback={null}>
      <LoginForm passwordLogin={passwordLogin} lhdReady={lhdReady} />
    </Suspense>
  );
}
