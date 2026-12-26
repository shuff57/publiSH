'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { liftPlus } from '@/components/LiftPlus';
import type { PointerEvent } from 'react';
import Image from 'next/image';
import Link from '@/components/SiteLink';
import { usePathname } from 'next/navigation';
import { CircleHalf, HandbagSimple, List, UserCircle, X } from '@phosphor-icons/react';
import { currentMode, flipMode, subscribeMode, switchLabel } from '@/lib/theme-mode';
import { useCart } from '@/lib/cart';
import { DEFAULT_MENUS, fieldParts, showsOn, type MenuLink, type SiteMenus } from '@/lib/site-menus';
import LiveDate from '@/components/LiveDate';
import { navLinkActive } from '@/lib/nav-active';
import { useShownLogo } from '@/lib/preview-logo';
import { shopWords } from '@/lib/shop-words';
import type { VisitInfo } from '@/lib/visit';
import styles from './Header.module.css';
import { useSite } from '@/components/SiteProvider';

/** For a header without the switch: nothing to watch. */
const noSubscription = () => () => {};

/** A link to where they are already: the browser does nothing for it, so go to the top, or to the part it names ("/#menu"). */
function toPart(href: string, pathname: string) {
  const [path, part] = href.split('#');
  if ((path || pathname) !== pathname) return;
  if (!part) return window.scrollTo(0, 0);
  if (window.location.hash === `#${part}`) requestAnimationFrame(() => document.getElementById(part)?.scrollIntoView());
}

/**
 * `nav`: the header menu from Admin → Pages → Menus (read in app/layout.tsx). `themeToggle`: the site's style has a
 * night mode and its Light / Dark switch on (SiteTheme.toggle). `currentMenu`: the current collection's slug, so its
 * own pages under /menus underline the shop's link rather than Past menus (lib/nav-active.ts). `ownCss`: a site with its
 * own CSS keeps its marks as they were. `visit` and `contact`: where and when, and the page that says it, for the line under the bar on Home on
 * a phone.
 */
export default function Header({ nav: saved = DEFAULT_MENUS.header, themeToggle = false, info, today, currentMenu, ownCss = false, visit = null, contact = '/custom' }: { nav?: MenuLink[]; themeToggle?: boolean; info?: SiteMenus['headerInfo']; today?: { date: string; year: string }; currentMenu?: string | null; ownCss?: boolean; visit?: VisitInfo | null; contact?: string }) {
  const pathname = usePathname() ?? '/';
  const brand = useSite();
  // A site with nothing for sale (SiteConfig.noShop) has no cart, and no account unless people book classes;
  // one that takes orders by message (orderBy) has no cart.
  const cart = !brand.orderBy && !brand.noShop;
  // A site that takes orders by message has little on its account page, so the link to it waits in the footer.
  const account = !brand.orderBy && (!brand.noShop || !!brand.classes);
  // In the page editor's preview, the finished mark: an animated logo would draw itself again on every reload.
  const inEditor = pathname.startsWith('/builder/');
  // The finished file is cut close to the letters, without the room the print head moves in: it sits at the foot
  // of the animated logo's box, so the owner sees it the size visitors do.
  const still = inEditor && brand.logo?.src.endsWith('.svg') ? brand.wordmark : null;
  const logo = still && brand.logo ? { ...brand.logo, src: still.src } : brand.logo;
  const ownLogo = useShownLogo(info?.logo);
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
  // "214 Orchard Street" and "Alder Creek, CA 95000": two lines, or one with a comma.
  const [street = '', ...rest] = (visit?.address ?? '').split(/\s*[\n,]\s*/).filter(Boolean);
  const town = rest.join(', ');
  // The switch's name for screen readers follows the mode shown. The server doesn't know it (the visitor's choice or
  // device decides), so its page has no label and the visible word names the switch until the page is interactive.
  const mode = useSyncExternalStore(themeToggle ? subscribeMode : noSubscription, () => (themeToggle ? currentMode() : null), () => null);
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

  // A link can show on the home page only, or on the other pages only (Admin → Menus). The page editor's preview of
  // the home page (/builder/home) counts as the home page. Hidden links keep their place number, so a drag still
  // moves the right one.
  const home = pathname === '/' || pathname === '/builder/home';
  // A link to a part of this very page ("Shop" to /#menu): while that part is what they are looking at, it is the one marked,
  // not Home. A site with its own CSS keeps its marks as they were.
  const [spot, setSpot] = useState<string | null>(null);
  const parts = nav.filter((l) => showsOn(l, home) && l.href.startsWith(`${pathname}#`)).map((l) => l.href).join(' ');
  useEffect(() => {
    if (!parts || document.documentElement.hasAttribute('data-own-css')) return;
    let frame = 0;
    const look = () => {
      frame = 0;
      const line = window.innerHeight * 0.35;
      setSpot(parts.split(' ').find((href) => {
        const at = document.getElementById(href.slice(href.indexOf('#') + 1));
        const box = (at?.closest('section') ?? at)?.getBoundingClientRect();
        return !!box && box.top <= line && box.bottom > line;
      }) ?? null);
    };
    const later = () => { frame ||= requestAnimationFrame(look); };
    later();
    window.addEventListener('scroll', later, { passive: true });
    window.addEventListener('resize', later);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', later);
      window.removeEventListener('resize', later);
      setSpot(null);
    };
  }, [parts]);
  // A part of the page is "true", the page itself "page".
  const onProduct = /^\/(piece|booking)\//.test(pathname);
  const isActive = (href: string) => spot ? href === spot : ownCss && onProduct ? href === pathname :
    navLinkActive(href, pathname, { slug: currentMenu, shopHref: shopWords(brand).backHref, nav });

  const replayLogoOnHover = (event: PointerEvent<HTMLAnchorElement>) => {
    if (!inEditor && event.pointerType === 'mouse' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setLogoReplay((count) => count + 1);
    }
  };

  const notes = !!info && info.fields.length > 0;
  const brandLink = (
    <Link href="/" className={styles.wordmark} data-named={(!!ownLogo?.name) || undefined} data-part="header-brand" aria-label={`${brand.name}, home`} onPointerEnter={replayLogoOnHover} onClick={() => pathname === '/' && window.scrollTo(0, 0)}>
      {ownLogo ? (
        // The owner's own logo from Admin → Menus (an uploaded picture on this site), at the height they chose.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={ownLogo.src} alt="" height={ownLogo.height} style={{ height: ownLogo.height, width: 'auto' }} data-uploaded="" />
      ) : logo ? (
        <Image
          src={logoReplay === 0 || !logo.src.endsWith('.svg') ? logo.src : `${logo.src}?replay=${logoReplay}`}
          alt=""
          width={logo.width}
          height={logo.height}
          loading="eager"
          style={still ? { aspectRatio: `${logo.width} / ${logo.height}`, objectFit: 'contain', objectPosition: 'bottom' } : logo.recolor ? undefined : { filter: 'none' }}
        />
      ) : null}
      {(ownLogo ? ownLogo.name : !logo) && <span className={styles.textMark}>{liftPlus(brand.name)}</span>}
    </Link>
  );

  return (
    <>
    {/* data-part: stable hooks for a site's custom CSS (lib/custom-css.ts). */}
    <header className={styles.header} data-part="header">
      <div className={`site-container ${styles.bar}`} data-part="header-bar">
        {/* The notes beside the logo share its cell of the bar; without notes the logo stands alone, exactly as before
            header slots (a wrapper would re-centre a two-line wordmark). */}
        {notes ? (
          <div className={styles.brandArea}>
            {brandLink}
          {info && (
            // Short notes beside the logo (Admin → Menus), like a worksheet's "Name: … Date: …".
            <dl className={styles.fields} data-part="header-fields">
              {info.fields.map((f, i) => (
                <div key={i} className={styles.field} data-part="header-field">
                  {f.label && <dt data-part="header-field-label">{f.label}:</dt>}
                  <dd data-part="header-field-value">
                    {(() => {
                      const words = fieldParts(f.value).map((p, j) => (p.date ? <LiveDate key={j} year={p.date === 'year'} serverText={(p.date === 'year' ? today?.year : today?.date) ?? ''} /> : <span key={j}>{p.text}</span>));
                      // A note can link somewhere (Admin → Menus), e.g. the name back home.
                      return f.href ? (
                        <Link href={f.href} className={styles.fieldLink} data-part="header-field-link">
                          {words}
                        </Link>
                      ) : (
                        words
                      );
                    })()}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          </div>
        ) : (
          brandLink
        )}

        <nav className={styles.nav} aria-label="Main" data-nav="header" data-part="header-nav">
          {nav.map(({ href, label, button, show }, i) => showsOn({ show }, home) && (
            <Link
              key={`${i}-${href}`}
              href={href}
              data-nav-item={i}
              data-part="header-link"
              data-button={button ? '' : undefined}
              className={button ? `${styles.link} ${styles.linkBtn} btn` : styles.link}
              aria-current={isActive(href) ? (spot || (onProduct && href !== pathname) ? 'true' : 'page') : undefined}
              onClick={() => toPart(href, pathname)}
            >
              {label}
            </Link>
          ))}
        </nav>

        <div className={styles.actions} data-part="header-actions">
          {themeToggle && (
            // Both words are in the page and CSS shows the one for the other mode (Header.module.css), so the
            // server's page and the browser's agree whatever the visitor chose; the hidden one isn't read out.
            // Its spoken name says what it does ("Switch to dark mode"), once the page knows the mode.
            <button type="button" className={styles.modeBtn} data-part="theme-toggle" aria-label={mode ? switchLabel(mode) : undefined} onClick={() => flipMode()}>
              <CircleHalf size={16} weight="bold" aria-hidden="true" />
              <span className={styles.toDark}>Dark</span>
              <span className={styles.toLight}>Light</span>
            </button>
          )}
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
            {/* Three lines mean nothing to somebody new to them. */}
            <small className="plain-only" aria-hidden="true">{open ? 'Close' : 'Menu'}</small>
          </button>
        </div>
      </div>
    </header>

      {/* Open or closed, and where: what people come to a local business's site for, and otherwise at the end of a long page. On Home. */}
      {home && visit && (visit.address || visit.status) && (
        <Link href={contact} className={styles.visit} data-part="header-visit">
          {visit.status && <span>{visit.status.text}</span>}
          {visit.address ? <>
            <strong className="own-css-only">Where we are</strong>
            {/* The address itself; on a phone the street, which is the part that tells people where. */}
            <strong className="plain-only"><span className="sr-only">Where we are: </span>{street}{town && <span className={styles.town}>, {town}</span>}</strong>
          </> : <strong>Opening hours</strong>}
        </Link>
      )}

      {/* Outside <header>: its backdrop-filter would make it the containing block for this
          fixed sheet and squeeze it into the 60px bar. */}
      <div id="mobile-nav" className={styles.sheet} data-open={open} hidden={!open}>
        <nav aria-label="Main, mobile" className={styles.sheetNav}>
          {nav.map(({ href, label, show }, i) => showsOn({ show }, home) && (
            <Link
              key={`${i}-${href}`}
              href={href}
              className={styles.sheetLink}
              aria-current={isActive(href) ? (spot || (onProduct && href !== pathname) ? 'true' : 'page') : undefined}
              onClick={() => { setOpen(false); toPart(href, pathname); }}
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
