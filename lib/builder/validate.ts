// Checks a page sent by the editor before it is stored. Unknown section types, layout values outside
// the presets, unsafe links and over-long text are refused. Drafts are checked "loosely" (empty
// required fields are fine while the owner is still working); publishing is checked strictly.
import { formatPin, parsePin } from '../map';
import { formatArea, NEW_AREA, parseArea } from './area';
import { LAYOUT_OPTIONS } from './layout';
import { safeHref } from './rich-text';
import { DOC_VERSION, focusKey, focusPosition, type Content, type FieldDef, type FieldValue, type Layout, type LayoutKey, type LinkValue, type ListItem, type PageDoc, type Section, type SectionDefs } from './types';

export const MAX_SECTIONS = 40;
export const MAX_DOC_BYTES = 200_000;
const ID = /^[A-Za-z0-9_-]{1,40}$/;

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

export interface ValidateOptions {
  /** Publishing: required fields must be filled and lists must have their minimum. */
  strict: boolean;
  /** Which photo links are accepted (the site's own uploads). */
  isImageUrl?: (url: string) => boolean;
  /** The kind of page (see SectionDef.scope); 'page' when left out. */
  kind?: string;
  /** Checks a draft's site look (PageDoc.look). Without it a look is dropped. */
  look?: (raw: unknown) => Result<Record<string, unknown>>;
  /** Accepts a draft's business kind (PageDoc.policy). Without it the kind is dropped. */
  policy?: (raw: unknown) => boolean;
}

/** Section types this kind of page may use. */
export function allowedOn(def: { scope?: string[] }, kind = 'page'): boolean {
  return !def.scope || def.scope.includes(kind);
}

/** Section types this kind of page must have exactly once. */
export function requiredFor(defs: SectionDefs, kind = 'page'): string[] {
  return Object.values(defs)
    .filter((d) => d.required && d.scope?.includes(kind))
    .map((d) => d.type);
}

class Invalid extends Error {}

const defaultImageUrl = (u: string) => /^\/(?!\/)[\w./%-]+$/.test(u) || /^https:\/\/[\w.-]+\/[\w./%-]+$/.test(u);

function str(v: unknown): string {
  return typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trim() : '';
}

function field(f: FieldDef, raw: unknown, where: string, opts: ValidateOptions): FieldValue {
  const name = `${where}: ${f.label.toLowerCase()}`;
  switch (f.kind) {
    case 'text':
    case 'textarea':
    case 'rich': {
      let s = str(raw);
      if (f.kind === 'text') s = s.replace(/\s*\n\s*/g, ' ');
      if (s.length > f.max) throw new Invalid(`${name} is too long (at most ${f.max} characters).`);
      if (opts.strict && f.required && !s) throw new Invalid(`${name} is empty.`);
      return s;
    }
    case 'image': {
      const s = str(raw);
      if (s && !(opts.isImageUrl ?? defaultImageUrl)(s)) throw new Invalid(`${name}: that photo link is not valid. Upload the photo again.`);
      if (opts.strict && f.required && !s) throw new Invalid(`${name}: add a photo.`);
      return s;
    }
    case 'link': {
      const o = (raw && typeof raw === 'object' ? raw : {}) as Partial<LinkValue>;
      const label = str(o.label).replace(/\s+/g, ' ');
      const href = str(o.href);
      if (label.length > 40) throw new Invalid(`${name}: the button words are too long (at most 40 characters).`);
      if (href && !safeHref(href)) throw new Invalid(`${name}: "${href.slice(0, 60)}" is not a link we can use. Start it with / for a page here, or https://.`);
      if (opts.strict && label && !href) throw new Invalid(`${name}: "${label}" needs a link.`);
      return { label, href };
    }
    case 'toggle':
      return raw === true;
    case 'geo': {
      const s = str(raw);
      if (!s) {
        if (opts.strict && f.required) throw new Invalid(`${name}: find the place on the map.`);
        return '';
      }
      const pin = parsePin(s);
      if (!pin) throw new Invalid(`${name}: that is not a place on the map. Search for it again.`);
      return formatPin(pin);
    }
    case 'area': {
      // A box on the picture; anything unreadable starts again in the middle, as a new hotspot does.
      return formatArea(parseArea(raw) ?? (parseArea(NEW_AREA) as NonNullable<ReturnType<typeof parseArea>>));
    }
    case 'select': {
      const s = str(raw);
      return f.options.some((o) => o.value === s) ? s : f.options[0].value;
    }
    case 'list': {
      const arr = Array.isArray(raw) ? raw : [];
      if (arr.length > f.max) throw new Invalid(`${name}: at most ${f.max}.`);
      if (opts.strict && arr.length < f.min) throw new Invalid(`${name}: add at least ${f.min}.`);
      return arr.map((item, i) => {
        const o = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
        const out: ListItem = {};
        for (const sub of f.fields) {
          if (sub.kind === 'list') throw new Invalid('Lists inside lists are not supported.');
          out[sub.key] = field(sub, o[sub.key], `${where}, ${f.itemLabel.toLowerCase()} ${i + 1}`, opts) as string | boolean | LinkValue;
          if (sub.kind === 'image') focus(out, sub.key, o[focusKey(sub.key)]);
        }
        return out;
      });
    }
  }
}

/** Keeps a photo's focus point next to it when there is a photo and the point is not the centre. */
function focus(out: Record<string, unknown>, key: string, raw: unknown) {
  if (out[key] && focusPosition(raw)) out[focusKey(key)] = raw as string;
}

function layout(defLayout: Partial<Record<LayoutKey, string>>, raw: unknown): Layout {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out: Layout = {};
  for (const [key, fallback] of Object.entries(defLayout) as [LayoutKey, string][]) {
    const v = o[key];
    out[key] = typeof v === 'string' && LAYOUT_OPTIONS[key].options.some((x) => x.value === v) ? v : fallback;
  }
  return out;
}

export function validateDoc(body: unknown, defs: SectionDefs, opts: ValidateOptions): Result<PageDoc> {
  try {
    const b = (body && typeof body === 'object' ? body : null) as { sections?: unknown } | null;
    if (!b || !Array.isArray(b.sections)) throw new Invalid('The page is missing its sections.');
    if (b.sections.length > MAX_SECTIONS) throw new Invalid(`A page can have at most ${MAX_SECTIONS} sections.`);
    const seen = new Set<string>();
    const counts = new Map<string, number>();
    const sections: Section[] = b.sections.map((raw, i) => {
      const s = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
      const def = typeof s.type === 'string' ? defs[s.type] : undefined;
      if (!def) throw new Invalid(`Section ${i + 1} is not a kind of section this site has.`);
      if (!allowedOn(def, opts.kind)) throw new Invalid(`Section ${i + 1} (${def.label}) cannot go on this page.`);
      if (def.required && s.hidden === true) throw new Invalid(`${def.label} is this page's own part and cannot be hidden.`);
      const id = typeof s.id === 'string' ? s.id : '';
      if (!ID.test(id) || seen.has(id)) throw new Invalid(`Section ${i + 1} has a missing or repeated id.`);
      seen.add(id);
      const n = (counts.get(def.type) ?? 0) + 1;
      counts.set(def.type, n);
      if (def.maxPerPage && n > def.maxPerPage) throw new Invalid(`A page can have only ${def.maxPerPage === 1 ? 'one' : def.maxPerPage} ${def.label.toLowerCase()} section${def.maxPerPage === 1 ? '' : 's'}.`);
      const where = `Section ${i + 1} (${def.label})`;
      const rawContent = (s.content && typeof s.content === 'object' ? s.content : {}) as Record<string, unknown>;
      const content: Content = {};
      for (const f of def.fields) {
        content[f.key] = field(f, rawContent[f.key], where, opts);
        if (f.kind === 'image') focus(content, f.key, rawContent[focusKey(f.key)]);
      }
      const problem = def.check?.(content, opts.strict);
      if (problem) throw new Invalid(`${where}: ${problem}`);
      return { id, type: def.type, ...(s.hidden === true ? { hidden: true } : {}), content, layout: layout(def.layout, s.layout) };
    });
    for (const type of requiredFor(defs, opts.kind)) {
      if ((counts.get(type) ?? 0) !== 1) throw new Invalid(`This page needs its own part, “${defs[type].label}”, exactly once.`);
    }
    const doc: PageDoc = { version: DOC_VERSION, sections };
    const rawLook = (b as { look?: unknown }).look;
    if (rawLook != null && opts.look) {
      const l = opts.look(rawLook);
      if (!l.ok) throw new Invalid(`Site style: ${l.error}`);
      doc.look = l.value;
    }
    const rawPolicy = (b as { policy?: unknown }).policy;
    if (rawPolicy != null && opts.policy?.(rawPolicy)) doc.policy = rawPolicy as string;
    if (JSON.stringify(doc).length > MAX_DOC_BYTES) throw new Invalid('This page is too large to save. Remove a few sections.');
    return { ok: true, value: doc };
  } catch (e) {
    if (e instanceof Invalid) return { ok: false, error: e.message };
    throw e;
  }
}
