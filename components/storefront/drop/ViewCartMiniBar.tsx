'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCart } from '@/lib/cart';
import { dropPrice as formatPrice } from '@/lib/storefront';
import styles from './ViewCartMiniBar.module.css';

const SUPPRESSED_PREFIXES = [
  '/cart',
  '/checkout',
  '/admin',
  '/login',
  '/signup',
  '/forgot-password',
  '/reset-password',
];

export default function ViewCartMiniBar() {
  const pathname = usePathname() ?? '';
  const { count, subtotal, hydrated } = useCart();

  const suppressedByRoute = SUPPRESSED_PREFIXES.some((prefix) => pathname.startsWith(prefix));
  const visible = hydrated && count > 0 && !suppressedByRoute;

  useEffect(() => {
    if (visible) {
      document.body.classList.add('has-view-cart-bar');
      return () => document.body.classList.remove('has-view-cart-bar');
    }
  }, [visible]);

  if (!visible) return null;

  return (
    <nav aria-label="Cart summary">
      <Link href="/cart" className={`${styles.bar} view-cart-bar`} data-track="view_cart_minibar">
        <span className={styles.label}>
          View cart
          <span className={styles.dot} aria-hidden="true" />
          <span>{count} {count === 1 ? 'item' : 'items'}</span>
          <span className={styles.dot} aria-hidden="true" />
          <span className={styles.amount}>{formatPrice(subtotal)}</span>
        </span>
        <span className={styles.arrow} aria-hidden="true">→</span>
      </Link>
    </nav>
  );
}
