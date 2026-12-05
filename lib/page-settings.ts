// Checks a page's settings (Admin → Pages → New page, and the editor's Page settings): a custom page's
// name and address, and for any shareable page the search description and share picture. Whether the
// address is free is checked against the database separately.
import { IMAGE_URL } from './catalog-validate';
import { slugFromTitle, slugProblem } from './page-slugs';

export interface PageShare {
  description: string;
  /** The picture shown when a link to the page is shared; empty = the page's first photo. */
  shareImage: string;
}

export interface PageSettings extends PageShare {
  title: string;
  slug: string;
}

export const MAX_DESCRIPTION = 200;

export function validatePageShare(body: unknown): { ok: true; value: PageShare } | { ok: false; error: string } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const description = typeof b.description === 'string' ? b.description.trim().replace(/\s+/g, ' ') : '';
  if (description.length > MAX_DESCRIPTION) return { ok: false, error: `The search description can be at most ${MAX_DESCRIPTION} characters.` };
  const shareImage = typeof b.shareImage === 'string' ? b.shareImage.trim() : '';
  if (shareImage && !IMAGE_URL.test(shareImage)) return { ok: false, error: 'That share picture link is not valid. Upload the picture again.' };
  return { ok: true, value: { description, shareImage } };
}

export function validatePageSettings(body: unknown): { ok: true; value: PageSettings } | { ok: false; error: string } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const title = typeof b.title === 'string' ? b.title.trim().replace(/\s+/g, ' ') : '';
  if (!title) return { ok: false, error: 'Give the page a name.' };
  if (title.length > 60) return { ok: false, error: 'The name can be at most 60 characters.' };
  const raw = typeof b.slug === 'string' && b.slug.trim() ? b.slug.trim().replace(/^\/+/, '').toLowerCase() : slugFromTitle(title);
  const problem = slugProblem(raw);
  if (problem) return { ok: false, error: problem };
  const share = validatePageShare(b);
  if (!share.ok) return share;
  return { ok: true, value: { title, slug: raw, ...share.value } };
}
