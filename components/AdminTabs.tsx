'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { GearSix, Package, PencilRuler, Receipt, Scroll } from '@phosphor-icons/react';
import styles from './AdminTabs.module.css';

const TABS = [
  { href: '/admin/pieces', label: 'Pieces', Icon: Package },
  { href: '/admin/menus', label: 'Menus', Icon: Scroll },
  { href: '/admin/orders', label: 'Orders', Icon: Receipt },
  { href: '/admin/custom', label: 'Custom', Icon: PencilRuler },
  { href: '/admin/settings', label: 'Settings', Icon: GearSix },
];

/** Bottom tab bar for the admin on phones, where the maker does most of the work. */
export default function AdminTabs({ unshipped = 0 }: { unshipped?: number }) {
  const pathname = usePathname() ?? '';
  return (
    <nav className={styles.tabs} aria-label="Admin sections">
      {TABS.map(({ href, label, Icon }) => {
        const active = pathname === href || pathname.startsWith(`${href}/`);
        return (
          <Link key={href} href={href} className={styles.tab} aria-current={active ? 'page' : undefined}>
            <span className={styles.icon}>
              <Icon size={22} weight={active ? 'fill' : 'light'} aria-hidden="true" />
              {href === '/admin/orders' && unshipped > 0 && (
                <span className={styles.badge} aria-label={`${unshipped} to ship`}>{unshipped}</span>
              )}
            </span>
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
