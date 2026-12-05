import Link from 'next/link';
import { redirect } from 'next/navigation';
import { auth } from '@/lib/auth/config';
import { getD1 } from '@/lib/db';
import { countUnshipped } from '@/lib/admin-orders';
import { getShopStatus } from '@/lib/go-live';
import AdminMobileMenu from '@/components/AdminMobileMenu';
import SignOutButton from '@/components/SignOutButton';
import AdminTabs from '@/components/AdminTabs';
import WhatsNewDot from '@/components/WhatsNewDot';
import styles from './admin-layout.module.css';
import { site } from '@/lib/site';

export const metadata = { title: 'Admin' };
// The admin keeps its own dark look whatever the shop's palette (admin-layout.module.css .shell).
export const viewport = { themeColor: '#0D0C0B', colorScheme: 'dark' as const };

const NAV: { href: string; label: string; badge?: number }[] = [
  { href: '/admin/pieces', label: 'Pieces' },
  { href: '/admin/menus', label: 'Menus' },
  { href: '/admin/orders', label: 'Orders' },
  { href: '/admin/custom', label: 'Custom' },
  { href: '/admin/reviews', label: 'Reviews' },
  { href: '/admin/pages', label: 'Pages' },
  { href: '/admin/settings', label: 'Settings' },
  { href: '/admin/privacy-requests', label: 'Privacy' },
  { href: '/admin/help', label: 'Help' },
  { href: '/admin/whats-new', label: 'What’s new' },
  { href: '/', label: 'View shop' },
];

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  if (!session || session.user?.role !== 'admin') {
    redirect('/login?callbackUrl=/admin/pieces');
  }

  // Badge on Orders = paid orders not shipped yet. A failure here (for example a DB hiccup) must not
  // take the whole admin shell down, so it just shows no badge.
  let unshipped = 0;
  try {
    unshipped = await countUnshipped(getD1());
  } catch (err) {
    console.error('[admin-layout] unshipped count failed', err);
  }
  const { live } = await getShopStatus(getD1());
  const navFull = NAV.map((n) => (n.href === '/admin/orders' ? { ...n, badge: unshipped } : n));

  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <div className={styles.brandRow}>
          <AdminMobileMenu nav={navFull} />
          <span className={styles.brand}>{site().name} Admin</span>
          <Link href="/admin/settings" className={styles.livePill} data-live={live} title="Go Live switch in Settings">
            <i aria-hidden="true" />
            {live ? 'Live' : 'Offline'}
          </Link>
          <nav className={styles.nav}>
            {navFull.map(({ href, label, badge }) => (
              <Link key={href} href={href} className={styles.navLink}>
                {label}
                {badge ? <span className={styles.navBadge} aria-label={`${badge} unshipped`}>{badge}</span> : null}
                {href === '/admin/whats-new' && <WhatsNewDot className={styles.newDot} />}
              </Link>
            ))}
          </nav>
        </div>

        <SignOutButton className={styles.signOut} />
      </header>

      <div className={styles.main}>{children}</div>
      <AdminTabs unshipped={unshipped} />
    </div>
  );
}
