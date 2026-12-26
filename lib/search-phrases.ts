// Search phrases (decided 2026-12-12, SEO gaps item 1): the 2–3 things a customer would type to find the
// business, and the town or area it serves, from Get started (lib/site-profile.ts). The Home page's Checks
// give a tip when its main heading and search description use none of them. Matching is deliberately
// plain: lower case, whole words, no stemming ("candle" does not match "candles"). Pure functions only.

/** Lower-case words: runs of letters and digits in any alphabet. Apostrophes join a word ("Kate's" → "kates"). */
export function words(text: string): string[] {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/['’]/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/** Whether `phrase`'s words appear in `text` together and in order, as whole words. An empty phrase never does. */
export function hasPhrase(text: string, phrase: string): boolean {
  const want = words(phrase);
  if (!want.length) return false;
  const have = words(text);
  for (let i = 0; i + want.length <= have.length; i++) {
    if (want.every((w, j) => have[i + j] === w)) return true;
  }
  return false;
}

/**
 * The part of an area answer a page would really say: the town before the first comma ("Chico, CA" →
 * "Chico"; "Butte County" stays whole). Empty when nothing is left.
 */
export function areaName(area: string): string {
  return area.split(',')[0].trim();
}

/** What Checks looks for: the phrases, then the area's town. Empty ones are left out. */
export function searchTerms(phrases: string[], area: string): string[] {
  return [...phrases.map((p) => p.trim()), areaName(area)].filter((t) => words(t).length > 0);
}

/** Whether any of `texts` uses any of `terms`. */
export function usesAnyTerm(texts: string[], terms: string[]): boolean {
  return texts.some((t) => terms.some((term) => hasPhrase(t, term)));
}
