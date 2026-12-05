import Link from 'next/link';
import styles from './PublishChrome.module.css';

// publiSH's own header and footer. They use the page's theme colours, so the Try it panel restyles
// them along with the page, the way a creator's site header follows its site style.
const NAV = [
  { href: '/', label: 'Home' },
  { href: '/templates', label: 'Templates' },
  { href: '/pricing', label: 'Pricing' },
];

export default function PublishChrome({ current, children }: { current: string; children: React.ReactNode }) {
  return (
    <>
      <header className={styles.top}>
        <div className={styles.wrap}>
          <Link href="/" className={styles.brand} aria-label="publiSH home">
            publi<span>SH</span>
          </Link>
          <nav aria-label="Main" className={styles.nav}>
            {NAV.map((n) => (
              <Link key={n.href} href={n.href} aria-current={n.href === current ? 'page' : undefined} className={styles.link}>
                {n.label}
              </Link>
            ))}
            <Link href="/start" className={`btn ${styles.cta}`} aria-current={current === '/start' ? 'page' : undefined}>
              Start your site
            </Link>
          </nav>
        </div>
      </header>
      <div className={styles.page}>{children}</div>
      <footer className={styles.foot}>
        <div className={styles.wrap}>
          <span>
            publi<span className={styles.sh}>SH</span> is made by <a href="https://lefthanddev.com/">Left Hand Dev</a>.
          </span>
          <span>Press Try it to restyle any page here, the way you could restyle your own site.</span>
        </div>
      </footer>
    </>
  );
}
