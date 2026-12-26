// Matching for the admin's "Find anything" box (components/admin-ui/AdminSearch.tsx). It runs in the browser over
// the short list the server built for this site (lib/admin-search-items.ts), so it imports nothing.

export interface AdminSearchItem {
  href: string;
  label: string;
  /** Where it is, in a few words: shown under the label, and told apart from another result by it. */
  hint: string;
  /** Other words an owner might type for it. Never shown. */
  words?: string;
  /** Listed before anything is typed. */
  common?: boolean;
}

/** Words that say nothing about which place is meant. */
const FILLER = new Set(['a', 'an', 'the', 'my', 'our', 'your', 'to', 'how', 'do', 'i', 'can', 'of', 'on', 'for', 'is', 'and', 'where', 'change', 'edit', 'update']);

/** Lower case, no accents or apostrophes, plurals as singulars ("classes" and "hours" find "class" and "hour"). */
function wordsOf(text: string): string[] {
  return text
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\u0300-\u036f'’]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((w) => (w.endsWith('sses') ? w.slice(0, -2) : w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w));
}

/** How well one typed word fits: its own name counts for more than the other words for it. */
function fit(term: string, label: string[], other: string[]): number {
  if (label.includes(term)) return 8;
  if (label.some((w) => w.startsWith(term))) return 6;
  if (other.includes(term)) return 4;
  if (other.some((w) => w.startsWith(term))) return 2;
  return 0;
}

/** The items every typed word fits, best first. Nothing typed: the common ones. */
export function searchAdmin(items: readonly AdminSearchItem[], query: string, max = 8): AdminSearchItem[] {
  const all = wordsOf(query);
  if (!all.length) return items.filter((i) => i.common).slice(0, max);
  const meant = all.filter((w) => !FILLER.has(w));
  const terms = meant.length ? meant : all;
  return items
    .map((item, order) => {
      const label = wordsOf(item.label);
      const other = wordsOf(item.words ?? '');
      let score = 0;
      for (const term of terms) {
        const points = fit(term, label, other);
        if (!points) return { item, order, score: 0 };
        score += points;
      }
      // The name typed as it is written ("add a product") beats a name that only holds those words.
      if (wordsOf(item.label).join(' ').startsWith(all.join(' '))) score += 5;
      return { item, order, score };
    })
    .filter((r) => r.score)
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, max)
    .map((r) => r.item);
}
