// Which header link is underlined (aria-current) on a page. A plain module, so the client header and tests share it.

const pathOf = (href: string) => href.split(/[?#]/)[0] || '/';

/**
 * Whether the header link `href` names the page at `pathname`.
 *
 * Every page under /menus is a past menu, except the current collection's own pages (its Artist's Pick page,
 * /menus/<current>/artist-pick). Those belong to the current collection, which lives on the shop's front
 * (`shopHref`, lib/shop-words.ts backHref, e.g. "/#menu"). So there the link to the shop's front is the one
 * underlined, never Past menus. `nav` is the header's links, so that when one of them is exactly `shopHref`
 * ("The menu", /#menu) only that one is underlined and not Home as well.
 */
export function navLinkActive(
  href: string,
  pathname: string,
  current?: { slug: string | null | undefined; shopHref: string; nav: readonly { href: string }[] }
): boolean {
  const slug = current?.slug;
  if (slug && (pathname === `/menus/${slug}` || pathname.startsWith(`/menus/${slug}/`))) {
    const exact = current.nav.some((l) => l.href === current.shopHref);
    return exact ? href === current.shopHref : pathOf(href) === pathOf(current.shopHref);
  }
  // A product's page belongs to the shop. Only a link that is the shop's own is marked: "Home" is not what they look at.
  if (current && pathname.startsWith('/piece/') && href === current.shopHref) return true;
  // A booking's own page belongs to the classes.
  if (pathname.startsWith('/booking/')) return href === '/classes';
  return href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
}
