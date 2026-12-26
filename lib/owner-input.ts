// What the owner types or pastes into the board, read the way they meant it (docs/ux-council.md, Phase C).
// Pure functions, used by the board's fields (live) and by the routes (for real), so both agree.

const EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;

/**
 * An email address out of whatever was pasted: "Jane Doe <jane@example.com>", "mailto:jane@example.com",
 * quotes, a trailing full stop or comma, surrounding spaces, any case. Returns the bare address in lower
 * case, or null when there is no single address in it.
 */
export function cleanEmail(input: string): string | null {
  let s = String(input ?? '').trim();
  if (!s) return null;
  const angled = /<([^<>]+)>/.exec(s);
  if (angled) s = angled[1];
  s = s.replace(/^mailto:/i, '').replace(/^["'“”‘’\s]+|["'“”‘’\s.,;:]+$/g, '').trim();
  return EMAIL.test(s) ? s.toLowerCase() : null;
}

/**
 * A dollar amount out of what was typed: "250", "$250", "1,500.50", "1 500", "250 dollars", "USD 250",
 * "250.00 USD". Whole cents, or null for anything else (words, other currencies, zero, or more than
 * $10,000, a typo guard).
 */
export function readDollars(input: string): number | null {
  let s = String(input ?? '').trim().toLowerCase();
  s = s.replace(/^(usd|us\$)\s*/, '').replace(/\s*(usd|dollars?|bucks)$/, '').replace(/^\$\s*/, '').trim();
  // A space as the thousands separator ("1 500"), only in groups of three.
  if (/^\d{1,3}( \d{3})+(\.\d{1,2})?$/.test(s)) s = s.replace(/ /g, '');
  const m = /^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const cents = Number(m[1].replace(/,/g, '')) * 100 + Number((m[2] ?? '').padEnd(2, '0') || 0);
  return cents > 0 && cents <= 1_000_000 ? cents : null;
}

/** "$1,500.50" for 150050 cents. */
export const dollars = (cents: number) => `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

/** "Copper Kettle’s", "Ironleaf Barbers’": a name ending in s takes only the apostrophe. */
export function possessive(name: string): string {
  const n = name.trim();
  return /s$/i.test(n) ? `${n}’` : `${n}’s`;
}
