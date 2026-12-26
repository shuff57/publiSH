// What a page passes its share buttons (lib/share-buttons.ts), worked out on the server: the page's own public
// address (the site's address and the route's path, never the visitor's URL, so a ?code=, a preview token or
// someone else's utm tags never end up in a share), its name, and a photo for Pinterest.
import { shareImageUrl, siteOrigin } from './page-meta';
import { site } from './site';
import { getShareSettings, shareableUrl, type ShareSettings, type ShareTarget } from './share-buttons';

/** A path on this site with nothing after it: letters, digits, dashes, dots and slashes. */
const PATH = /^\/[A-Za-z0-9._~\-/%]*$/;

/**
 * The share target for a page, or null when share buttons are off (or `where` is unticked), on publiSH's own
 * showcase (no database), or when the address can't be shared. `where`: a product or class page, which the
 * owner can leave out in Settings; any other page shows them only where the owner added a Share section.
 */
export async function shareTarget(
  db: D1Database,
  page: { path: string; title: string; image?: string; where?: keyof Omit<ShareSettings, 'on'> },
): Promise<ShareTarget | null> {
  if (site().showcase) return null;
  if (!PATH.test(page.path) || page.path.startsWith('//')) return null;
  const settings = await getShareSettings(db);
  if (!settings.on || (page.where && !settings[page.where])) return null;
  const origin = siteOrigin();
  const url = shareableUrl(`${origin}${page.path}`);
  if (!url) return null;
  const image = page.image ? (shareImageUrl(page.image, origin) ?? undefined) : undefined;
  return { url, title: page.title, ...(image ? { image } : {}) };
}
