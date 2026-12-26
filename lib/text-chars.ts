// Characters that don't belong in a line of plain text someone types. No imports, so browser and server code can share it.

/**
 * Control characters, C0 and C1 (U+0080-U+009F, NEL U+0085 among them), and the Unicode line and paragraph
 * separators: anything a mail header or a line of text could be broken at. JavaScript's \s matches none of the C1 set.
 */
export const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

/** Invisible characters: zero-width spaces and joiners, word joiners, the byte-order mark, and bidi controls (which can reorder text on screen). */
export const INVISIBLE_CHARS = /[\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/;

/** One line of typed text: control characters become spaces, invisible ones go, spaces are squeezed. */
export const typedLine = (s: string) =>
  s
    .replace(new RegExp(`${CONTROL_CHARS.source}+`, 'g'), ' ')
    .replace(new RegExp(INVISIBLE_CHARS.source, 'g'), '')
    .replace(/\s+/g, ' ')
    .trim();
