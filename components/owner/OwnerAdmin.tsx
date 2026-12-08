import Link from 'next/link';
import Wordmark from '@/components/showcase/Wordmark';
import { ADMIN_THEME, themeCss } from '@/lib/site-theme';
import { LHD_SWITCHER } from '@/lib/showcase';
import type { OwnerSession } from '@/lib/publish-owner';
import type { OwnerSiteRow, Reach } from '@/lib/publish-owner-sites';
import shell from '@/app/(admin)/admin/admin-layout.module.css';
import ui from '@/app/(admin)/admin/admin-ui.module.css';
import styles from './OwnerAdmin.module.css';

// publiSH's own admin (publish.lefthanddev.com/admin): the hosted sites, each with a way into its admin,
// for the platform owner only (lib/publish-owner.ts). Plain forms and links: no client code of its own.

const ERRORS: Record<string, string> = {
  not_owner: 'That LeftHandDev account is not the publiSH owner, so it can’t open this page.',
  lhd_unverified: 'LeftHandDev has not verified that account’s email yet.',
  lhd_cancelled: 'Sign-in was cancelled.',
  lhd_failed: 'Sign-in didn’t finish. Try again.',
  lhd_not_set_up: 'LeftHandDev sign-in is not set up on this site yet.',
  owner_not_set_up: 'The owner page is not set up on this site yet.',
  throttled: 'Too many tries. Wait a few minutes, then try again.',
  signed_out: 'Your session ended. Sign in again.',
  unavailable: 'That site could not be asked just now. Try again in a minute.',
  refused: 'That site did not accept the owner sign-in.',
  open_failed: 'That site’s admin could not be opened. Try again.',
};

export const ownerError = (code: string | undefined) => (code && ERRORS[code]) || null;

function Frame({ owner, children }: { owner: OwnerSession | null; children: React.ReactNode }) {
  return (
    <div className={shell.shell}>
      {/* Built only from the fixed palette, font and shape lists (lib/site-theme.ts). */}
      <style dangerouslySetInnerHTML={{ __html: themeCss(ADMIN_THEME, `.${shell.shell}`) }} />
      <header className={shell.header}>
        <div className={shell.brandRow}>
          <Link href="/admin" className={shell.brand} aria-label="publiSH owner admin">
            <Wordmark className={shell.wordmark} />
            <span className={shell.brandSep} aria-hidden="true" />
            <span className={shell.siteName}>Owner</span>
          </Link>
        </div>
        <div className={styles.tools}>
          {/* The LeftHandDev apps grid only; signing out is this page's own button (a POST). */}
          <div data-lhd-switcher data-show="apps" />
          {owner && (
            <form method="post" action="/api/publish/owner/signout">
              <button type="submit" className={ui.ghost}>Sign out</button>
            </form>
          )}
        </div>
      </header>
      {/* The root layout owns the page's main landmark. */}
      <div className={shell.main}>{children}</div>
      <script src={LHD_SWITCHER.src} integrity={LHD_SWITCHER.integrity} crossOrigin="anonymous" defer />
    </div>
  );
}

export function OwnerSignIn({ error, notice, ready }: { error: string | null; notice?: string; ready: boolean }) {
  return (
    <Frame owner={null}>
      <section className={styles.card}>
        <h1 className={ui.title}>publiSH owner</h1>
        <p className={ui.sub}>For the owner of publiSH only. Sign in with your LeftHandDev account.</p>
        {error && <p className={styles.error} role="alert">{error}</p>}
        {notice && !error && <p className={styles.notice} role="status">{notice}</p>}
        {ready ? (
          // A plain link on purpose: a redirect endpoint (a full navigation to LeftHandDev), not a page.
          // eslint-disable-next-line @next/next/no-html-link-for-pages
          <a className={ui.primary} href="/api/publish/login/start?for=admin">Log in with LeftHandDev</a>
        ) : (
          <p className={ui.help}>The owner page is not set up on this site yet.</p>
        )}
      </section>
    </Frame>
  );
}

const REACH: Record<Reach, string> = { up: 'Answering', down: 'Not answering', unknown: 'Couldn’t check' };

export function OwnerSites({ owner, rows, reach, error }: { owner: OwnerSession; rows: OwnerSiteRow[]; reach: Reach[]; error: string | null }) {
  return (
    <Frame owner={owner}>
      <div className={ui.head}>
        <h1 className={ui.title}>Hosted sites</h1>
        <p className={ui.sub}>Signed in as {owner.name || owner.email}. Open any site’s admin as its owner.</p>
      </div>
      {error && <p className={styles.error} role="alert">{error}</p>}
      <ul className={styles.list}>
        {rows.map((r, i) => (
          <li key={r.url} className={styles.row}>
            <div className={styles.rowText}>
              <span className={ui.rowName}>{r.name}</span>
              <a className={styles.address} href={r.url} target="_blank" rel="noreferrer">{r.url.replace(/^https:\/\//, '')}</a>
            </div>
            <span className={styles.reach} data-reach={reach[i] ?? 'unknown'}>{REACH[reach[i] ?? 'unknown']}</span>
            {r.open === 'handoff' ? (
              <form method="post" action="/api/publish/owner/open">
                <input type="hidden" name="site" value={r.key} />
                <button type="submit" className={ui.primary}>Open admin</button>
              </form>
            ) : (
              <a className={ui.secondary} href={`${r.url}/admin`} target="_blank" rel="noreferrer" title="Opens its own sign-in">Open admin</a>
            )}
          </li>
        ))}
      </ul>
      <p className={ui.help}>Staging copies open with their own LeftHandDev sign-in.</p>
    </Frame>
  );
}
