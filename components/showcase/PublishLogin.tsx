'use client';

// publiSH's one login page (/login on the showcase Worker): a site owner signs in with LeftHandDev and
// lands signed in on their site's admin (lib/publish-lhd.ts, lib/publish-login.ts). It never says which
// sites publiSH hosts. While the grace period lasts (lib/auth/grace.ts) the old email and password form
// stays under the LeftHandDev button; after it only the button is left. Without the central Rauthy client
// (PUBLISH_LHD_ID / PUBLISH_LHD_SECRET) the page says so instead of showing a button that goes nowhere.
import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import styles from './PublishLogin.module.css';

type Match = { name: string; url: string };

const MESSAGES: Record<string, string> = {
  lhd_not_set_up: 'Signing in with LeftHandDev isn’t set up here yet.',
  lhd_cancelled: 'You cancelled the LeftHandDev sign-in. Try again when you’re ready.',
  lhd_failed: 'We couldn’t confirm your LeftHandDev sign-in. Try again.',
  lhd_unverified: 'LeftHandDev hasn’t verified that email address yet. Open the verification email it sent you, then try again.',
  no_site: 'That LeftHandDev account isn’t an admin of a site we host. Use the account whose email is on your site’s admin list.',
  unavailable: 'Signing in from here isn’t working right now. Sign in on your own site’s address instead.',
  throttled: 'Too many tries. Wait 15 minutes and try again.',
  too_many_sites: 'That account can sign in to more sites than this page can list. Open each site’s admin from the publiSH board, or sign in on the site’s own address.',
  choices_expired: 'That list of sites has expired. Sign in again to see it.',
};

export default function PublishLogin({
  passwordLogin = true,
  lhdReady = true,
  error: errorCode,
  initialChoices = null,
}: {
  /** The grace period: the old email and password form is shown under the LeftHandDev button. */
  passwordLogin?: boolean;
  /** The central Rauthy client is set up. */
  lhdReady?: boolean;
  /** `?error=` from the way back from LeftHandDev. */
  error?: string;
  /** Several sites from LeftHandDev's way back, already checked on the server (lib/publish-login-sites.ts readChoices). */
  initialChoices?: Match[] | null;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [choices, setChoices] = useState<Match[] | null>(initialChoices && initialChoices.length ? initialChoices : null);
  const shown = (errorCode && MESSAGES[errorCode]) || '';


  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/publish/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; data?: { sites: Match[] } };
      if (!res.ok || !json.success || !json.data?.sites.length) throw new Error(json.error || 'We couldn’t sign you in. Try again.');
      setPassword('');
      // Already checked on the server: only links to the sites publiSH hands off to.
      const sites = json.data.sites;
      if (sites.length === 1) {
        window.location.assign(sites[0].url);
        return;
      }
      setChoices(sites);
      setBusy(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'We couldn’t sign you in. Try again.');
      setBusy(false);
    }
  }

  return (
    <div className={styles.shell}>
      <div className={styles.card}>
        <h1 className={styles.title}>Log in to your site</h1>
        {choices ? (
          <>
            <p className={styles.lead} role="status">Your account is an admin of more than one site. Which one?</p>
            {choices.map((c) => (
              <a key={c.url} href={c.url} className={`btn ${styles.choice}`}>
                {c.name}
              </a>
            ))}
            <p className={styles.note}>Each link works once, for a minute. If one has run out, log in again.</p>
          </>
        ) : (
          <>
            <p className={styles.lead}>Log in with your LeftHandDev account. We’ll take you straight to your site’s admin.</p>
            {shown && (
              <p className={`form-error ${styles.error}`} role="alert">
                {shown}
              </p>
            )}
            {lhdReady ? (
              // A plain link on purpose: this is a redirect endpoint (a full navigation to LeftHandDev), not a page.
              // eslint-disable-next-line @next/next/no-html-link-for-pages
              <a href="/api/publish/login/start" className={`btn ${styles.submit}`} data-track="publish_login_lefthanddev">
                Log in with LeftHandDev
              </a>
            ) : (
              <p className={styles.note}>Logging in with LeftHandDev isn’t set up here yet.</p>
            )}
            {passwordLogin && (
              <>
                <p className={styles.note}>Or with your site’s email and password:</p>
                <form onSubmit={submit}>
                  <div className={styles.row}>
                    <label htmlFor="email" className="form-label">Email</label>
                    <input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required maxLength={254} autoComplete="email" className="form-input" />
                  </div>
                  <div className={styles.row}>
                    <label htmlFor="password" className="form-label">Password</label>
                    <input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required maxLength={128} autoComplete="current-password" className="form-input" />
                  </div>
                  {error && <p className={`form-error ${styles.error}`} role="alert">{error}</p>}
                  <button type="submit" disabled={busy} className={`btn ${styles.submit}`}>
                    {busy ? 'Logging in…' : 'Log in'}
                  </button>
                </form>
              </>
            )}
          </>
        )}
        <p className={styles.note}>
          No site yet? <Link href="/start">Start your site</Link>.
        </p>
      </div>
    </div>
  );
}
