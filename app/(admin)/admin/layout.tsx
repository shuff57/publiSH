import Link from 'next/link';
import { redirect } from 'next/navigation';
import { auth } from '@/lib/auth/config';
import { getD1 } from '@/lib/db';
import { countUnshipped } from '@/lib/admin-orders';
import { countUnread } from '@/lib/contacts';
import { getShopStatus } from '@/lib/go-live';
import AdminMobileMenu from '@/components/AdminMobileMenu';
import SignOutButton from '@/components/SignOutButton';
import AdminTabs from '@/components/AdminTabs';
import WhatsNewDot from '@/components/WhatsNewDot';
import Wordmark from '@/components/showcase/Wordmark';
import { ADMIN_THEME, themeCss } from '@/lib/site-theme';
import styles from './admin-layout.module.css';
import { site } from '@/lib/site';
import { isOpenPreview } from '@/lib/preview';

export const metadata = { title: 'Admin' };
// One admin look for every site on the platform (decided 2026-12-06): publiSH's own, Left Hand Dev's
// colours light or dark with the device, whatever the site's style. The site's pages still preview in
// their own style inside the editor. The client's logo sits next to publiSH's at the top.
export const viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#F4F4F1' },
    { media: '(prefers-color-scheme: dark)', color: '#1B1E23' },
  ],
  colorScheme: 'light dark' as const,
};

const NAV: { href: string; label: string; badge?: number; badgeLabel?: string }[] = [
  { href: '/admin/pieces', label: 'Pieces' },
  { href: '/admin/menus', label: 'Menus' },
  { href: '/admin/orders', label: 'Orders' },
  { href: '/admin/contacts', label: 'Contacts' },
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
  // publiSH's own site has no shop admin: /admin there is the platform owner's page, which checks its
  // own session (app/(admin)/admin/page.tsx, lib/publish-owner.ts). Auth.js is never asked.
  if (site().showcase) return <>{children}</>;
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
  // Badge on Contacts = contact-form messages not opened yet. Same rule: a failure shows no badge.
  let unread = 0;
  try {
    unread = await countUnread(getD1());
  } catch (err) {
    console.error('[admin-layout] unread count failed', err);
  }
  const { live } = await getShopStatus(getD1());
  const s = site();
  // Its still wordmark if it has one (a logo may be animated), else its logo, else its name.
  const mark = s.wordmark ?? s.logo;
  // A new site's preview starts with Get started (the client's checklist and questions).
  const nav = isOpenPreview() ? [{ href: '/admin/get-started', label: 'Get started' }, ...NAV] : NAV;
  const navFull = nav.map((n) =>
    n.href === '/admin/orders'
      ? { ...n, badge: unshipped, badgeLabel: `${unshipped} unshipped` }
      : n.href === '/admin/contacts'
        ? { ...n, badge: unread, badgeLabel: `${unread} unread` }
        : n
  );

  return (
    <div className={styles.shell}>
      {/* Built only from the fixed palette, font and shape lists (lib/site-theme.ts). */}
      <style dangerouslySetInnerHTML={{ __html: themeCss(ADMIN_THEME, `.${styles.shell}`) }} />
      <header className={styles.header}>
        <div className={styles.brandRow}>
          <AdminMobileMenu nav={navFull} />
          <Link href="/admin" className={styles.brand} aria-label={`${s.name} admin, on publiSH`}>
            <Wordmark className={styles.wordmark} />
            <span className={styles.brandSep} aria-hidden="true" />
            {mark ? (
              // eslint-disable-next-line @next/next/no-img-element -- the site's own small wordmark or logo
              <img src={mark.src} alt="" width={mark.width} height={mark.height} className={styles.siteLogo} data-recolor={mark.recolor || undefined} />
            ) : (
              <span className={styles.siteName}>{s.name}</span>
            )}
          </Link>
          <Link href="/admin/settings" className={styles.livePill} data-live={live} title="Go Live switch in Settings">
            <i aria-hidden="true" />
            {live ? 'Live' : 'Offline'}
          </Link>
          <nav className={styles.nav}>
            {navFull.map(({ href, label, badge, badgeLabel }) => (
              <Link key={href} href={href} className={styles.navLink}>
                {label}
                {badge ? <span className={styles.navBadge} aria-label={badgeLabel}>{badge}</span> : null}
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
