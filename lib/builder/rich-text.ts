// Rich text, kept as plain words with three marks: **bold**, *italic* and [a link](/page).
// Paragraphs are separated by a blank line. It is never treated as HTML: the renderer builds React
// elements from these tokens, so nothing pasted in can run as code or style the page.

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'b'; c: Inline[] }
  | { t: 'i'; c: Inline[] }
  | { t: 'a'; href: string; c: Inline[] }
  /** ==words== set apart: a circled word, a brand's capitals (data-part="mark", styled by the site). */
  | { t: 'm'; c: Inline[] }
  | { t: 'br' };

/** Links may go to a page on this site, a #section, a secure website, an email or a phone number. */
export function safeHref(href: string): string | null {
  const h = href.trim();
  // No control characters anywhere (a NUL or a DEL is never part of an address a page means).
  if (/[\u0000-\u001f\u007f]/.test(h)) return null;
  // A path on this site: never "//" or "/\…" (browsers read both as another site), and no backslash anywhere.
  if (/^\/(?![/\\])[^\s\\]*$/.test(h) || /^#[\w-]+$/.test(h)) return h;
  if (/^https:\/\/[^\s/]+\.[^\s]+$/i.test(h)) return h;
  if (/^mailto:[^\s@]+@[^\s@]+$/i.test(h)) return h;
  if (/^tel:\+?[\d\s().-]{5,}$/i.test(h)) return h;
  return null;
}

export function paragraphs(src: string): string[] {
  return src
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}

/** Parses one paragraph. Unclosed or unsafe marks are left as the words that were typed. */
export function parseInline(src: string): Inline[] {
  const out: Inline[] = [];
  let buf = '';
  const flush = () => {
    if (buf) out.push({ t: 'text', v: buf });
    buf = '';
  };
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\n') {
      flush();
      out.push({ t: 'br' });
      i++;
      continue;
    }
    if (src.startsWith('==', i)) {
      const end = src.indexOf('==', i + 2);
      if (end > i + 2) {
        flush();
        out.push({ t: 'm', c: parseInline(src.slice(i + 2, end)) });
        i = end + 2;
        continue;
      }
      // Not closed: the typed "==" stays as words.
    } else if (src.startsWith('**', i)) {
      const end = src.indexOf('**', i + 2);
      if (end > i + 2) {
        flush();
        out.push({ t: 'b', c: parseInline(src.slice(i + 2, end)) });
        i = end + 2;
        continue;
      }
    } else if (ch === '*') {
      const end = src.indexOf('*', i + 1);
      if (end > i + 1 && src[i + 1] !== ' ') {
        flush();
        out.push({ t: 'i', c: parseInline(src.slice(i + 1, end)) });
        i = end + 1;
        continue;
      }
    } else if (ch === '[') {
      const m = /^\[([^\]\n]+)\]\(([^)\s]+)\)/.exec(src.slice(i));
      const href = m ? safeHref(m[2]) : null;
      if (m && href) {
        flush();
        out.push({ t: 'a', href, c: parseInline(m[1]) });
        i += m[0].length;
        continue;
      }
    }
    buf += ch;
    i++;
  }
  flush();
  return out;
}

/** The words alone, without marks (for search titles, alt text and the section list). */
export function plainText(src: string): string {
  const walk = (n: Inline[]): string => n.map((x) => (x.t === 'text' ? x.v : x.t === 'br' ? ' ' : walk(x.c))).join('');
  return paragraphs(src).map((p) => walk(parseInline(p))).join(' ');
}

/** ==words== marks in a line of words (a heading, a label): the words and which of them are set apart. */
export function markedParts(src: string): { text: string; marked: boolean }[] {
  const out: { text: string; marked: boolean }[] = [];
  let rest = src;
  for (;;) {
    const a = rest.indexOf('==');
    const b = a < 0 ? -1 : rest.indexOf('==', a + 2);
    if (a < 0 || b < 0 || b === a + 2) break;
    if (a > 0) out.push({ text: rest.slice(0, a), marked: false });
    out.push({ text: rest.slice(a + 2, b), marked: true });
    rest = rest.slice(b + 2);
  }
  if (rest) out.push({ text: rest, marked: false });
  return out;
}

/** A line of words without its ==marks== (for search titles and the section list). */
export const stripMarks = (src: string) => markedParts(src).map((p) => p.text).join('');
