// The search result preview in Page settings (decided 2026-12-12, SEO gaps item 2): roughly what Google shows
// for a page, from what the owner is typing. An approximation on purpose: Google cuts by width, not
// characters, and may rewrite the title or pick its own text. Pure functions, shared by the dialog and tests.

/** Google cuts a title at about this many characters. */
export const TITLE_CUT = 60;
/** And a description at about this many (components/site-sections/checks.ts DESCRIPTION_MAX). */
export const DESCRIPTION_CUT = 160;

/**
 * `text` cut to at most `max` characters with "…" added when it is longer, at a space when one is in the last
 * quarter (so no word is split there).
 */
export function cutText(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const room = t.slice(0, max - 1);
  const space = room.lastIndexOf(' ');
  return `${(space >= max * 0.75 ? room.slice(0, space) : room).replace(/[\s,.;:–—-]+$/, '')}…`;
}

/**
 * The page's title in the browser and in results: its own search title when it has one (Page settings, lib/page-meta.ts),
 * else "page | site", as app/layout.tsx's title template writes it. Home has no name of its own there, so it is the
 * site's name alone.
 */
export function resultTitle(pageTitle: string, siteName: string, home: boolean, searchTitle = ''): string {
  const own = searchTitle.replace(/\s+/g, ' ').trim();
  if (own) return own;
  const t = pageTitle.replace(/\s+/g, ' ').trim();
  return home || !t ? siteName : `${t} | ${siteName}`;
}

/** The address line: "example.com › about › faq", the way results show it. */
export function resultAddress(origin: string, path: string): string {
  let host = origin;
  try {
    host = new URL(origin).host;
  } catch {
    // Not a full address: show it as it is.
  }
  const parts = path.split('/').filter(Boolean);
  return [host.replace(/^www\./, ''), ...parts].join(' › ');
}

export interface ResultPreview {
  title: string;
  address: string;
  /** Null: no description, so Google picks text from the page itself. */
  description: string | null;
}

export function resultPreview(o: { pageTitle: string; siteName: string; home: boolean; origin: string; path: string; description: string; searchTitle?: string }): ResultPreview {
  const d = o.description.trim();
  return {
    title: cutText(resultTitle(o.pageTitle, o.siteName, o.home, o.searchTitle), TITLE_CUT),
    address: resultAddress(o.origin, o.path),
    description: d ? cutText(d, DESCRIPTION_CUT) : null,
  };
}
