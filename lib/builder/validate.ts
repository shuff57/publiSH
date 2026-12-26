// Checks a page sent by the editor before it is stored. Unknown section types, layout values outside
// the presets, unsafe links and over-long text are refused. Drafts are checked "loosely" (empty
// required fields are fine while the owner is still working); publishing is checked strictly.
import { formatPin, parsePin } from '../map';
import { cleanAdjust, cleanItemAdjust } from './adjust';
import { formatArea, NEW_AREA, parseArea } from './area';
import { LAYOUT_OPTIONS, pickedSize } from './layout';
import { safeHref } from './rich-text';
import { DOC_VERSION, focusKey, focusPosition, type Content, type FieldDef, type FieldValue, type Layout, type LayoutKey, type LinkValue, type ListItem, type PageDoc, type PageLogo, type Section, type SectionDefs } from './types';
import { cleanShow, draftShow } from './when';

export const MAX_SECTIONS = 40;
/** HTML snippets one page shows, HTML blocks and Numbered list cards together: counted where the page is drawn (lib/snippet-id.ts
 *  snippetSlots), shared sections and all; any after that show nothing (a card shows its picture). */
export const MAX_SNIPPET_USES = 24;
/** A section's link name (Section.anchor): what follows # in a link to it. */
export const ANCHOR = /^[a-z][a-z0-9-]{0,39}$/;
/** Ids the site's pages already use for their own parts: never a section's link name. */
export const RESERVED_ANCHORS = new Set(['main-content', 'site-theme', 'site-custom-css', 'theme-mode', 'chunk-recovery', 'products', 'menu', 'newsletter', 'reviews', 'form', 'top']);
export const MAX_DOC_BYTES = 200_000;
const ID = /^[A-Za-z0-9_-]{1,40}$/;
/** Never a section's id: on an ordinary object these names reach its prototype (lib/feed.ts has the same rule). */
export const FORBIDDEN_IDS = new Set(['__proto__', 'constructor', 'prototype']);
/** A shared section's id (lib/builder/shared.ts SHARED_ID; kept here so the two modules don't import each other). */
const SHARED_ID = /^sh-[a-z0-9]{6,24}$/;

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
  /** Checks a draft's logo (PageDoc.logo). Without it a logo is dropped. */
  logo?: (raw: unknown) => Result<PageLogo | null>;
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

function layout(type: string, defLayout: Partial<Record<LayoutKey, string>>, raw: unknown): Layout {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out: Layout = {};
  for (const [key, fallback] of Object.entries(defLayout) as [LayoutKey, string][]) {
    const v = o[key];
    out[key] = typeof v === 'string' && LAYOUT_OPTIONS[key].options.some((x) => x.value === v) ? v : fallback;
  }
  // A scaled section keeps a text size only once one is picked (lib/builder/layout.ts SCALED_TEXT).
  const size = pickedSize({ type, layout: o as Layout });
  if (size && LAYOUT_OPTIONS.textSize.options.some((x) => x.value === size)) out.textSize = size;
  return out;
}

/** Why a link name can't be used, or null. */
export function anchorProblem(a: string): string | null {
  if (!ANCHOR.test(a)) return 'A link name is lower-case letters, digits and hyphens, starting with a letter (at most 40).';
  if (FORBIDDEN_IDS.has(a) || a in Object.prototype || RESERVED_ANCHORS.has(a)) return `“${a}” is used by the page itself: pick another link name.`;
  return null;
}

export function validateDoc(body: unknown, defs: SectionDefs, opts: ValidateOptions): Result<PageDoc> {
  try {
    const b = (body && typeof body === 'object' ? body : null) as { sections?: unknown } | null;
    if (!b || !Array.isArray(b.sections)) throw new Invalid('The page is missing its sections.');
    if (b.sections.length > MAX_SECTIONS) throw new Invalid(`A page can have at most ${MAX_SECTIONS} sections.`);
    const seen = new Set<string>();
    const counts = new Map<string, number>();
    const refs = new Set<string>();
    const anchors = new Set<string>();
    /** The section's link name, checked (none when it is missing or empty). */
    const anchorOf = (raw: unknown, where: string): { anchor?: string } => {
      if (raw === undefined || raw === '') return {};
      if (typeof raw !== 'string') throw new Invalid(`${where}: a link name is text.`);
      const problem = anchorProblem(raw);
      if (problem) throw new Invalid(`${where}: ${problem}`);
      if (anchors.has(raw)) throw new Invalid(`${where}: another section on this page is already called #${raw}.`);
      anchors.add(raw);
      return { anchor: raw };
    };
    const sections: Section[] = b.sections.map((raw, i) => {
      const s = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
      const def = typeof s.type === 'string' ? defs[s.type] : undefined;
      if (!def) throw new Invalid(`Section ${i + 1} is not a kind of section this site has.`);
      if (!allowedOn(def, opts.kind)) throw new Invalid(`Section ${i + 1} (${def.label}) cannot go on this page.`);
      if (def.required && s.hidden === true) throw new Invalid(`${def.label} is this page's own part and cannot be hidden.`);
      const id = typeof s.id === 'string' ? s.id : '';
      if (!ID.test(id) || FORBIDDEN_IDS.has(id) || seen.has(id)) throw new Invalid(`Section ${i + 1} has a missing or repeated id.`);
      seen.add(id);
      const n = (counts.get(def.type) ?? 0) + 1;
      counts.set(def.type, n);
      if (def.maxPerPage && n > def.maxPerPage) throw new Invalid(`A page can have only ${def.maxPerPage === 1 ? 'one' : def.maxPerPage} ${def.label.toLowerCase()} section${def.maxPerPage === 1 ? '' : 's'}.`);
      // A shared section (lib/builder/shared.ts): the page keeps only the link. Its words, layout and dates
      // are the shared section's own, checked when that is saved.
      if (s.shared !== undefined) {
        if (typeof s.shared !== 'string' || !SHARED_ID.test(s.shared)) throw new Invalid(`Section ${i + 1} (${def.label}) links to a shared section that isn’t there.`);
        if (def.required || def.scope) throw new Invalid(`${def.label} can’t be a shared section.`);
        if (refs.has(s.shared)) throw new Invalid(`A page can show each shared section only once (${def.label}).`);
        refs.add(s.shared);
        return { id, type: def.type, shared: s.shared, ...(s.hidden === true ? { hidden: true } : {}), ...anchorOf(s.anchor, `Section ${i + 1} (${def.label})`), content: {}, layout: {} };
      }
      // Days that don't make sense yet (a last day before the first, while it is being typed) are kept in a
      // draft, so the draft still saves; Publish and Schedule refuse them (the editor shows why).
      const checked = cleanShow(s.show);
      if (!checked.ok && opts.strict) throw new Invalid(`Section ${i + 1} (${def.label}): ${checked.error}`);
      const shown = { value: checked.ok ? checked.value : draftShow(s.show) };
      if (def.required && shown.value) throw new Invalid(`${def.label} is this page's own part and always shows.`);
      const where = `Section ${i + 1} (${def.label})`;
      const rawContent = (s.content && typeof s.content === 'object' ? s.content : {}) as Record<string, unknown>;
      const content: Content = {};
      for (const f of def.fields) {
        content[f.key] = field(f, rawContent[f.key], where, opts);
        if (f.kind === 'image') focus(content, f.key, rawContent[focusKey(f.key)]);
      }
      const problem = def.check?.(content, opts.strict);
      if (problem) throw new Invalid(`${where}: ${problem}`);
      // Moved and resized blocks (lib/builder/adjust.ts): only where the section allows it, only its own blocks.
      let adjust: Section['adjust'];
      if (def.adjustable) {
        adjust = cleanAdjust(s.adjust, new Set(def.fields.filter((f) => f.kind !== 'list').map((f) => f.key)));
        for (const f of def.fields) {
          if (f.kind !== 'list') continue;
          const from = Array.isArray(rawContent[f.key]) ? (rawContent[f.key] as unknown[]) : [];
          (content[f.key] as ListItem[]).forEach((item, n) => {
            const own = cleanItemAdjust((from[n] as { _adjust?: unknown } | null | undefined)?._adjust);
            if (own) item._adjust = own;
          });
        }
      }
      return { id, type: def.type, ...(s.hidden === true ? { hidden: true } : {}), ...(shown.value ? { show: shown.value } : {}), ...anchorOf(s.anchor, where), content, layout: layout(def.type, def.layout, s.layout), ...(adjust ? { adjust } : {}) };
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
    // null is a choice of its own: no logo.
    const rawLogo = (b as { logo?: unknown }).logo;
    if (rawLogo !== undefined && opts.logo) {
      const l = opts.logo(rawLogo);
      if (!l.ok) throw new Invalid(l.error);
      doc.logo = l.value;
      const from = (b as { logoFrom?: unknown }).logoFrom;
      if (typeof from === 'string' && from.length <= 500) doc.logoFrom = from;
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
