// Tag limits and shapes (lib/contact-tags.ts), in a module with no imports so the admin's browser code can use them
// without pulling in the site's config.

/** At most this many tags on a site. */
export const TAG_MAX = 50;
/** A tag's name, in characters. */
export const TAG_NAME_MAX = 40;
/** "Tag everyone shown" tags at most this many people at once (owner, 2026-12-12). */
export const BULK_MAX = 500;

export interface Tag {
  id: number;
  name: string;
  /** People with it. */
  count: number;
}
