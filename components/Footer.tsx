import Image from 'next/image';
import Link from '@/components/SiteLink';
import { Butterfly, FacebookLogo, InstagramLogo, MastodonLogo, TiktokLogo, YoutubeLogo } from '@phosphor-icons/react/dist/ssr';
import type { Icon } from '@phosphor-icons/react';
import type { Network, SocialLink } from '@/lib/social-links';
import { DEFAULT_MENUS, type SiteMenus } from '@/lib/site-menus';
import styles from './Footer.module.css';
import { site } from '@/lib/site';
import { shopWords } from '@/lib/shop-words';
import { liftPlus } from '@/components/LiftPlus';
import VisitUs from '@/components/VisitUs';
import type { VisitInfo } from '@/lib/visit';
import { ORDER_POLICY_PATHS, hasOrderPolicies, hasShop } from '@/lib/legal';

const shopLinks = (w: ReturnType<typeof shopWords>) => [
  { href: w.backHref, label: w.current },
  { href: '/menus', label: w.past },
  { href: '/cart', label: 'Cart' },
  { href: '/account', label: 'Your account' },
];


/** Bluesky has no logo in the icon set; its own logo is a butterfly. */
export const SOCIAL_ICONS: Record<Network, Icon> = { instagram: InstagramLogo, facebook: FacebookLogo, tiktok: TiktokLogo, bluesky: Butterfly, mastodon: MastodonLogo, youtube: YoutubeLogo };

const LEGAL_LINKS = [
  { href: '/shipping', label: 'Shipping and pickup' },
  { href: '/returns', label: 'Returns' },
  { href: '/privacy', label: 'Privacy' },
  { href: '/terms', label: 'Terms' },
  { href: '/accessibility', label: 'Accessibility' },
];

/** `studio`: the middle column and the line under the logo, edited in Admin → Pages → Menus (read in app/layout.tsx). Shop and
 *  Policies stay fixed: the cart, the account and the legal pages must always be reachable. `social`: the
 *  site's accounts (Admin → Settings, lib/social-links.ts), as icons under the line. `visit`: the address, phone and
 *  hours (lib/visit-site.ts), so every page answers where and when. */
export default function Footer({ studio = DEFAULT_MENUS.footer, social = [], giftCards = false, visit = null }: { studio?: SiteMenus['footer']; social?: SocialLink[]; giftCards?: boolean; visit?: VisitInfo | null }) {
  const brand = site();
  const COLUMNS = [
    // A site with nothing for sale (SiteConfig.noShop) has no Shop column.
    ...(hasShop(brand) ? [{ id: 'shop', heading: shopWords(brand).heading, links: [...shopLinks(shopWords(brand)).filter((l) => !(brand.orderBy && l.href === '/cart')), ...(giftCards ? [{ href: '/gift-cards', label: 'Gift cards' }] : [])] }] : []),
    { id: 'studio', heading: studio.heading, links: studio.items },
    { id: 'policies', heading: 'Policies', links: hasOrderPolicies(brand) ? LEGAL_LINKS : LEGAL_LINKS.filter((l) => !ORDER_POLICY_PATHS.includes(l.href)) },
  ];
  // One row (Admin → Menus → footer layout "line"): the name and year, the note, and every link, the policies
  // included (they must always be reachable), each once.
  if (studio.layout === 'line') {
    const seen = new Set<string>();
    const all = COLUMNS.flatMap((c) => c.links).filter((l) => !seen.has(l.href) && seen.add(l.href));
    return (
      <footer className={`${styles.footer} ${styles.lineFooter}`} data-part="footer" data-layout="line">
        <div className={`site-container ${styles.line}`} data-part="footer-inner">
          <p className={styles.copyright} data-part="footer-copyright">
            {brand.name} &middot; {new Date().getFullYear()}
          </p>
          {studio.note && <p className={styles.note} data-part="footer-note">{studio.note}</p>}
          <nav aria-label="Footer" className={styles.lineLinks} data-part="footer-links">
            {all.map(({ href, label }, i) => (
              <Link key={`${i}-${href}`} href={href} className={styles.colLink} data-part="footer-link">
                {label}
              </Link>
            ))}
          </nav>
          <Credit />
        </div>
      </footer>
    );
  }
  return (
    // data-part: stable hooks for a site's custom CSS (lib/custom-css.ts).
    <footer className={styles.footer} data-part="footer">
      <div className={`site-container ${styles.inner}`} data-part="footer-inner">
        <div className={hasShop(brand) ? styles.grid : `${styles.grid} ${styles.gridThree}`}>
          <div data-part="footer-brand">
            {brand.wordmark ? (
              <Image className={styles.brand} src={brand.wordmark.src} alt={brand.name} width={brand.wordmark.width} height={brand.wordmark.height} style={brand.wordmark.recolor ? undefined : { filter: 'none' }} />
            ) : (
              <p className={styles.textMark}>{liftPlus(brand.name)}</p>
            )}
            {studio.tagline && <p className={styles.tagline} data-part="footer-tagline">{studio.tagline}</p>}
            {studio.note && <p className={styles.note} data-part="footer-note">{studio.note}</p>}
            {visit && <VisitUs info={visit} compact />}
            {social.length > 0 && (
              <ul className={styles.social} aria-label={`${brand.name} elsewhere`}>
                {social.map((l) => {
                  const I = SOCIAL_ICONS[l.network];
                  return (
                    <li key={l.network}>
                      {/* rel="me": the account and the site belong to the same people (Mastodon shows it as verified). */}
                      <a href={l.url} className={styles.socialLink} rel="me noopener noreferrer" target="_blank" aria-label={`${l.label} (opens in a new tab)`}>
                        <I size={20} aria-hidden="true" />
                      </a>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {COLUMNS.map((col) => (
            <nav key={col.id} aria-labelledby={`footer-${col.id}`} className={styles.col} data-part="footer-col" data-col={col.id}>
              <span id={`footer-${col.id}`} className={styles.colHeading}>{col.heading}</span>
              {col.links.map(({ href, label }, i) => (
                <Link key={`${i}-${href}`} href={href} className={styles.colLink} data-part="footer-link">
                  {label}
                </Link>
              ))}
            </nav>
          ))}
        </div>

        <div className={styles.bottom} data-part="footer-bottom">
          <p className={styles.copyright} data-part="footer-copyright">
            &copy; {new Date().getFullYear()} {brand.name}. All rights reserved.
          </p>
          <Credit />
        </div>
      </div>
    </footer>
  );
}

/** publiSH's maker, at the foot of every page. */
export function Credit() {
  return (
    <span className={styles.poweredBy} data-part="footer-credit" role="img" aria-label="Left Hand Designs">
      <svg
        viewBox="0 0 70 38.364581"
        xmlns="http://www.w3.org/2000/svg"
        role="img"
        aria-hidden="true"
        focusable="false"
      >
        <defs>
          <rect id="lhd-text-box" x="216.96218" y="106.02182" width="209.85762" height="37.162287" />
        </defs>
        <path
          fill="currentColor"
          stroke="currentColor"
          strokeWidth="0.638941"
          d="M 6.009426,26.82506 C 5.665824,26.48146 4.555253,23.05908 4.189145,21.21562 3.652771,18.51482 3.450912,14.87497 3.777121,13.78618 c 0.20821,-0.69494 1.050815,-1.46617 1.743921,-1.5962 0.289676,-0.0543 0.764099,-0.0354 1.054272,0.042 0.508955,0.13584 0.537336,0.1243 0.803614,-0.32701 0.452125,-0.7663 1.05224,-1.0586 2.012464,-0.98024 0.813135,0.0664 0.820227,0.0636 1.397285,-0.53767 0.654995,-0.68251 1.355332,-0.89949 2.132978,-0.66082 l 0.473088,0.14519 V 7.22518 c 0,-2.97065 0.06868,-3.27868 0.892284,-4.00181 1.025392,-0.9003 2.662529,-0.54976 3.338848,0.71491 0.306999,0.57407 0.310446,0.65012 0.350927,7.74085 0.03527,6.17802 0.06898,7.16109 0.245608,7.16109 0.1126,0 1.131688,-0.1312 2.26464,-0.29155 1.132951,-0.16035 2.355931,-0.26416 2.717731,-0.23067 1.648008,0.15252 2.655521,1.98152 1.942523,3.52638 -0.384265,0.83259 -0.727066,1.079 -3.093,2.22333 -1.189201,0.57518 -2.816384,1.48919 -3.615961,2.03113 l -1.453777,0.98536 h -5.357988 c -5.031827,0 -5.373766,-0.0158 -5.617152,-0.25916 z m 12.067289,-2.07232 c 0.767921,-0.51381 2.348266,-1.38943 3.51188,-1.94582 2.167756,-1.03652 2.565245,-1.3512 2.565245,-2.03085 0,-0.47741 -0.6279,-1.23643 -1.025453,-1.2396 -0.166082,-0.001 -1.570101,0.16784 -3.120041,0.37592 -2.343791,0.31465 -2.85527,0.34745 -3.039096,0.19489 -0.196574,-0.16314 -0.221022,-1.02183 -0.221022,-7.76268 0,-7.45615 -0.0047,-7.58523 -0.289599,-7.94742 -0.400501,-0.50915 -1.116229,-0.50915 -1.51673,0 C 14.661489,4.75366 14.6523,4.92002 14.6523,9.63999 v 4.87465 l -0.348754,0.15891 c -0.288166,0.13129 -0.397401,0.11487 -0.628778,-0.0945 -0.24368,-0.22053 -0.280025,-0.42995 -0.280025,-1.61357 0,-1.09214 -0.04818,-1.41709 -0.244525,-1.64912 -0.399461,-0.47209 -0.911569,-0.51445 -1.377621,-0.11396 l -0.403917,0.3471 -0.0464,1.9332 c -0.02552,1.06327 -0.111816,2.01203 -0.19177,2.10837 -0.200322,0.24137 -0.529504,0.21923 -0.833725,-0.0561 -0.212825,-0.1926 -0.255528,-0.44946 -0.255528,-1.53701 0,-1.11946 -0.03987,-1.34564 -0.279457,-1.58522 -0.38996,-0.38996 -0.899391,-0.35374 -1.247415,0.0887 -0.256933,0.32664 -0.289598,0.5599 -0.289598,2.06799 0,1.71554 -0.08495,2.03516 -0.540926,2.03516 -0.113067,0 -0.320564,-0.10406 -0.461104,-0.23125 C 7.016959,16.1871 6.96723,15.93074 6.96723,15.05606 c 0,-1.00683 -0.02685,-1.10715 -0.368165,-1.37563 -0.488387,-0.38416 -0.96565,-0.36577 -1.384793,0.0534 -0.318069,0.31808 -0.342708,0.44235 -0.339365,1.71168 0.0076,2.88398 0.458916,5.72515 1.348491,8.48906 0.273109,0.84855 0.524469,1.58997 0.558579,1.64761 0.03411,0.0576 2.27523,0.10479 4.980268,0.10479 h 4.918251 z"
        />
        <path
          fill="currentColor"
          stroke="currentColor"
          strokeWidth="0.638941"
          d="m 35.891344,10.04113 v 5.339268 H 34.215407 V 23.04818 H 28.1939 V 2.8034565 h 6.021507 V 10.04113 Z M 42.936211,2.8034565 V 10.121714 23.04818 H 36.914704 V 2.8034565 Z M 53.006663,8.6173257 V 23.04818 H 46.985156 V 2.8034565 h 7.845757 c 3.440861,0 6.135214,0.7811151 8.083058,2.3433453 2.313683,1.8687437 3.470524,4.4048957 3.470524,7.6084562 0,3.065135 -0.988753,5.566681 -2.96626,7.504637 -1.977507,1.937957 -4.523546,2.906935 -7.638119,2.906935 -0.365839,0 -0.964034,-0.01978 -1.794587,-0.05933 v -5.947351 h 0.964034 c 3.510075,0 5.265112,-1.468299 5.265112,-4.404896 0,-2.7586215 -1.725375,-4.1379323 -5.176124,-4.1379323 z"
        />
        <text
          transform="matrix(0.26458333,0,0,0.26458333,-49.715792,1.3337689)"
          fill="currentColor"
          style={{ fontSize: '26.6667px', fontFamily: "'Cambria Math', 'Cambria', serif", shapeInside: 'url(#lhd-text-box)', whiteSpace: 'pre' } as React.CSSProperties}
        >
          <tspan x="216.96289" y="130.09704">Left Hand Designs</tspan>
        </text>
      </svg>
    </span>
  );
}
