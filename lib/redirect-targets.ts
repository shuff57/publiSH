// Where a moved address may send visitors, as the admin offers it: the site's own built-in pages (the same
// list as link fields and menus, components/site-sections/links.ts) or one of the owner's pages. Never a
// typed-in address or another site, so a row can't be used to send people somewhere else.
import { siteLinks } from '@/components/site-sections/links';
import { site } from '@/lib/site';
import type { RedirectTarget } from '@/lib/redirects';

/**
 * Reads a "send visitors to" choice: an href from the site's links ("/", "/maker") or an own page's
 * address ("/gift-guide", kept by page so it follows later moves). Empty means "nowhere" (null).
 * `except` is the page being deleted or unpublished, which can't be its own destination.
 */
export async function readTarget(db: D1Database, value: unknown, except?: string): Promise<{ ok: true; to: RedirectTarget | null } | { ok: false; error: string }> {
  if (value === undefined || value === null || value === '') return { ok: true, to: null };
  if (typeof value !== 'string') return { ok: false, error: 'Pick a page on this site.' };
  if (siteLinks(site()).some((l) => l.href === value)) return { ok: true, to: { path: value } };
  const m = /^\/([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(value);
  // Only a page on the site: a draft nobody can see would leave its visitors at "Page not found".
  const page = m ? await db.prepare('SELECT key FROM site_pages WHERE slug = ? AND published IS NOT NULL').bind(m[1]).first<{ key: string }>() : null;
  if (!page || page.key === except) return { ok: false, error: 'Pick a page on this site.' };
  return { ok: true, to: { key: page.key } };
}
