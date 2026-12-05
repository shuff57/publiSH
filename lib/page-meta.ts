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

/** The first photo a visitor sees on the page (visible sections, in order), or ''. */
export function firstPhoto(doc: PageDoc): string {
  for (const sec of doc.sections) {
    if (sec.hidden) continue;
    for (const v of Object.values(sec.content)) {
      if (Array.isArray(v)) {
        const item = v.find((it) => typeof it.image === 'string' && it.image);
        if (item) return item.image as string;
      }
    }
    for (const key of ['image', 'cover']) {
      const v = sec.content[key];
      if (typeof v === 'string' && v) return v;
    }
  }
  return '';
}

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
 */
export function pageMetadata(o: { title?: string; description?: string; shareImage?: string; doc?: PageDoc; path: string }): Metadata {
  const origin = siteOrigin();
  const description = o.description?.trim() || undefined;
  const image = shareImageUrl(o.shareImage || (o.doc ? firstPhoto(o.doc) : ''), origin);
  return {
    ...(o.title ? { title: o.title } : {}),
    ...(description ? { description } : {}),
    openGraph: {
      title: o.title ? `${o.title} | ${site().name}` : site().name,
      description: description ?? siteDescription(),
      type: 'website',
      url: `${origin}${o.path}`,
      siteName: site().name,
      ...(image ? { images: [{ url: image }] } : {}),
    },
    twitter: { card: image ? 'summary_large_image' : 'summary' },
  };
}
