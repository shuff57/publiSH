// Checks a page's settings (Admin → Pages → New page, and the editor's Page settings): a custom page's
// name and address, and for any shareable page the search description and share picture. Whether the
// address is free is checked against the database separately.
import { IMAGE_URL } from './catalog-validate';
import { slugFromTitle, slugProblem } from './page-slugs';

export interface PageShare {
  description: string;
  /** The picture shown when a link to the page is shared; empty = the page's first photo. */
  shareImage: string;
  /** "Hide this page from search": noindex, and out of the sitemap. Left out (an older editor) keeps what is saved. */
  noindex?: boolean;
  /**
   * The page's whole title in search results, the browser tab and shares, instead of "Page | Site" (migration
   * 0114). Empty: the usual one. Left out (an older editor) keeps what is saved.
   */
  searchTitle?: string;
  /** The title a link preview shows (og:title), instead of the search title (migration 0117). Empty: that one. Left out keeps what is saved. */
  shareTitle?: string;
  /** The words a link preview shows (og:description), instead of the search description (migration 0117). Same rules. */
  shareDescription?: string;
}

export interface PageSettings extends PageShare {
  title: string;
  slug: string;
}

export const MAX_DESCRIPTION = 200;
/**
 * Search titles: Google shows about 60 characters (lib/search-preview.ts TITLE_CUT, and the preview cuts there); room
 * past that for a title a site already has (lefthanddev.com's home title is 72).
 */
export const MAX_SEARCH_TITLE = 80;
/** Share titles: the same room as a search title. */
export const MAX_SHARE_TITLE = 80;

export function validatePageShare(body: unknown): { ok: true; value: PageShare } | { ok: false; error: string } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const description = typeof b.description === 'string' ? b.description.trim().replace(/\s+/g, ' ') : '';
  if (description.length > MAX_DESCRIPTION) return { ok: false, error: `The search description can be at most ${MAX_DESCRIPTION} characters.` };
  const shareImage = typeof b.shareImage === 'string' ? b.shareImage.trim() : '';
  if (shareImage && !IMAGE_URL.test(shareImage)) return { ok: false, error: 'That share picture link is not valid. Upload the picture again.' };
  if (b.noindex !== undefined && typeof b.noindex !== 'boolean') return { ok: false, error: 'Invalid “Hide this page from search” value.' };
  if (b.searchTitle !== undefined && typeof b.searchTitle !== 'string') return { ok: false, error: 'Invalid search title.' };
  const searchTitle = typeof b.searchTitle === 'string' ? b.searchTitle.trim().replace(/\s+/g, ' ') : undefined;
  if (searchTitle && searchTitle.length > MAX_SEARCH_TITLE) return { ok: false, error: `The search title can be at most ${MAX_SEARCH_TITLE} characters.` };
  if (b.shareTitle !== undefined && typeof b.shareTitle !== 'string') return { ok: false, error: 'Invalid share title.' };
  if (b.shareDescription !== undefined && typeof b.shareDescription !== 'string') return { ok: false, error: 'Invalid share text.' };
  const shareTitle = typeof b.shareTitle === 'string' ? b.shareTitle.trim().replace(/\s+/g, ' ') : undefined;
  if (shareTitle && shareTitle.length > MAX_SHARE_TITLE) return { ok: false, error: `The share title can be at most ${MAX_SHARE_TITLE} characters.` };
  const shareDescription = typeof b.shareDescription === 'string' ? b.shareDescription.trim().replace(/\s+/g, ' ') : undefined;
  if (shareDescription && shareDescription.length > MAX_DESCRIPTION) return { ok: false, error: `The share text can be at most ${MAX_DESCRIPTION} characters.` };
  return {
    ok: true,
    value: {
      description,
      shareImage,
      ...(typeof b.noindex === 'boolean' ? { noindex: b.noindex } : {}),
      ...(searchTitle !== undefined ? { searchTitle } : {}),
      ...(shareTitle !== undefined ? { shareTitle } : {}),
      ...(shareDescription !== undefined ? { shareDescription } : {}),
    },
  };
}

/** `showcase`: on publiSH's own site, where a few more addresses are taken (lib/page-slugs.ts SHOWCASE_ONLY_SLUGS); `drop`: on a drop shop (DROP_ONLY_SLUGS). */
export function validatePageSettings(body: unknown, opts: { showcase?: boolean; drop?: boolean } = {}): { ok: true; value: PageSettings } | { ok: false; error: string } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const title = typeof b.title === 'string' ? b.title.trim().replace(/\s+/g, ' ') : '';
  if (!title) return { ok: false, error: 'Give the page a name.' };
  if (title.length > 60) return { ok: false, error: 'The name can be at most 60 characters.' };
  const raw = typeof b.slug === 'string' && b.slug.trim() ? b.slug.trim().replace(/^\/+/, '').toLowerCase() : slugFromTitle(title);
  const problem = slugProblem(raw, opts);
  if (problem) return { ok: false, error: problem };
  const share = validatePageShare(b);
  if (!share.ok) return share;
  return { ok: true, value: { title, slug: raw, ...share.value } };
}
