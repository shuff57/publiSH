// Site facts in page text (decided 2026-12-10): an owner writes {phone}, {hours} or a fact of their own
// such as {lesson price} in any words on a page, and visitors read the fact's current value. Changing a
// fact in Admin → Pages → Site facts changes every page at once, with no Publish. Pure functions, no
// imports beyond types, so the editor (browser) and the site (server) fill text the same way.
//
// Rules kept here on purpose:
// - A {word} that is not a fact stays exactly as typed, so text that already had braces before this
//   existed reads the same. Checks points it out (factChecks).
// - A fact that is known but empty fills as nothing, and Checks warns about it.
// - Only words are filled: text, textarea and rich fields, list items' words and link labels. Never an
//   address (href), a picture, a map place or a choice, and never the video and link boxes that hold an
//   address in a text field (NOT_WORDS).
// - Rich text has no escape character, so a value going into rich text loses * [ ] (it would otherwise
//   turn into bold, italic or a link). Owner facts can't hold them at all (cleanOwnFacts).
import type { Content, FieldDef, LinkValue, PageDoc, PageCheck, SectionDefs } from './types';

/** The built-in facts, in the order the Insert menu lists them. */
export const BUILT_IN_FACTS = [
  { key: 'name', label: 'Business name' },
  { key: 'phone', label: 'Phone' },
  { key: 'email', label: 'Email' },
  { key: 'address', label: 'Address' },
  { key: 'hours', label: 'Opening hours' },
] as const;

export type BuiltInFact = (typeof BUILT_IN_FACTS)[number]['key'];

export interface OwnFact {
  name: string;
  value: string;
}

/** A fact's value by its key (lower case, single spaces). Hours and addresses may hold line breaks. */
export type FactValues = Record<string, string>;

/** For the editor's Insert menu: each fact's name as written, its key and its value now. */
export interface FactOption {
  key: string;
  label: string;
  value: string;
}

export const OWN_FACTS_MAX = 20;
export const FACT_NAME_MAX = 30;
export const FACT_VALUE_MAX = 200;

/** Text boxes that hold an address, not words. */
const NOT_WORDS = new Set(['video', 'url']);

/** {phone}, {Lesson price}: a letter first, then letters, digits and spaces. */
const TOKEN = /\{([A-Za-z][A-Za-z0-9 ]{0,40})\}/g;

/** Quick test before the real walk: JSON text with no {word} in it uses no fact (a JSON object starts "{\""). */
export const mayUseFacts = (x: unknown) => /\{[A-Za-z][A-Za-z0-9 ]{0,40}\}/.test(JSON.stringify(x));

/** "Lesson  Price " → "lesson price". */
export const factKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

const isBuiltIn = (key: string) => BUILT_IN_FACTS.some((f) => f.key === key);

/** Opening hours as lines: "Monday – Friday: 9 AM to 5 PM". */
export function hoursLines(hours: { days: string; time: string }[]): string {
  return hours
    .map((h) => [h.days.trim(), h.time.trim()].filter(Boolean).join(': '))
    .filter(Boolean)
    .join('\n');
}

export function factValues(builtIn: Record<BuiltInFact, string>, own: OwnFact[]): FactValues {
  const out: FactValues = {};
  for (const f of BUILT_IN_FACTS) out[f.key] = builtIn[f.key] ?? '';
  for (const f of own) {
    const k = factKey(f.name);
    if (k && !Object.hasOwn(out, k)) out[k] = f.value;
  }
  return out;
}

export function factOptions(values: FactValues, own: OwnFact[]): FactOption[] {
  return [
    ...BUILT_IN_FACTS.map((f) => ({ key: f.key, label: f.label, value: values[f.key] ?? '' })),
    ...own.map((f) => ({ key: factKey(f.name), label: f.name, value: f.value })),
  ];
}

export type FillMode = 'line' | 'multi' | 'rich';

/**
 * Puts each known fact into one piece of text. `line`: the text can't break, so a fact's lines are
 * joined with " · ". Returns the same string when nothing changes.
 */
export function fillText(text: string, values: FactValues, mode: FillMode = 'multi'): string {
  if (!text || !text.includes('{')) return text;
  return text.replace(TOKEN, (whole, name: string) => {
    const k = factKey(name);
    if (!Object.hasOwn(values, k)) return whole;
    let v = values[k].replace(/[{}]/g, '');
    if (mode === 'rich') v = v.replace(/[*[\]]/g, '');
    return mode === 'line' ? v.replace(/\s*\n\s*/g, ' · ') : v;
  });
}

/** Every {token} in a piece of text, by key (known or not). */
export function tokensIn(text: string): string[] {
  if (!text || !text.includes('{')) return [];
  return [...text.matchAll(TOKEN)].map((m) => factKey(m[1]));
}

function modeOf(f: FieldDef): FillMode | null {
  if (NOT_WORDS.has(f.key) || f.notWords) return null;
  if (f.kind === 'text') return 'line';
  if (f.kind === 'textarea') return 'multi';
  if (f.kind === 'rich') return 'rich';
  return null;
}

/** Calls `visit` for every piece of words in a section's content, with its fill mode. */
function eachWords(content: Content, fields: FieldDef[], visit: (text: string, mode: FillMode, set: (v: string) => void) => void) {
  for (const f of fields) {
    const v = content[f.key];
    if (f.kind === 'list') {
      if (!Array.isArray(v)) continue;
      for (const item of v) if (item && typeof item === 'object') eachWords(item as Content, f.fields, visit);
      continue;
    }
    if (f.kind === 'link') {
      if (v && typeof v === 'object' && typeof (v as { label?: unknown }).label === 'string') {
        visit((v as { label: string }).label, 'line', (nv) => {
          content[f.key] = { ...(v as LinkValue), label: nv };
        });
      }
      continue;
    }
    const mode = modeOf(f);
    if (mode && typeof v === 'string') visit(v, mode, (nv) => (content[f.key] = nv));
  }
}

/** A deep copy of plain JSON content, so a fill never changes the doc it was given. */
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/**
 * The page with each fact filled in. Sections that use none come back as the same objects, and the doc
 * itself comes back unchanged when no section uses a fact.
 */
export function fillDoc(doc: PageDoc, values: FactValues, defs: SectionDefs): PageDoc {
  let changed = false;
  const sections = doc.sections.map((s) => {
    const def = defs[s.type];
    if (!def || !mayUseFacts(s.content)) return s;
    const content = copy(s.content);
    let touched = false;
    eachWords(content, def.fields, (t, mode, set) => {
      const nv = fillText(t, values, mode);
      if (nv !== t) {
        set(nv);
        touched = true;
      }
    });
    if (!touched) return s;
    changed = true;
    return { ...s, content };
  });
  return changed ? { ...doc, sections } : doc;
}

/** Every {token} used in a page's words, with the first section that uses it. */
export function factsUsed(doc: PageDoc, defs: SectionDefs): Map<string, string> {
  const out = new Map<string, string>();
  for (const s of doc.sections) {
    const def = defs[s.type];
    if (!def || !mayUseFacts(s.content)) continue;
    eachWords(copy(s.content), def.fields, (t) => {
      for (const k of tokensIn(t)) if (!out.has(k)) out.set(k, s.id);
    });
  }
  return out;
}

/**
 * Checks for the page editor: a fact the page uses that has no value (visitors would see nothing there),
 * and a {word} that is no fact (visitors see it as typed). Hidden sections are skipped.
 */
export function factChecks(doc: PageDoc, values: FactValues, defs: SectionDefs): PageCheck[] {
  const out: PageCheck[] = [];
  const shown = { ...doc, sections: doc.sections.filter((s) => !s.hidden) };
  for (const [k, section] of factsUsed(shown, defs)) {
    if (!Object.hasOwn(values, k)) {
      out.push({ id: `fact-unknown-${k}`, level: 'tip', section, text: `{${k}} isn’t a site fact, so visitors see it just as typed. Check the spelling, or add it under Admin → Pages → Site facts.` });
    } else if (!values[k].trim()) {
      const label = BUILT_IN_FACTS.find((f) => f.key === k)?.label.toLowerCase() ?? k;
      out.push({ id: `fact-empty-${k}`, level: 'fix', section, text: `This page uses {${k}}, but your ${label} is empty in Site facts, so visitors see nothing there.` });
    }
  }
  return out;
}

/**
 * Cleans the owner's own facts. Names: a letter first, then letters, digits and spaces, not a built-in
 * name and not used twice. Values: one line, without { } * [ ]. Returns an error the card can show.
 */
export function cleanOwnFacts(raw: unknown): { ok: true; facts: OwnFact[] } | { ok: false; error: string } {
  if (!Array.isArray(raw)) return { ok: true, facts: [] };
  const facts: OwnFact[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const o = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
    const name = typeof o.name === 'string' ? o.name.trim().replace(/\s+/g, ' ') : '';
    const value = typeof o.value === 'string' ? o.value.replace(/\s*[\r\n]+\s*/g, ' ').replace(/[{}*[\]]/g, '').trim() : '';
    if (!name && !value) continue;
    if (!name) return { ok: false, error: `“${value.slice(0, 40)}” needs a name.` };
    if (name.length > FACT_NAME_MAX) return { ok: false, error: `“${name.slice(0, 40)}…” is too long for a name (${FACT_NAME_MAX} letters at most).` };
    if (!/^[A-Za-z][A-Za-z0-9 ]*$/.test(name)) return { ok: false, error: `“${name}”: a name starts with a letter and has only letters, numbers and spaces.` };
    const k = factKey(name);
    if (isBuiltIn(k)) return { ok: false, error: `{${k}} is already a site fact. Pick another name.` };
    if (seen.has(k)) return { ok: false, error: `{${k}} is there twice.` };
    if (value.length > FACT_VALUE_MAX) return { ok: false, error: `{${k}} is too long (${FACT_VALUE_MAX} characters at most).` };
    seen.add(k);
    facts.push({ name, value });
    if (facts.length > OWN_FACTS_MAX) return { ok: false, error: `Up to ${OWN_FACTS_MAX} facts of your own.` };
  }
  return { ok: true, facts };
}
