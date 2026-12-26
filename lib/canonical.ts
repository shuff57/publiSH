// A page's canonical address (<link rel="canonical">): the site's public address plus the page's path, with no query.
// Only while the site is open to search, the same rule robots.txt and the sitemap follow (lib/sitemap.ts openToSearch:
// live in production, or a live trial). A preview or a closed site carries none: its pages answer noindex and robots.txt
// shuts everything out, and a canonical beside them would send search engines a mixed message. A page hidden from search
// on its own (noindex) never carries one either (lib/page-meta.ts).
import type { Metadata } from 'next';
import { getD1 } from './db';
import { siteOrigin } from './page-meta';
import { openToSearch } from './sitemap';

/**
 * Whether this site's pages carry a canonical right now: exactly when robots.txt is open (the same function, so the two
 * never disagree, a failed read of the Go Live switch included). Anything else that throws carries none.
 */
export async function canonicalOn(db: D1Database = getD1()): Promise<boolean> {
  return openToSearch(db).catch(() => false);
}

/** `alternates.canonical` for a page at `path` ("/", "/about"), or nothing while the site is closed to search. */
export async function canonicalAlternates(path: string, db?: D1Database): Promise<Pick<Metadata, 'alternates'>> {
  return (await canonicalOn(db)) ? { alternates: { canonical: `${siteOrigin()}${path}` } } : {};
}
