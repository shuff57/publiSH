// The crafts of the makers directory (publish.lefthanddev.com/makers): a fixed list, decided by the owner on
// 2026-12-11. A maker picks one on their site's Admin → Settings → Makers market; each has its own page,
// /makers/<slug>. Used on both sides (the site's form and publiSH's pages), so it imports nothing.

export const CRAFTS = [
  { slug: 'candles', label: 'Candles', heading: 'Candle makers', who: 'candle makers' },
  { slug: 'wood', label: 'Wood', heading: 'Woodworkers', who: 'woodworkers' },
  { slug: '3d-printing', label: '3D printing', heading: '3D printing', who: 'makers who 3D print' },
  { slug: 'ceramics', label: 'Ceramics', heading: 'Ceramics', who: 'potters and ceramic makers' },
  { slug: 'textiles', label: 'Textiles', heading: 'Textiles', who: 'textile makers' },
  { slug: 'jewelry', label: 'Jewelry', heading: 'Jewelry makers', who: 'jewelry makers' },
  { slug: 'paper', label: 'Paper', heading: 'Paper', who: 'paper makers' },
  { slug: 'other', label: 'Other', heading: 'Other makers', who: 'makers of other things' },
] as const;

export type CraftSlug = (typeof CRAFTS)[number]['slug'];
export type Craft = (typeof CRAFTS)[number];

export const isCraft = (v: unknown): v is CraftSlug => CRAFTS.some((c) => c.slug === v);
export const craftOf = (slug: string): Craft | undefined => CRAFTS.find((c) => c.slug === slug);

/** How many listed makers it takes for the directory to show in publiSH's menu and sitemap (lib/makers-menu.ts). */
export const MAKERS_MENU_MIN = 3;

/** The directory's own pages: the list, the about page, the invitation to makers (app/makers/join) and one page per craft. */
export const MARKET_PATHS: readonly string[] = ['/makers', '/makers/about', '/makers/join', ...CRAFTS.map((c) => `/makers/${c.slug}`)];

/** One maker's page. The slug is publiSH's (the site key), never typed by anyone. */
export const MAKER_PAGE = /^\/makers\/m\/[a-z0-9-]{1,63}$/;
export const makerPath = (slug: string) => `/makers/m/${slug}`;

/** Said after a hosted shop's owner unticks the listing, until publiSH has read its "not listed" answer (Settings, Ask AI). */
export const MARKET_LEAVING = 'Ask AI comes back once the directory has taken your shop down (usually within a minute).';
