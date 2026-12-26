// An HTML snippet's short name (lib/html-snippets.ts). Kept apart from the sanitizer so the section
// definitions, which also run in the editor in the browser, can check a name without loading it.
import { FORBIDDEN_IDS, MAX_SNIPPET_USES } from './builder/validate';

const ID = /^[a-z][a-z0-9-]{0,39}$/;

/** A snippet name: lower-case letters, digits and hyphens, starting with a letter, and never an Object property's name. */
export function snippetIdOk(id: unknown): id is string {
  return typeof id === 'string' && ID.test(id) && !FORBIDDEN_IDS.has(id) && !(id in Object.prototype);
}

type Content = Record<string, unknown>;
type PageSections = { sections: { id: string; type: string; hidden?: boolean; content: Content }[] };

const nameOf = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/**
 * Each place in a section that shows a snippet: its slot key and the snippet's short name, in order (valid names only).
 * An HTML block has one, slot "<section id>"; a Numbered list's cards one each, slot "<section id>:<item index>" (rows
 * show no pictures). Only the item's own `snippet` key is read.
 */
export function snippetPlaces(sec: { id: string; type: string; content: Content }): { slot: string; name: string }[] {
  const { id, type, content } = sec;
  if (type === 'htmlBlock') {
    const name = nameOf(content.snippet);
    return snippetIdOk(name) ? [{ slot: id, name }] : [];
  }
  if (type === 'numberedList' && content.look === 'cards' && Array.isArray(content.items)) {
    const out: { slot: string; name: string }[] = [];
    content.items.forEach((it, i) => {
      const name = it && typeof it === 'object' && Object.prototype.hasOwnProperty.call(it, 'snippet') ? nameOf((it as Content).snippet) : '';
      if (snippetIdOk(name)) out.push({ slot: `${id}:${i}`, name });
    });
    return out;
  }
  return [];
}

/** The snippets one section shows, by short name, in order (valid names only). */
export function snippetsIn(type: string, content: Content): string[] {
  return snippetPlaces({ id: '', type, content }).map((p) => p.name);
}

/**
 * The places on a page that may show their snippet: the first MAX_SNIPPET_USES in page order, over the shown sections of
 * the page as it is drawn (shared sections' words already in). Decided where the page is drawn (render.tsx PageView),
 * so no page shows more, however it was put together; any after that show nothing (a card shows its picture).
 */
export function snippetSlots(doc: PageSections): Map<string, string> {
  const out = new Map<string, string>();
  for (const s of doc.sections) {
    if (s.hidden) continue;
    for (const p of snippetPlaces(s)) {
      if (out.size >= MAX_SNIPPET_USES) return out;
      out.set(p.slot, p.name);
    }
  }
  return out;
}

/** The snippets a page shows, each once: the names in its slots (so never more than MAX_SNIPPET_USES). */
export function snippetNamesOf(doc: PageSections): string[] {
  return [...new Set(snippetSlots(doc).values())];
}
