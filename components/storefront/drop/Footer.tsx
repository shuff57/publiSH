// A drop shop's footer (SiteConfig.storefront 'drop'): the name, its line, note and accounts, then Shop, the site's own
// column and Policies. The words come from Admin → Pages → Menus; the legal pages are always linked.
import Link from '@/components/SiteLink';
import { Credit, SOCIAL_ICONS } from '@/components/Footer';
import type { MenuLink, SiteMenus } from '@/lib/site-menus';
import type { SocialLink } from '@/lib/social-links';
import InstagramMark from './InstagramMark';
import styles from './Footer.module.css';

const SHOP_LINKS = [
  { href: '/products', label: 'All Products' },
  { href: '/cart', label: 'Cart' },
  { href: '/account', label: 'My Account' },
];

const LEGAL_LINKS = [
  { href: '/shipping', label: 'Shipping' },
  { href: '/returns', label: 'Returns & Refunds' },
  { href: '/privacy', label: 'Privacy Policy' },
  { href: '/terms', label: 'Terms of Service' },
];

export default function DropFooter({ name, menus, social, giftCards = false, copyright }: {
  name: string;
  menus: SiteMenus['footer'];
  /** The owner's accounts (Admin → Settings), Instagram first. */
  social: SocialLink[];
  /** Gift cards are on sale (lib/gift-cards.ts). */
  giftCards?: boolean;
  /** The site has published its own Copyright & Artwork page at /copyright. */
  copyright: boolean;
}) {
  const column = (id: string, heading: string, links: MenuLink[]) => (
    <nav aria-labelledby={`footer-${id}`} data-part="footer-col" data-col={id}>
      <span id={`footer-${id}`} className={styles.colHeading}>{heading}</span>
      {links.map(({ href, label }, i) => (
        <Link key={`${i}-${href}`} href={href} className={styles.colLink} data-part="footer-link">
          {label}
        </Link>
      ))}
    </nav>
  );
  return (
    <footer className={styles.footer} data-part="footer">
      <div className={`site-container ${styles.inner}`} data-part="footer-inner">
        <div className={styles.grid}>
          <div data-part="footer-brand">
            <p className={styles.brand}>{name}</p>
            {menus.tagline && <p className={styles.tagline} data-part="footer-tagline">{menus.tagline}</p>}
            {menus.note && <p className={styles.tagline} data-part="footer-note">{menus.note}</p>}
            {social.map((l) => {
              const Icon = SOCIAL_ICONS[l.network];
              return (
                <a key={l.network} href={l.url} target="_blank" rel="me noopener noreferrer" className={styles.socialLink}>
                  {l.network === 'instagram' ? <InstagramMark size={14} /> : <Icon size={14} weight="regular" aria-hidden="true" />}
                  {l.label}
                </a>
              );
            })}
          </div>
          {column('shop', 'Shop', giftCards ? [...SHOP_LINKS, { href: '/gift-cards', label: 'Gift cards' }] : SHOP_LINKS)}
          {column('studio', menus.heading, menus.items)}
          {column('policies', 'Policies', [
            ...LEGAL_LINKS,
            ...(copyright ? [{ href: '/copyright', label: 'Copyright & Artwork' }] : []),
            { href: '/accessibility', label: 'Accessibility' },
          ])}
        </div>
        <div className={styles.bottom} data-part="footer-bottom">
          <p className={styles.copyright} data-part="footer-copyright">
            &copy; {new Date().getFullYear()} {name}. All rights reserved.
          </p>
          <Credit />
        </div>
      </div>
    </footer>
  );
}
