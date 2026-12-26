// Shop pages offered in link fields and menus (the owner's own pages are added to these).
// A plain module, so both the server pages and the client editor can import the list.
import { shopWords } from '@/lib/shop-words';
import type { SiteConfig } from '@/lib/sites';
import { contactPathOf } from '@/lib/contact-path';
export const SITE_LINKS = [
  { href: '/', label: 'Home' },
  { href: '/#menu', label: 'The menu' },
  { href: '/menus', label: 'Past menus' },
  { href: '/maker', label: 'The maker' },
  { href: '/custom', label: 'Bespoke pieces & repairs' },
  { href: '/custom?topic=repair', label: 'Ask about a repair' },
  { href: '/custom#form', label: 'Contact' },
  { href: '/shipping', label: 'Shipping' },
  { href: '/returns', label: 'Returns' },
];

/**
 * The pages offered in this site's link fields and menus, in its own words (lib/shop-words.ts): 4U3D's are
 * SITE_LINKS; any other site gets its shop, past collections, story and contact page, Classes when it has
 * them, and Shipping and Returns only when orders are paid on the site (lib/legal.ts hasOrderPolicies).
 */
export function siteLinks(s: Pick<SiteConfig, 'shopWords' | 'orderBy' | 'classes' | 'noShop' | 'contactPath'>): { href: string; label: string }[] {
  if (s.shopWords === 'menu') {
    // The fixed list, with Classes before Shipping once the site has them.
    return s.classes ? SITE_LINKS.flatMap((l) => (l.href === '/shipping' ? [{ href: '/classes', label: 'Classes' }, l] : [l])) : SITE_LINKS;
  }
  const w = shopWords(s);
  return [
    { href: '/', label: 'Home' },
    ...(w.backHref !== '/' && !s.noShop ? [{ href: w.backHref, label: w.current }] : []),
    ...(s.noShop ? [] : [{ href: '/menus', label: w.past }]),
    { href: '/maker', label: w.about },
    { href: contactPathOf(s), label: w.custom },
    ...(s.classes ? [{ href: '/classes', label: 'Classes' }] : []),
    ...(s.orderBy || s.noShop ? [] : [{ href: '/shipping', label: 'Shipping' }, { href: '/returns', label: 'Returns' }]),
  ];
}
