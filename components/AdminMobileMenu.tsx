'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import SignOutButton from '@/components/SignOutButton';
import WhatsNewDot from '@/components/WhatsNewDot';
import styles from '@/app/(admin)/admin/admin-layout.module.css';

interface NavItem {
  href: string;
  label: string;
  /** Count shown next to the label when above zero (e.g. unshipped orders). */
  badge?: number;
  badgeLabel?: string;
}

interface AdminMobileMenuProps {
  nav: readonly NavItem[];
}

export default function AdminMobileMenu({ nav }: AdminMobileMenuProps) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);

  // A modal menu: focus moves in, Tab stays inside, Escape closes it, and focus goes back to the
  // button that opened it. The page behind does not scroll.
  useEffect(() => {
    if (!open) {
      if (wasOpen.current) trigger.current?.focus();
      wasOpen.current = false;
      return;
    }
    wasOpen.current = true;
    document.body.style.overflow = 'hidden';
    const focusables = () => [...(panel.current?.querySelectorAll<HTMLElement>('a[href], button:not([disabled])') ?? [])];
    focusables()[0]?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
      } else if (e.key === 'Tab') {
        const els = focusables();
        if (!els.length) return;
        const [first, last] = [els[0], els[els.length - 1]];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [open]);

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={styles.mobileMenuBtn}
        aria-label="Open admin menu"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <span className={styles.mobileMenuLine} />
        <span className={styles.mobileMenuLine} />
        <span className={`${styles.mobileMenuLine} ${styles.mobileMenuLineShort}`} />
      </button>

      {open && (
        <div className={styles.drawer} role="dialog" aria-modal="true" aria-label="Admin navigation">
          <div className={styles.backdrop} onClick={() => setOpen(false)} aria-hidden="true" />

          <div className={styles.drawerPanel} ref={panel}>
            <div className={styles.drawerHeader}>
              <span className={styles.drawerBrand}>Admin</span>
              <button
                type="button"
                className={styles.drawerCloseBtn}
                onClick={() => setOpen(false)}
                aria-label="Close admin menu"
              >
                ✕
              </button>
            </div>

            <nav className={styles.drawerNav} aria-label="Admin">
              {nav.map(({ href, label, badge, badgeLabel }) => (
                <Link
                  key={href}
                  href={href}
                  className={styles.drawerLink}
                  onClick={() => setOpen(false)}
                >
                  {label}
                  {badge ? <span className={styles.navBadge} aria-label={badgeLabel ?? `${badge} unshipped`}>{badge}</span> : null}
                  {href === '/admin/whats-new' && <WhatsNewDot className={styles.newDot} />}
                </Link>
              ))}
            </nav>

            <div className={styles.drawerSignOut}>
              <SignOutButton className={styles.drawerSignOutBtn} />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
