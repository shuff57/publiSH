// Paths on a site's own address that another app serves (lib/sites.ts otherPaths): lefthanddev.com's sign-up, apps and
// policies stay on its old host while the site serves the rest (zone routes, one exact path each). A link to one of
// them must be a plain <a> (components/SiteLink.tsx): Next.js's <Link> would prefetch it and route to it in the page,
// get the other app's HTML back, and only then load it in full.
//
// No imports: client components use it.

/** Each one a prefix of the path, as a zone route's `path*`; one ending in "/" leaves the bare path to the site. */
export const isOtherPathPrefix = (p: unknown): p is string => typeof p === 'string' && /^\/[a-z0-9][a-z0-9_.\-/]*$/i.test(p) && !p.includes('//') && !p.includes('..');

/**
 * Whether a link goes to a path another app serves. Only a path ("/…") or an http(s) address counts, matched on its
 * path whatever the host: Next.js routes an absolute address on the page's own origin in the page too, and a plain
 * <a> to any other host is what <Link> renders anyway. A "#…" or "?…" link, a relative one, or a site without
 * otherPaths: never.
 */
export function isOtherPath(href: unknown, otherPaths: readonly string[] | undefined): boolean {
  if (!otherPaths?.length || typeof href !== 'string') return false;
  if (!href.startsWith('/') && !/^https?:\/\//i.test(href)) return false;
  let path: string;
  try {
    path = new URL(href, 'http://site.invalid').pathname;
  } catch {
    return false;
  }
  return otherPaths.some((p) => isOtherPathPrefix(p) && path.startsWith(p));
}
