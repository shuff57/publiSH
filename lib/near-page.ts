// A mistyped address, answered with the page it was meant to be: /clases → Classes. Only pages the site's own menus name.
export interface NearLink { label: string; href: string }

const plain = (s: string) => {
  try {
    return decodeURIComponent(s).toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '');
  } catch {
    return '';
  }
};

/** How many letters to add, drop, change or swap to turn one word into the other. */
export function lettersApart(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/** The menu page an address most likely meant, by its address or its name in the menu; null when nothing is close. */
export function nearPage(path: string, links: readonly NearLink[]): NearLink | null {
  const typed = plain(path.split('/').find(Boolean) ?? '');
  if (typed.length < 3) return null;
  // One slip in a short word, two in a longer one: any looser and it guesses.
  const allowed = typed.length < 6 ? 1 : 2;
  let best: { link: NearLink; far: number } | null = null;
  for (const link of links) {
    if (!link.href.startsWith('/') || link.href === '/' || link.href === path) continue;
    for (const word of [plain(link.href.split(/[?#]/)[0]), plain(link.label)]) {
      if (word.length < 3) continue;
      const far = lettersApart(typed, word);
      if (far <= allowed && (!best || far < best.far)) best = { link, far };
    }
  }
  return best?.link ?? null;
}
