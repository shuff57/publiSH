// What the page lists (Admin → Pages, the editor's Pages panel) say under each page: a plain status, what is left to
// fix, and where visitors find it when that is a real address. No internal words ("original layout"), no patterns
// ("/piece/…"), and no template address the site doesn't serve (a no-shop site has no /menus).
import { factChecks, type FactValues } from '@/lib/builder/facts';
import type { PageDoc, SectionDefs } from '@/lib/builder/types';
import { pageChecks } from './checks';

/** A built-in page is live from the start (its original layout is what visitors see), so only a draft changes the words. */
export function builtInStatus(hasDraft: boolean): string {
  return hasDraft ? 'Unpublished changes' : 'Published';
}

/** A page of the owner's own: not on the site until its first publish. */
export function ownStatus(page: { isPublished: boolean; hasDraft: boolean }): string {
  return !page.isPublished ? 'Not on the site yet' : page.hasDraft ? 'Unpublished changes' : 'Published';
}

/** The address worth showing: a real path, not Home's "/" and not a pattern or a reserved one. */
export function showablePath(path: string): string | null {
  if (!path.startsWith('/') || path === '/' || path.includes('…') || path === '/not-found') return null;
  return path;
}

/**
 * Where a visitor finds a built-in page, or null when it has no address of its own on this site. The contact page is
 * at the site's contact address (/custom or /contact, lib/contact-path.ts). A main page counts only when the site
 * serves it (its links, components/site-sections/links.ts): a site without a shop has no past collections page.
 */
export function servedPath(page: { key: string; path: string; group: string }, site: { links: readonly { href: string }[]; contactPath: string }): string | null {
  const path = page.key === 'custom' ? site.contactPath : page.path;
  if (page.group !== 'pages' || path === '/') return path;
  return site.links.some((l) => l.href.split(/[?#]/)[0] === path) ? path : null;
}

/** The host a visitor types, from the site's address: "https://www.example.com/" → "www.example.com". */
export function hostOf(origin: string | null | undefined): string {
  if (!origin) return '';
  try {
    return new URL(origin).host;
  } catch {
    return '';
  }
}

/**
 * "Published · 2 to fix · example.com/maker": the status, what is left to fix (when known), then the address a visitor
 * types. With a host, Home is the host itself; without one, the path alone (and Home shows none).
 */
export function pageMeta(status: string, path?: string | null, opts: { host?: string; fixes?: number } = {}): string {
  const shown = path ? showablePath(path) : null;
  const address = opts.host ? (path === '/' ? opts.host : shown ? `${opts.host}${shown}` : null) : shown;
  return [status, opts.fixes ? `${opts.fixes} to fix` : '', address ?? ''].filter(Boolean).join(' · ');
}

/**
 * How many "fix" checks the editor's Checks panel shows for this page (components/site-sections/checks.ts and site
 * facts), from the doc the editor opens. null when it can't be told here the way the editor tells it: a page that is
 * still its built-in layout (no saved doc), or one with shared sections (the editor shows their own drafts).
 */
export function fixesOn(doc: PageDoc | null | undefined, facts: FactValues, defs: SectionDefs): number | null {
  if (!doc || doc.sections.some((s) => s.shared)) return null;
  return [...pageChecks(doc), ...factChecks(doc, facts, defs)].filter((c) => c.level === 'fix').length;
}
