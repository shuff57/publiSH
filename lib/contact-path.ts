// Where a site's contact page lives (the built-in page "custom", laid out in Admin → Pages). Most sites keep it at
// /custom; a site rebuilt from an older site may serve it at /contact (SiteConfig.contactPath, owner 2026-12-11:
// "serve it at /contact"), and then /custom sends visitors on there (app/custom/page.tsx, 308). A drop store
// (lib/storefront.ts) always keeps it at /contact, where its own form is.
// A plain module: the editor in the browser reads it too.
import { isDropStore } from './storefront';

/** The addresses a contact page may have: a fixed list, never free text. */
export const CONTACT_PATHS = ['/custom', '/contact'] as const;
export type ContactPath = (typeof CONTACT_PATHS)[number];

/** The site's contact page address: '/contact' when the site says exactly that or is a drop store, else '/custom'. */
export function contactPathOf(s: { contactPath?: unknown; storefront?: unknown } | null | undefined): ContactPath {
  return s?.contactPath === '/contact' || (s && isDropStore(s)) ? '/contact' : '/custom';
}

/** A link to the contact page written as /custom (with a ?query or #part), moved to the site's own address. */
export function toContactPath(href: string, path: ContactPath): string {
  if (path === '/custom') return href;
  return /^\/custom(?=$|[?#])/.test(href) ? `/contact${href.slice('/custom'.length)}` : href;
}

/** A page's query again, for the address it moved to ('' when there is none). */
export function queryString(q: Record<string, string | string[] | undefined>): string {
  const out = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) for (const one of Array.isArray(v) ? v : v === undefined ? [] : [v]) out.append(k, one);
  const s = out.toString();
  return s ? `?${s}` : '';
}
