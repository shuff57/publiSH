// Shared sections (decided 2026-12-10): one section, such as a "Book a lesson" band, kept once and shown
// on many pages. Pure functions for the engine; the database is lib/shared-sections.ts.
//
// How it fits together:
// - A page keeps only { id, type, shared, hidden } for a shared section (stripShared; validateDoc does it
//   on every save). The words, photos, layout and dates are the shared section's own (SharedBody).
// - Pages are read with the bodies put back (resolveShared): visitors get the published body, the editor
//   the draft. So everything that reads a page (render, Checks, dates, site facts) needs no change.
// - A shared section has its own draft and Publish. Publishing it changes every published page that uses
//   it at once; a page's own Publish never changes it. "Make it this page's own" (unlinkSection) turns
//   one copy back into an ordinary section.
// - `hidden` stays each page's own: a page can hide its copy.
import type { Adjust } from './adjust';
import type { Content, Layout, PageDoc, Section, SectionDef, SectionDefs } from './types';
import type { ShowWhen } from './when';
import { validateDoc, type ValidateOptions, type Result } from './validate';

/** What a shared section is: the same on every page that uses it. */
export interface SharedBody {
  content: Content;
  layout: Layout;
  show?: ShowWhen;
  /** Moved and resized blocks: part of the shared section, like its layout. */
  adjust?: Adjust;
}

/** One shared section, for the editor and Admin → Pages. */
export interface SharedInfo {
  id: string;
  name: string;
  type: string;
  /** What the editor shows: the draft when there is one, else what visitors see. */
  body: SharedBody;
  /** Has changes visitors don't see yet. */
  hasDraft: boolean;
  /** Page names: `live`, published pages that show it; `draft`, pages whose draft uses it but whose live page doesn't yet. */
  usage: { live: string[]; draft: string[] };
}

export const SHARED_ID = /^sh-[a-z0-9]{6,24}$/;
export const SHARED_NAME_MAX = 60;
export const SHARED_MAX = 50;

export function newSharedId(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return 'sh-' + Array.from(bytes, (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 12);
}

/** Kinds of section that can be shared: not a page's own fixed part, and not one only some pages may have. */
export const canShare = (def: SectionDef | undefined) => !!def && !def.required && !def.scope;

/** The shared section ids a page uses. */
export function refsIn(doc: PageDoc | null | undefined): string[] {
  return [...new Set((doc?.sections ?? []).map((s) => s.shared).filter((x): x is string => !!x))];
}

/** A section's own words, photos, layout and dates. */
export function bodyOf(s: Section): SharedBody {
  return { content: s.content, layout: s.layout, ...(s.show ? { show: s.show } : {}), ...(s.adjust ? { adjust: s.adjust } : {}) };
}

export const sameBody = (a: SharedBody | null | undefined, b: SharedBody | null | undefined) =>
  JSON.stringify([a?.content ?? null, a?.layout ?? null, a?.show ?? null, a?.adjust ?? null]) === JSON.stringify([b?.content ?? null, b?.layout ?? null, b?.show ?? null, b?.adjust ?? null]);

/** The page as stored: a shared section keeps only its id, kind, link and whether this page hides it. */
export function stripShared(doc: PageDoc): PageDoc {
  if (!doc.sections.some((s) => s.shared)) return doc;
  return {
    ...doc,
    sections: doc.sections.map((s) => (s.shared ? { id: s.id, type: s.type, shared: s.shared, ...(s.hidden ? { hidden: true } : {}), ...(s.anchor ? { anchor: s.anchor } : {}), content: {}, layout: {} } : s)),
  };
}

/**
 * The page with each shared section's body put in. A link to a shared section that is gone (deleted, or
 * of another kind) is left out when `missing` is 'drop' (visitors), kept as it is when 'keep'.
 * Returns the same doc when it uses none.
 */
export function resolveShared(doc: PageDoc, bodies: Record<string, { type: string; body: SharedBody }>, missing: 'drop' | 'keep' = 'drop'): PageDoc {
  if (!doc.sections.some((s) => s.shared)) return doc;
  const sections: Section[] = [];
  for (const s of doc.sections) {
    if (!s.shared) {
      sections.push(s);
      continue;
    }
    // Only a shared section's own id, read as the object's own key (a stored page that skipped the checks can't reach
    // what every object inherits).
    const b = SHARED_ID.test(s.shared) && Object.prototype.hasOwnProperty.call(bodies, s.shared) ? bodies[s.shared] : undefined;
    if (!b || b.type !== s.type) {
      if (missing === 'keep') sections.push(s);
      continue;
    }
    // The link name belongs to this page's placement of it, not to the shared section.
    sections.push({ id: s.id, type: s.type, shared: s.shared, ...(s.hidden ? { hidden: true } : {}), ...(s.anchor ? { anchor: s.anchor } : {}), ...b.body });
  }
  return { ...doc, sections };
}

/**
 * A page that came back from elsewhere (Ask AI), whose shared sections carry only their link: each one is
 * put back as `before` has it, words and all, keeping where it now sits and whether it is hidden. A link
 * `before` doesn't have is left out (its words are unknown).
 */
export function restoreShared(next: PageDoc, before: PageDoc): PageDoc {
  if (!next.sections.some((s) => s.shared)) return next;
  const had = new Map(before.sections.filter((s) => s.shared).map((s) => [s.id, s]));
  const sections: Section[] = [];
  for (const s of next.sections) {
    if (!s.shared) {
      sections.push(s);
      continue;
    }
    const b = had.get(s.id);
    if (!b || b.shared !== s.shared) continue;
    const { hidden: _h, ...rest } = b;
    void _h;
    sections.push({ ...rest, ...(s.hidden ? { hidden: true } : {}) });
  }
  return { ...next, sections };
}

/** One copy becomes this page's own ordinary section, with the words it has now. */
export function unlinkSection(s: Section): Section {
  const { shared: _gone, ...own } = s;
  void _gone;
  return own;
}

/** Every copy of shared section `ref` on a page becomes the page's own, with `body`. */
export function unlinkEverywhere(doc: PageDoc, ref: string, body: SharedBody): PageDoc {
  if (!doc.sections.some((s) => s.shared === ref)) return doc;
  return { ...doc, sections: doc.sections.map((s) => (s.shared === ref ? { id: s.id, type: s.type, ...(s.hidden ? { hidden: true } : {}), ...(s.anchor ? { anchor: s.anchor } : {}), ...structuredClone(body) } : s)) };
}

/** A shared section's body, checked as an ordinary section of `type` would be on a page. */
export function validateBody(type: string, raw: unknown, defs: SectionDefs, opts: Omit<ValidateOptions, 'kind' | 'look' | 'policy'>): Result<SharedBody> {
  const def = defs[type];
  if (!canShare(def)) return { ok: false, error: 'This kind of section can’t be shared.' };
  const b = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const v = validateDoc({ sections: [{ id: 'shared', type, content: b.content, layout: b.layout, show: b.show, adjust: b.adjust }] }, defs, { ...opts, kind: 'page' });
  if (!v.ok) return { ok: false, error: v.error.replace(/^Section 1(?: \([^)]*\))?:?\s*/, '') };
  return { ok: true, value: bodyOf(v.value.sections[0]) };
}

/** A name for a shared section: one line, trimmed, at most SHARED_NAME_MAX. */
export function cleanSharedName(raw: unknown): string {
  return typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, SHARED_NAME_MAX) : '';
}
