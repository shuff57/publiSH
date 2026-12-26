/**
 * The order of the Add panel: the sections most pages use come first, in this order, and the niche ones
 * (boards, scenes, lists, dividers, share buttons, HTML) sit under "More sections". Every section stays; only
 * where it is offered changes. A section this list does not know is treated as an ordinary one and follows the known ones.
 */
export const COMMON_SECTIONS = [
  'text', 'imageText', 'photo', 'gallery', 'faq', 'contact', 'hours', 'features', 'reviews', 'map',
  'cta', 'hero', 'video', 'quote', 'newsletter', 'priceList', 'buttons', 'canvas',
];

export const MORE_SECTIONS = ['movableBoard', 'scene', 'feedList', 'numberedList', 'linkList', 'divider', 'spacer', 'share', 'htmlBlock'];

/** A tile key is a section type, or "type:starter" for one of its starters ("features:people"). */
const typeOf = (key: string) => key.split(':')[0];

export const isMoreSection = (key: string): boolean => MORE_SECTIONS.includes(typeOf(key));

/** Position among the common sections: a starter follows its section, an unknown section goes last. */
export function commonRank(key: string): number {
  const i = COMMON_SECTIONS.indexOf(typeOf(key));
  return i < 0 ? COMMON_SECTIONS.length : i;
}

/** Splits tiles into the common ones (in the order above) and the ones kept under "More sections". Neither list drops a tile. */
export function splitTiles<T extends { key: string }>(tiles: T[]): { common: T[]; more: T[] } {
  const common = tiles
    .map((t, i) => ({ t, i }))
    .filter(({ t }) => !isMoreSection(t.key))
    .sort((a, b) => commonRank(a.t.key) - commonRank(b.t.key) || a.i - b.i)
    .map(({ t }) => t);
  return { common, more: tiles.filter((t) => isMoreSection(t.key)) };
}

/** Good next parts for a page: what visitors most often look for and this page does not have yet. */
const GOOD_NEXT = ['faq', 'hours', 'contact', 'gallery', 'reviews', 'imageText'];

/** The first two of them, for somebody who has never built a page. None is picked twice, and none that cannot be added. */
export function goodNext<T extends { key: string; full: boolean }>(tiles: T[], has: string[]): T[] {
  return GOOD_NEXT.filter((type) => !has.includes(type)).map((type) => tiles.find((t) => t.key === type && !t.full)).filter((t): t is T => !!t).slice(0, 2);
}
