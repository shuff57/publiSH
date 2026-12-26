'use client';

import { useEffect } from 'react';
import Link from '@/components/SiteLink';
import { usePathname } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useCart } from '@/lib/cart';
import { cartName } from '@/lib/storefront';
import styles from './MobileTabBar.module.css';

const HomeIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 11l9-8 9 8" />
    <path d="M5 10v10h14V10" />
  </svg>
);

const BrowseIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="3" y="3" width="7" height="7" />
    <rect x="14" y="3" width="7" height="7" />
    <rect x="3" y="14" width="7" height="7" />
    <rect x="14" y="14" width="7" height="7" />
  </svg>
);

const CartIcon = () => (
  <svg width="20" height="18" viewBox="0 0 32 28" fill="currentColor" aria-hidden="true">
    <path
      d="M25.3749929 27.9999278c1.9329635 0 3.4999917-1.5670227 3.4999917-3.4999862 0-.991796-.4131994-1.8865006-1.0760168-2.5233628.1341029-.1041601.2011543-.1766346.2011543-.2174235V20.124952H11.1430856l-.5134952-2.6249937h17.0846227c.6174225 0 1.1513721-.4303426 1.2824829-1.0337195C30.9224827 7.82207961 31.885376 3.5 31.885376 3.5H7.89030864L7.40576172 0H.65624844v2.62499374h4.38812735L8.85027492 22.0773552c-.60364389.6289048-.9752937 1.4820598-.9752937 2.4225864 0 1.9329635 1.56702813 3.4999862 3.49999168 3.4999862 1.9329635 0 3.4999916-1.5670227 3.4999916-3.4999862 0-.5205981-.2102579-1.3028839-.4693821-1.7499958h7.938801c-.2591242.4471119-.4693821 1.2293977-.4693821 1.7461506 0 1.9368087 1.5670281 3.5038314 3.4999916 3.5038314zm1.2817352-13.1249633H10.1160953L8.40380382 6.1249854H28.5587164l-1.9019883 8.7499791zm-15.2817552 10.937474c-.7237532 0-1.3124969-.5887438-1.3124969-1.3124969 0-.7237532.5887437-1.3124969 1.3124969-1.3124969.7237531 0 1.3124969.5887437 1.3124969 1.3124969 0 .7237531-.5887438 1.3124969-1.3124969 1.3124969zm13.9999666 0c-.7237532 0-1.3124969-.5887438-1.3124969-1.3124969 0-.7237532.5887437-1.3124969 1.3124969-1.3124969s1.3124969.5887437 1.3124969 1.3124969c0 .7237531-.5887437 1.3124969-1.3124969 1.3124969z"
      fillRule="nonzero"
    />
  </svg>
);

const UserIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
    <circle cx="12" cy="7" r="4" />
  </svg>
);

export default function TabBar() {
  const pathname = usePathname();
  const { count, hydrated } = useCart();
  const { data: session, status } = useSession();
  const role = status === 'authenticated' ? session?.user?.role : undefined;

  const accountHref =
    role === 'admin' ? '/admin' : role === 'customer' ? '/account' : '/login';

  // Toggle the body class so global CSS can reserve space at the bottom.
  useEffect(() => {
    document.body.classList.add('has-mobile-tabbar');
    return () => document.body.classList.remove('has-mobile-tabbar');
  }, []);

  // Hide the bar inside admin — admin layout has its own chrome.
  if (pathname?.startsWith('/admin')) return null;

  const isActive = (href: string) => {
    if (href === '/') return pathname === '/';
    return pathname?.startsWith(href);
  };

  const accountActive = isActive('/account') || isActive('/login') || isActive('/admin');
  const showCount = hydrated && count > 0;

  return (
    <nav className={styles.bar} aria-label="Mobile primary navigation">
      <Link href="/" className={styles.tab} data-active={isActive('/')} aria-current={isActive('/') ? 'page' : undefined}>
        <span className={styles.icon}><HomeIcon /></span>
        <span className={styles.label}>Home</span>
      </Link>
      <Link href="/products" className={styles.tab} data-active={isActive('/products')} aria-current={isActive('/products') ? 'page' : undefined}>
        <span className={styles.icon}><BrowseIcon /></span>
        <span className={styles.label}>Shop</span>
      </Link>
      <Link href="/cart" className={styles.tab} data-active={isActive('/cart')} aria-current={isActive('/cart') ? 'page' : undefined} aria-label={cartName(hydrated ? count : 0)}>
        <span className={`${styles.icon} ${styles.cartWrap}`}>
          <CartIcon />
          {showCount && <span className={styles.cartBadge}>{count}</span>}
        </span>
        <span className={styles.label}>Cart</span>
      </Link>
      <Link
        href={accountHref}
        className={styles.tab}
        data-active={accountActive}
        aria-current={accountActive ? 'page' : undefined}
      >
        <span className={styles.icon}><UserIcon /></span>
        <span className={styles.label}>{role ? 'Account' : 'Sign in'}</span>
      </Link>
    </nav>
  );
}
