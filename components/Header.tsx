'use client';

import { useEffect, useState } from 'react';
import { liftPlus } from '@/components/LiftPlus';
import type { PointerEvent } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { HandbagSimple, List, UserCircle, X } from '@phosphor-icons/react';
import { useCart } from '@/lib/cart';
import { DEFAULT_MENUS, type MenuLink } from '@/lib/site-menus';
import styles from './Header.module.css';
import { useSite } from '@/components/SiteProvider';

/** `nav`: the header menu from Admin → Pages → Menus (read in app/layout.tsx). */
export default function Header({ nav: saved = DEFAULT_MENUS.header }: { nav?: MenuLink[] }) {
  const pathname = usePathname() ?? '/';
  const brand = useSite();
  // A site with nothing for sale (SiteConfig.noShop) has no cart, and no account unless people book classes;
  // one that takes orders by message (orderBy) has no cart.
  const cart = !brand.orderBy && !brand.noShop;
  const account = !brand.noShop || !!brand.classes;
  const logo = brand.logo;
  // In the page editor's preview the menu can be dragged into a new order (components/builder/Canvas.tsx
  // sends "builder:nav-move"); it shows the new order at once, while the editor saves it.
  const [moved, setMoved] = useState<{ src: MenuLink[]; list: MenuLink[] } | null>(null);
  const nav = moved && moved.src === saved ? moved.list : saved;
  useEffect(() => {
    if (!pathname.startsWith('/builder/')) return;
    const onMove = (e: Event) => {
      const d = (e as CustomEvent<{ nav: string; from: number; to: number }>).detail;
      if (d?.nav !== 'header') return;
      setMoved((prev) => {
        const next = [...(prev && prev.src === saved ? prev.list : saved)];
        const [l] = next.splice(d.from, 1);
        if (l) next.splice(d.to, 0, l);
        return { src: saved, list: next };
      });
    };
    window.addEventListener('builder:nav-move', onMove);
    return () => window.removeEventListener('builder:nav-move', onMove);
  }, [pathname, saved]);
  const { count, hydrated } = useCart();
  const [logoReplay, setLogoReplay] = useState(0);
  // The mobile menu is open only on the page it was opened on, so navigating closes it.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pathname;
  const setOpen = (v: boolean) => setOpenOn(v ? pathname : null);

  // Escape closes the menu; the page behind it does not scroll while it is open.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpenOn(null);
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [open]);

  const isActive = (href: string) =>
    href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);

  const replayLogoOnHover = (event: PointerEvent<HTMLAnchorElement>) => {
    if (event.pointerType === 'mouse' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setLogoReplay((count) => count + 1);
    }
  };

  return (
    <>
    <header className={styles.header}>
      <div className={`site-container ${styles.bar}`}>
        <Link href="/" className={styles.wordmark} aria-label={`${brand.name}, home`} onPointerEnter={replayLogoOnHover}>
          {logo ? (
            <Image
              src={logoReplay === 0 || !logo.src.endsWith('.svg') ? logo.src : `${logo.src}?replay=${logoReplay}`}
              alt=""
              width={logo.width}
              height={logo.height}
              loading="eager"
              style={logo.recolor ? undefined : { filter: 'none' }}
            />
          ) : (
            <span className={styles.textMark}>{liftPlus(brand.name)}</span>
          )}
        </Link>

        <nav className={styles.nav} aria-label="Main" data-nav="header">
          {nav.map(({ href, label }, i) => (
            <Link
              key={`${i}-${href}`}
              href={href}
              data-nav-item={i}
              className={styles.link}
              aria-current={isActive(href) ? 'page' : undefined}
            >
              {label}
            </Link>
          ))}
        </nav>

        <div className={styles.actions}>
          {account && (
            <Link href="/account" className={`${styles.cart} ${styles.account}`} aria-label="Your account">
              <UserCircle size={21} weight="light" aria-hidden="true" />
            </Link>
          )}
          {cart && (
            <Link href="/cart" className={styles.cart} aria-label={`Cart, ${hydrated ? count : 0} items`}>
              <HandbagSimple size={20} weight="light" aria-hidden="true" />
              {hydrated && count > 0 && <span className={styles.count}>{count}</span>}
            </Link>
          )}
          <button
            type="button"
            className={styles.menuBtn}
            aria-expanded={open}
            aria-controls="mobile-nav"
            aria-label={open ? 'Close menu' : 'Open menu'}
            onClick={() => setOpen(!open)}
          >
            {open ? <X size={22} weight="light" /> : <List size={22} weight="light" />}
          </button>
        </div>
      </div>
    </header>

      {/* Outside <header>: its backdrop-filter would make it the containing block for this
          fixed sheet and squeeze it into the 60px bar. */}
      <div id="mobile-nav" className={styles.sheet} data-open={open} hidden={!open}>
        <nav aria-label="Main, mobile" className={styles.sheetNav}>
          {nav.map(({ href, label }, i) => (
            <Link
              key={`${i}-${href}`}
              href={href}
              className={styles.sheetLink}
              aria-current={isActive(href) ? 'page' : undefined}
              onClick={() => setOpen(false)}
            >
              {label}
            </Link>
          ))}
          {account && (
            <Link href="/account" className={styles.sheetLink} onClick={() => setOpen(false)}>
              Your account
            </Link>
          )}
          {cart && (
            <Link href="/cart" className={styles.sheetLink} onClick={() => setOpen(false)}>
              Cart{hydrated && count > 0 ? ` (${count})` : ''}
            </Link>
          )}
        </nav>
      </div>
    </>
  );
}
