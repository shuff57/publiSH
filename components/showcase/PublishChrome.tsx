import Link from 'next/link';
import styles from './PublishChrome.module.css';
import Wordmark from './Wordmark';
import { hasTryIt } from './publish-pages';
import { TryItHeaderButton } from './TryIt';
import { HOSTED_SITES_PATH } from '@/lib/showcase';
import { LEGAL } from '@/lib/legal';

// publiSH's own header and footer. They use the page's theme colours, so the Try it panel restyles
// them along with the page, the way a creator's site header follows its site style.
const NAV = [
  { href: '/', label: 'Home' },
  { href: '/templates', label: 'Templates' },
  { href: '/pricing', label: 'Pricing' },
  { href: HOSTED_SITES_PATH, label: 'Hosted sites' },
];
/** Shown only once enough makers are listed (lib/makers-menu.ts); each page reads that and passes it in. The footer never lists it. */
const MAKERS = { href: '/makers', label: 'Makers' };

export default function PublishChrome({ current, makers, children }: { current: string; makers: boolean; children: React.ReactNode }) {
  const nav = makers ? [...NAV, MAKERS] : NAV;
  return (
    <>
      {/* The layout's one main landmark (app/layout.tsx) holds this header too, so the skip link points just past it. */}
      <a href="#page-content" className="skip-link">Skip to main content</a>
      <header className={styles.top}>
        <div className={styles.wrap}>
          <Link href="/" className={styles.brand} aria-label="publiSH home">
            <Wordmark className={styles.mark} />
          </Link>
          {/* Home and Templates: Try other looks sits in the header, so it stays in view and never covers the page
              (UX council, 2026-12-20). It draws only inside PublishPage's TryItProvider. */}
          {hasTryIt(current) && <TryItHeaderButton className={styles.try} labelClassName={styles.tryLabel} shortClassName={styles.tryShort} />}
          <nav aria-label="Main" className={styles.nav}>
            {nav.map((n) => (
              <Link key={n.href} href={n.href} aria-current={n.href === current ? 'page' : undefined} className={styles.link}>
                {n.label}
              </Link>
            ))}
            <Link href="/login" className={`${styles.link} ${styles.login}`} aria-current={current === '/login' ? 'page' : undefined}>
              Log in
            </Link>
            {current === '/start' ? (
              <span className={`${styles.link} ${styles.cta}`} aria-current="page">Start your site</span>
            ) : (
              <Link href="/start" className={`btn ${styles.cta}`}>Start your site</Link>
            )}
          </nav>
        </div>
      </header>
      <div id="page-content" tabIndex={-1} className={styles.page}>{children}</div>
      <footer className={styles.foot}>
        <div className={styles.wrap}>
          {/* Each link is a 44px-tall target with the same space between them. */}
          <nav aria-label="Footer" className={styles.footNav}>
            <ul>
              <li><a href="https://lefthanddev.com/">Made by Left Hand Dev</a></li>
              <li><Link href="/privacy">Privacy</Link></li>
              <li><Link href={HOSTED_SITES_PATH}>Hosted sites</Link></li>
              {/* The support address the privacy page publishes (LEGAL.supportEmail). */}
              <li><a href={`mailto:${LEGAL.supportEmail}`}>Contact</a></li>
            </ul>
          </nav>
          {/* Try it is only on Home and Templates (components/showcase/PublishPage.tsx), so only they mention it. */}
          {hasTryIt(current) && (
            <span>Press Try other looks to restyle this page, the way you could restyle your own site.</span>
          )}
        </div>
      </footer>
    </>
  );
}
