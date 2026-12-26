'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowSquareOut, CalendarBlank, CaretRight, ClipboardText, Envelope, Gear, House, Clock, Package, PencilSimple, Question, Receipt, X, type Icon } from '@phosphor-icons/react';
import Link from 'next/link';
import { startLook } from '@/lib/owner-look';
import { usePathname } from 'next/navigation';
import SignOutButton from '@/components/SignOutButton';
import WhatsNewDot from '@/components/WhatsNewDot';
import styles from '@/app/(admin)/admin/admin-layout.module.css';

export type NavItem = ({ href: string } | { children: NavItem[] }) & {
  label: string;
  /** Count shown next to the label when above zero (e.g. unshipped orders). */
  badge?: number;
  badgeLabel?: string;
};

const ICONS: Record<string, Icon> = {
  Home: House, 'Edit my site': PencilSimple, Messages: Envelope, Classes: CalendarBlank, Products: Package, Orders: Receipt,
  'Phone, address and hours': Clock, More: ClipboardText, Settings: Gear, Help: Question, 'See my site': ArrowSquareOut,
};

interface AdminMobileMenuProps {
  nav: readonly NavItem[];
}

export default function AdminMobileMenu({ nav }: AdminMobileMenuProps) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const [trail, setTrail] = useState<NavItem[]>([]);
  const current = trail.at(-1);
  const items = current && 'children' in current ? current.children : nav;
  const title = useRef<HTMLSpanElement>(null);
  useEffect(() => { if (open) title.current?.focus(); }, [trail, open]);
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
    const previousOverflow = document.body.style.overflow;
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
        if (e.shiftKey && (document.activeElement === first || document.activeElement === title.current)) {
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
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={styles.mobileMenuBtn}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => { setTrail([]); setOpen(true); }}
      >
        <span className={styles.menuLines} aria-hidden="true"><i /><i /><i /></span>
        <span className={styles.menuText}>Menu<span className={styles.menuMore}> and settings</span></span>
      </button>

      {open && (
        <div className={styles.drawer} role="dialog" aria-modal="true" aria-label="Menu">
          <div className={styles.backdrop} onClick={() => setOpen(false)} aria-hidden="true" />

          <div className={styles.drawerPanel} ref={panel}>
            <div className={styles.drawerHeader}>
              <span ref={title} tabIndex={-1} className={styles.drawerBrand}>{current?.label ?? 'Menu'}</span>
              <button
                type="button"
                className={styles.drawerCloseBtn}
                onClick={() => setOpen(false)}
                aria-label="Close menu"
              >
                <X size={20} weight="bold" aria-hidden /> Close
              </button>
            </div>

            <nav className={styles.drawerNav} aria-label={current?.label ?? 'Everything'}>
              {current && <button className={styles.drawerLink} onClick={() => setTrail(trail.slice(0, -1))}>← Back</button>}
              {items.map((item) => {
                const Mark = current ? null : ICONS[item.label];
                const label = <>{Mark && <Mark size={22} aria-hidden />}{item.label}{!!item.badge && <span className={styles.navBadge} aria-label={item.badgeLabel}>{item.badge}</span>}</>;
                return 'children' in item ? (
                  <button key={item.label} className={styles.drawerLink} onClick={() => setTrail([...trail, item])}>{label}<CaretRight className={styles.nextLevel} size={22} weight="bold" aria-hidden /></button>
                ) : (
                  <Link key={item.href} href={item.href} aria-current={path === item.href ? 'page' : undefined} className={styles.drawerLink} onClick={() => { if (item.href === '/') startLook({ href: path, to: 'where you were' }); setOpen(false); }}>
                    {label}
                    {item.href === '/admin/whats-new' && <WhatsNewDot className={styles.newDot} />}
                  </Link>
                );
              })}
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
