// What search engines and link previews (messages, social posts) show for a page built in Admin → Pages:
// its search description and share picture from Page settings, or the page's first photo.
import type { Metadata } from 'next';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import type { PageDoc } from './builder/types';
import { LEGAL } from './legal';
import { site } from './site';

/** The site's default search description (lib/sites.ts). */
export function siteDescription(): string {
  return site().description;
}

import { firstPhoto } from './page-meta-photo';

export { firstPhoto };

/** This deployment's own address (staging shares links to staging), falling back to the shop's. */
export function siteOrigin(): string {
  try {
    const url = (getCloudflareContext().env as { NEXT_PUBLIC_SITE_URL?: string }).NEXT_PUBLIC_SITE_URL;
    if (url && /^https:\/\//.test(url)) return url.replace(/\/$/, '');
  } catch {
    // Outside the Worker (tests, a bare `next start`).
  }
  return LEGAL.siteUrl;
}

/** An absolute link to a share picture. Uploads are resized to 1200 wide (lib/image-widths.ts). */
export function shareImageUrl(src: string, origin = siteOrigin()): string | null {
  if (!src) return null;
  if (/^https:\/\//.test(src)) return src;
  if (!src.startsWith('/')) return null;
  return `${origin}${src}${src.startsWith('/api/images/') ? `${src.includes('?') ? '&' : '?'}w=1200` : ''}`;
}

/**
 * Metadata for a built page. Next.js merges `openGraph` shallowly, so this returns the whole object
 * (title, description, type, picture) rather than only the parts that changed.
 * `canonical`: the site is open to search (lib/canonical.ts canonicalOn), so the page names its canonical address. Never
 * on a page hidden from search on its own (`noindex`).
 * `noindex`: "Hide this page from search" (Page settings). Only ever adds noindex: a page that is not hidden
 * says nothing, so it never overrides what the rest of the site says.
 * `searchTitle`: the page's own search title (Page settings; migration 0114): the whole title, without the
 * " | Site" the layout's template adds, and the share title too unless the page has its own.
 * `shareTitle` / `shareDescription`: what a link preview shows (Page settings → Share title, Share text; migration 0117), instead
 * of the search title and search description. Search engines still get those.
 */
export function pageMetadata(o: { title?: string; searchTitle?: string; shareTitle?: string; shareDescription?: string; description?: string; shareImage?: string; doc?: PageDoc; path: string; canonical?: boolean; noindex?: boolean }): Metadata {
  const origin = siteOrigin();
  const own = o.searchTitle?.trim() || undefined;
  const description = o.description?.trim() || undefined;
  const shareTitle = o.shareTitle?.trim() || own || (o.title ? `${o.title} | ${site().name}` : site().name);
  const shareDescription = o.shareDescription?.trim() || description || siteDescription();
  const image = shareImageUrl(o.shareImage || (o.doc ? firstPhoto(o.doc) : ''), origin);
  return {
    ...(own ? { title: { absolute: own } } : o.title ? { title: o.title } : {}),
    ...(description ? { description } : {}),
    ...(o.canonical && !o.noindex ? { alternates: { canonical: `${origin}${o.path}` } } : {}),
    openGraph: {
      title: shareTitle,
      description: shareDescription,
      type: 'website',
      url: `${origin}${o.path}`,
      siteName: site().name,
      ...(image ? { images: [{ url: image }] } : {}),
    },
    // Next.js fills the twitter: title and description in from openGraph (the share title and text).
    twitter: { card: image ? 'summary_large_image' : 'summary' },
    // Links on it may still be followed: the rest of the site is not hidden.
    ...(o.noindex ? { robots: { index: false, follow: true } } : {}),
  };
}
