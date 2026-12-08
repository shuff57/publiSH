// Small pure helpers the editor uses to change a page. Every change returns a new doc, so undo is
// just keeping the previous one.
import type { Content, FieldValue, LinkValue, ListItem, PageDoc, Section, SectionDef, SectionDefs } from './types';
import { plainText } from './rich-text';

export function newId(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return 's' + Array.from(bytes, (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 9);
}

/** A new section of `def`'s type, started the way one of its starters says when `starter` names one. */
export function newSection(def: SectionDef, starter?: string): Section {
  const st = starter ? def.starters?.find((x) => x.id === starter) : undefined;
  return { id: newId(), type: def.type, content: st?.content?.() ?? def.defaults(), layout: { ...def.layout, ...st?.layout } };
}

export function insertAfter(doc: PageDoc, afterId: string | null, section: Section): PageDoc {
  const i = afterId ? doc.sections.findIndex((s) => s.id === afterId) : -1;
  const at = i < 0 ? doc.sections.length : i + 1;
  return { ...doc, sections: [...doc.sections.slice(0, at), section, ...doc.sections.slice(at)] };
}

export function updateSection(doc: PageDoc, id: string, patch: (s: Section) => Section): PageDoc {
  return { ...doc, sections: doc.sections.map((s) => (s.id === id ? patch(s) : s)) };
}

export function removeSection(doc: PageDoc, id: string): PageDoc {
  return { ...doc, sections: doc.sections.filter((s) => s.id !== id) };
}

export function duplicateSection(doc: PageDoc, id: string): { doc: PageDoc; id: string | null } {
  const s = doc.sections.find((x) => x.id === id);
  if (!s) return { doc, id: null };
  const copy: Section = { ...structuredClone(s), id: newId() };
  return { doc: insertAfter(doc, id, copy), id: copy.id };
}

export function moveSection(doc: PageDoc, from: number, to: number): PageDoc {
  if (from === to || from < 0 || to < 0 || from >= doc.sections.length || to >= doc.sections.length) return doc;
  const next = [...doc.sections];
  const [s] = next.splice(from, 1);
  next.splice(to, 0, s);
  return { ...doc, sections: next };
}

/**
 * Moves a section so it sits just before `beforeId` (null: to the end). Used by dragging on the
 * preview, which only shows visible sections; hidden ones keep their place around it. Returns the
 * same doc when nothing would change.
 */
export function moveBefore(doc: PageDoc, id: string, beforeId: string | null): PageDoc {
  if (id === beforeId) return doc;
  const s = doc.sections.find((x) => x.id === id);
  if (!s) return doc;
  const rest = doc.sections.filter((x) => x.id !== id);
  const at = beforeId === null ? rest.length : rest.findIndex((x) => x.id === beforeId);
  if (at < 0) return doc;
  const next = [...rest.slice(0, at), s, ...rest.slice(at)];
  return next.every((x, i) => x === doc.sections[i]) ? doc : { ...doc, sections: next };
}

/** Puts a new section just before `beforeId` (null: at the end). */
export function insertBefore(doc: PageDoc, beforeId: string | null, section: Section): PageDoc {
  const i = beforeId ? doc.sections.findIndex((s) => s.id === beforeId) : -1;
  const at = i < 0 ? doc.sections.length : i;
  return { ...doc, sections: [...doc.sections.slice(0, at), section, ...doc.sections.slice(at)] };
}

/**
 * Moves an item of a section's list (a photo, a column, a question) from one place to another.
 * Returns the same doc when nothing would change.
 */
export function moveListItem(doc: PageDoc, id: string, key: string, from: number, to: number): PageDoc {
  const s = doc.sections.find((x) => x.id === id);
  const items = s && Array.isArray(s.content[key]) ? (s.content[key] as ListItem[]) : null;
  if (!s || !items || from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) return doc;
  const next = [...items];
  const [it] = next.splice(from, 1);
  next.splice(to, 0, it);
  return updateSection(doc, id, (x) => ({ ...x, content: { ...x.content, [key]: next } }));
}

/** Reads a value at a path like "title" or "items.2.title". */
export function getPath(content: Content, path: string): FieldValue | string | boolean | LinkValue | undefined {
  const [key, idx, sub] = path.split('.');
  const v = content[key];
  if (idx === undefined) return v;
  const item = Array.isArray(v) ? (v as ListItem[])[Number(idx)] : undefined;
  return item?.[sub];
}

/** Sets a value at a path like "title", "items.2.title" or "link.label". */
export function setPath(content: Content, path: string, value: string | boolean | LinkValue): Content {
  const parts = path.split('.');
  const [key] = parts;
  if (parts.length === 1) return { ...content, [key]: value };
  const cur = content[key];
  if (Array.isArray(cur)) {
    const idx = Number(parts[1]);
    const sub = parts[2];
    if (parts.length === 4) {
      const link = { ...((cur[idx]?.[sub] as LinkValue) ?? { label: '', href: '' }), [parts[3]]: value } as LinkValue;
      return { ...content, [key]: cur.map((it, i) => (i === idx ? { ...it, [sub]: link } : it)) };
    }
    return { ...content, [key]: cur.map((it, i) => (i === idx ? { ...it, [sub]: value } : it)) };
  }
  if (cur && typeof cur === 'object') return { ...content, [key]: { ...(cur as LinkValue), [parts[1]]: value } };
  return content;
}

/** The name shown for a section in the editor's list. */
export function sectionName(s: Section, defs: SectionDefs): string {
  const def = defs[s.type];
  const v = def?.titleField ? s.content[def.titleField] : undefined;
  const t = typeof v === 'string' ? plainText(v).slice(0, 60) : '';
  return t || def?.label || s.type;
}
