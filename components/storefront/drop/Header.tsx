// A drop shop's header (SiteConfig.storefront 'drop'): logo and menu on the left, then Instagram, search,
// the Light / Dark switch, sign-in and the cart; on a phone, a menu drawer. Public pages only.
'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import Link from '@/components/SiteLink';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { useSession } from 'next-auth/react';
import ThemeToggle from './ThemeToggle';
import { useCart } from '@/lib/cart';
import { formatPrice } from '@/lib/utils';
import styles from './Header.module.css';
import { showsOn, type MenuLink, type SiteMenus } from '@/lib/site-menus';
import { navLinkActive } from '@/lib/nav-active';
import { useShownLogo } from '@/lib/preview-logo';
import { shopWords } from '@/lib/shop-words';
import { cartName } from '@/lib/storefront';
import { useSite } from '@/components/SiteProvider';
import type { SiteImage } from '@/lib/sites';
import InstagramMark from './InstagramMark';

const SearchIcon = () => (
  <svg width="17" height="17" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
    <path
      d="M6.319 0c3.49 0 6.319 2.829 6.319 6.319 0 1.365-.433 2.629-1.168 3.661L16 14.511 14.511 16l-4.53-4.53c-1.033.735-2.297 1.168-3.661 1.168C2.829 12.638 0 9.809 0 6.319S2.829 0 6.319 0zm0 2.106c-2.327 0-4.213 1.886-4.213 4.213 0 2.327 1.886 4.213 4.213 4.213 2.327 0 4.213-1.886 4.213-4.213 0-2.327-1.886-4.213-4.213-4.213z"
      fillRule="evenodd"
    />
  </svg>
);

const CartIcon = () => (
  <svg aria-hidden="true" width="20" height="18" viewBox="0 0 32 28" fill="currentColor">
    <path
      d="M25.3749929 27.9999278c1.9329635 0 3.4999917-1.5670227 3.4999917-3.4999862 0-.991796-.4131994-1.8865006-1.0760168-2.5233628.1341029-.1041601.2011543-.1766346.2011543-.2174235V20.124952H11.1430856l-.5134952-2.6249937h17.0846227c.6174225 0 1.1513721-.4303426 1.2824829-1.0337195C30.9224827 7.82207961 31.885376 3.5 31.885376 3.5H7.89030864L7.40576172 0H.65624844v2.62499374h4.38812735L8.85027492 22.0773552c-.60364389.6289048-.9752937 1.4820598-.9752937 2.4225864 0 1.9329635 1.56702813 3.4999862 3.49999168 3.4999862 1.9329635 0 3.4999916-1.5670227 3.4999916-3.4999862 0-.5205981-.2102579-1.3028839-.4693821-1.7499958h7.938801c-.2591242.4471119-.4693821 1.2293977-.4693821 1.7461506 0 1.9368087 1.5670281 3.5038314 3.4999916 3.5038314zm1.2817352-13.1249633H10.1160953L8.40380382 6.1249854H28.5587164l-1.9019883 8.7499791zm-15.2817552 10.937474c-.7237532 0-1.3124969-.5887438-1.3124969-1.3124969 0-.7237532.5887437-1.3124969 1.3124969-1.3124969.7237531 0 1.3124969.5887437 1.3124969 1.3124969 0 .7237531-.5887438 1.3124969-1.3124969 1.3124969zm13.9999666 0c-.7237532 0-1.3124969-.5887438-1.3124969-1.3124969 0-.7237532.5887437-1.3124969 1.3124969-1.3124969s1.3124969.5887437 1.3124969 1.3124969c0 .7237531-.5887437 1.3124969-1.3124969 1.3124969z"
      fillRule="nonzero"
    />
  </svg>
);

const CloseIcon = () => (
  <svg width="16" height="16" viewBox="0 0 14 14" fill="currentColor" aria-hidden="true">
    <path d="M14 1.41L12.59 0 7 5.59 1.41 0 0 1.41 5.59 7 0 12.59 1.41 14 7 8.41 12.59 14 14 12.59 8.41 7z" />
  </svg>
);

const UserIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
    <circle cx="12" cy="7" r="4" />
  </svg>
);

/** The words and pictures this header shows: the site's own menu, logo and accounts (app/layout.tsx). */
export interface DropHeaderProps {
  name: string;
  logo: SiteImage | null;
  /** The owner's uploaded logo (Admin → Menus), shown instead of the site's own. */
  ownLogo?: NonNullable<SiteMenus['headerInfo']>['logo'];
  nav: MenuLink[];
  instagram: string | null;
  /** The site's style has a night mode and its Light / Dark switch on. */
  themeToggle: boolean;
  /** The current collection's slug, so its own pages mark the shop's link (lib/nav-active.ts). */
  currentMenu?: string | null;
}

export default function Header({ name, logo, ownLogo: savedLogo, nav: saved, instagram, themeToggle, currentMenu }: DropHeaderProps) {
  const pathname = usePathname() ?? '/';
  const brand = useSite();
  // In the page editor's preview the menu can be dragged into a new order, shown at once (as in components/Header.tsx).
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
  // Links for this page (Admin → Menus: every page, the home page only or the others only), each with its place in
  // the whole menu, so a drag moves the right one.
  const home = pathname === '/' || pathname === '/builder/home';
  const links = nav.map((l, i) => ({ ...l, i })).filter((l) => showsOn(l, home));
  const current = (href: string) =>
    navLinkActive(href, pathname, { slug: currentMenu, shopHref: shopWords(brand).backHref, nav }) ? ('page' as const) : undefined;
  // The phone menu has its own Home link, unless the owner's menu already has one.
  const drawerShop = [...(links.some((l) => l.href === '/') ? [] : [{ href: '/', label: 'Home', i: -1 }]), ...links.slice(0, 1)];
  const drawerRest = links.slice(1);
  const ownLogo = useShownLogo(savedLogo);
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const mobileSearchRef = useRef<HTMLInputElement>(null);
  const hamburgerRef = useRef<HTMLButtonElement>(null);
  const searchToggleRef = useRef<HTMLButtonElement>(null);
  const drawerPanelRef = useRef<HTMLDivElement>(null);
  const drawerWasOpen = useRef(false);
  const { count: cartCount, hydrated: cartHydrated, subtotal } = useCart();
  const { data: session, status: authStatus } = useSession();
  const role = authStatus === 'authenticated' ? session?.user?.role : undefined;
  const accountHref =
    role === 'admin' ? '/admin' : role === 'customer' ? '/account' : '/login';
  const accountLabel =
    role === 'admin' ? 'Admin' : role === 'customer' ? 'Account' : 'Sign in';

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus();
  }, [searchOpen]);

  useEffect(() => {
    if (menuOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => { document.body.style.overflow = ''; };
  }, [menuOpen]);

  const closeMenu = useCallback(() => setMenuOpen(false), []);

  // Drawer a11y: move focus in, trap Tab, close on Escape, restore focus on close.
  useEffect(() => {
    if (!menuOpen) {
      if (drawerWasOpen.current) hamburgerRef.current?.focus();
      drawerWasOpen.current = false;
      return;
    }
    drawerWasOpen.current = true;
    const panel = drawerPanelRef.current;
    const focusables = () =>
      Array.from(
        panel?.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled])') ?? []
      );
    focusables()[0]?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
        return;
      }
      if (e.key !== 'Tab') return;
      const items = focusables();
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [menuOpen]);

  const closeSearch = useCallback(() => {
    setSearchOpen(false);
    searchToggleRef.current?.focus();
  }, []);

  return (
    <>
      <header className={styles.header} data-scrolled={scrolled}>
        <div className={`site-container ${styles.topBar}`}>
          <button
            ref={hamburgerRef}
            onClick={() => setMenuOpen(true)}
            aria-label="Open navigation menu"
            className={styles.hamburger}
          >
            <span className={styles.hamburgerLine} />
            <span className={styles.hamburgerLine} />
            <span className={`${styles.hamburgerLine} ${styles.hamburgerLineShort}`} />
          </button>

          <Link href="/" title={`${name} — Home`} className={styles.logoLink}>
            {ownLogo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={ownLogo.src} alt={name} height={ownLogo.height} className={styles.ownLogoImg} style={{ height: ownLogo.height }} />
            ) : logo ? <Image src={logo.src} alt={name} width={logo.width} height={logo.height} priority className={styles.logoImg} /> : <span>{name}</span>}
          </Link>

          <nav className={styles.desktopNav} aria-label="Main navigation" data-nav="header">
            {links.map(({ href, label, i }) => (
              <Link key={`${i}-${href}`} href={href} data-nav-item={i} aria-current={current(href)} className="nav-link hover-underline">
                {label}
              </Link>
            ))}
          </nav>

          <div className={styles.rightIcons}>
            {instagram && (
              <a
                href={instagram}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Instagram"
                title="Instagram"
                className={styles.iconLink}
              >
                <InstagramMark size={18} />
              </a>
            )}

            <button
              ref={searchToggleRef}
              onClick={() => setSearchOpen((v) => !v)}
              aria-label={searchOpen ? 'Close search' : 'Open search'}
              aria-expanded={searchOpen}
              className={styles.iconButton}
            >
              {searchOpen ? <CloseIcon /> : <SearchIcon />}
            </button>

            {themeToggle && <ThemeToggle />}

            <Link
              href={accountHref}
              aria-label={accountLabel}
              title={accountLabel}
              className={styles.iconLink}
            >
              <UserIcon />
              <span className={styles.accountLabel}>{accountLabel}</span>
            </Link>

            <Link href="/cart" aria-label={cartName(cartHydrated ? cartCount : 0)} className={styles.iconLink}>
              <CartIcon />
              <span className={styles.cartLabel} suppressHydrationWarning>
                {cartHydrated ? cartCount : 0}
              </span>
            </Link>
          </div>
        </div>

        {searchOpen && (
          <div className={styles.searchPanel}>
            <form
              action="/products"
              method="get"
              role="search"
              onKeyDown={(e) => {
                if (e.key === 'Escape') closeSearch();
              }}
              className={`site-container ${styles.searchForm}`}
            >
              <label htmlFor="header-search" className="sr-only">
                Search products
              </label>
              <input
                ref={searchInputRef}
                id="header-search"
                type="text"
                name="search"
                placeholder="Search products…"
                autoComplete="off"
                className={styles.searchInput}
              />
              <button type="submit" aria-label="Submit search" className={styles.searchSubmit}>
                <SearchIcon />
              </button>
            </form>
          </div>
        )}
      </header>

      {menuOpen && (
        <div
          className={styles.drawer}
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
        >
          <div className={styles.backdrop} onClick={closeMenu} aria-hidden="true" />

          <div className={styles.drawerPanel} ref={drawerPanelRef}>
            <div className={styles.drawerHeader}>
              <Link href="/" onClick={closeMenu} className={styles.logoLink}>
                {ownLogo ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={ownLogo.src} alt={name} height={28} className={styles.drawerLogoImg} />
                ) : logo ? <Image src={logo.src} alt={name} width={logo.width} height={logo.height} className={styles.drawerLogoImg} /> : <span>{name}</span>}
              </Link>
              <button
                onClick={closeMenu}
                aria-label="Close navigation menu"
                className={styles.drawerCloseBtn}
              >
                <CloseIcon />
              </button>
            </div>

            <div className={styles.mobileSearchWrap}>
              <form
                action="/products"
                method="get"
                role="search"
                className={styles.mobileSearchForm}
              >
                <label htmlFor="mobile-search" className="sr-only">
                  Search products
                </label>
                <SearchIcon />
                <input
                  ref={mobileSearchRef}
                  id="mobile-search"
                  type="text"
                  name="search"
                  placeholder="Search…"
                  autoComplete="off"
                  className={styles.mobileSearchInput}
                />
              </form>
            </div>

            <nav aria-label="Mobile navigation" className={styles.drawerNav}>
              <p className={styles.drawerGroup}>Shop</p>
              {drawerShop.map(({ href, label, i }) => (
                <Link key={`${i}-${href}`} href={href} aria-current={current(href)} onClick={closeMenu} className={styles.drawerLink}>
                  {label}
                </Link>
              ))}

              {drawerRest.length > 0 && <p className={styles.drawerGroup}>Company</p>}
              {drawerRest.map(({ href, label, i }) => (
                <Link key={`${i}-${href}`} href={href} aria-current={current(href)} onClick={closeMenu} className={styles.drawerLink}>
                  {label}
                </Link>
              ))}

              <p className={styles.drawerGroup}>Your account</p>
              <Link href={accountHref} onClick={closeMenu} className={styles.drawerLink}>
                {accountLabel}
              </Link>

              <Link href="/cart" onClick={closeMenu} className={styles.drawerCartLink}>
                <span>Cart</span>
                <span className={styles.drawerCartMeta} suppressHydrationWarning>
                  {cartHydrated ? `${cartCount} · ${formatPrice(subtotal)}` : '0 · $0.00'}
                </span>
              </Link>
            </nav>

            {themeToggle && (
              <div className={styles.drawerThemeRow}>
                <span className={styles.drawerThemeLabel}>Theme</span>
                <ThemeToggle labeled />
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
