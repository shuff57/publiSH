import type { PageDoc, SectionDefs, FieldDef, Content, ListItem } from './types';
import { plainText } from './rich-text';

/** At most this much of the page goes to the AI. */
export const WORDS_MAX = 4000;

/**
 * Text boxes that hold an address, a code or a rule rather than words a visitor reads: by key (as lib/builder/facts.ts
 * NOT_WORDS, plus the feed and button boxes), and every box marked FieldDef.notWords (a feed's {field} templates).
 */
const NOT_WORDS = new Set(['url', 'href', 'video', 'code', 'when', 'snippet']);

const one = (s: unknown) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : '');

function fieldWords(fields: FieldDef[], c: Content | ListItem, out: string[]) {
  for (const f of fields) {
    if (f.kind !== 'list' && (f.notWords || NOT_WORDS.has(f.key))) continue;
    const v = (c as Record<string, unknown>)[f.key];
    if (f.kind === 'text' || f.kind === 'textarea') {
      const t = one(v).replace(/==/g, '');
      if (t) out.push(t);
    } else if (f.kind === 'rich') {
      const t = typeof v === 'string' ? one(plainText(v)) : '';
      if (t) out.push(t);
    } else if (f.kind === 'list' && Array.isArray(v)) {
      for (const it of v) if (it && typeof it === 'object') fieldWords(f.fields, it as ListItem, out);
    }
  }
}

/**
 * The words visitors read on the page, in order: every text field of each shown section (headings, paragraphs,
 * list items), without formatting marks. Links, photos, settings, and boxes that hold an address, a code or a feed
 * template (NOT_WORDS) are left out. Cut to WORDS_MAX.
 */
export function pageWords(doc: PageDoc, defs: SectionDefs): string {
  const out: string[] = [];
  for (const sec of doc.sections) {
    if (sec.hidden) continue;
    const def = defs[sec.type];
    if (def) fieldWords(def.fields, sec.content, out);
  }
  return out.join('\n').slice(0, WORDS_MAX);
}
