// Text that can always be put in an address or cut short. A lone half of a surrogate pair (half an emoji, from a cut or
// a bad paste) makes encodeURIComponent throw, and a plain .slice() can make one. No String.prototype.toWellFormed:
// this also runs in the browser, and older Safari has none.

/** `s` with every lone surrogate replaced by U+FFFD, as toWellFormed() does. */
export function wellFormed(s: string): string {
  return s.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDFFF]/g, (m) => (m.length === 2 ? m : '\uFFFD'));
}

/**
 * `s` cut to at most `max` UTF-16 units (the same limit .slice() kept, so stored lengths don't grow), never through an
 * emoji: a pair the cut would split is left out whole. Well formed.
 */
export function cutChars(s: string, max: number): string {
  const cut = wellFormed(s).slice(0, Math.max(0, max));
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}
