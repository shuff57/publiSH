// The page builder's data model. A page is a list of sections; each section has a type, its content
// (fields the owner fills in) and a layout (preset choices: width, columns, spacing, ...).
//
// This folder (lib/builder, components/builder) is the engine and knows nothing about the shop. The
// site's own section types live in components/site-sections and are passed in as a SectionDefs map.

export const DOC_VERSION = 1;

export type LinkValue = { label: string; href: string };
export type FieldValue = string | boolean | LinkValue | ListItem[];
export type ListItem = Record<string, string | boolean | LinkValue>;
export type Content = Record<string, FieldValue>;

/**
 * Each photo field `key` may have a focus point stored next to it as `${key}Focus`: "x y", in percent
 * from the top left ("50 30" keeps the upper middle in view when the photo is cropped). Missing = centre.
 */
export const focusKey = (key: string) => `${key}Focus`;

/** "x y" → CSS object-position ("50% 30%"), or undefined for the centre / anything unreadable. */
export function focusPosition(v: unknown): string | undefined {
  const m = typeof v === 'string' ? /^(\d{1,3}) (\d{1,3})$/.exec(v) : null;
  if (!m) return undefined;
  const [x, y] = [Number(m[1]), Number(m[2])];
  if (x > 100 || y > 100 || (x === 50 && y === 50)) return undefined;
  return `${x}% ${y}%`;
}

export interface Section {
  /** Stable id, unique within the page. */
  id: string;
  type: string;
  hidden?: boolean;
  content: Content;
  layout: Layout;
}

export interface PageDoc {
  version: number;
  sections: Section[];
  /**
   * A change to the whole site's look (colours, fonts, buttons) that goes live when this page is
   * published, e.g. from a template. Opaque to the engine: the site checks it (ValidateOptions.look).
   */
  look?: Record<string, unknown>;
}

// ── Fields ───────────────────────────────────────────────────────────────────────────────────

interface FieldBase {
  key: string;
  label: string;
  help?: string;
  /** Text can be edited by clicking it on the page preview, not only in the side panel. */
  inline?: boolean;
}

export type FieldDef =
  | (FieldBase & { kind: 'text'; max: number; required?: boolean; placeholder?: string })
  | (FieldBase & { kind: 'textarea'; max: number; required?: boolean; placeholder?: string })
  /** Paragraphs separated by a blank line; **bold**, *italic* and [links](/page). */
  | (FieldBase & { kind: 'rich'; max: number; required?: boolean })
  | (FieldBase & { kind: 'image'; required?: boolean })
  | (FieldBase & { kind: 'link' })
  | (FieldBase & { kind: 'toggle' })
  | (FieldBase & { kind: 'select'; options: { value: string; label: string }[] })
  /** A place on a map: "lat lng zoom" (lib/map.ts), found by searching or by dragging the pin. */
  | (FieldBase & { kind: 'geo'; required?: boolean })
  | (FieldBase & { kind: 'list'; itemLabel: string; min: number; max: number; fields: FieldDef[] });

// ── Layout presets ───────────────────────────────────────────────────────────────────────────

export type LayoutKey =
  | 'width'
  | 'columns'
  | 'imageSide'
  | 'photo'
  | 'ratio'
  | 'height'
  | 'spacing'
  | 'tone'
  | 'align'
  | 'valign'
  | 'textSize'
  | 'rhythm';

export type Layout = Partial<Record<LayoutKey, string>>;

// ── Section definitions ──────────────────────────────────────────────────────────────────────

export interface SectionDef {
  type: string;
  label: string;
  /** One line, shown in the "Add a section" list. */
  description: string;
  /** "content" sections hold their own words and photos; "shop" ones show live shop data. */
  group: 'content' | 'shop';
  fields: FieldDef[];
  /** Which layout presets this section offers, and their defaults. */
  layout: Partial<Record<LayoutKey, string>>;
  /** Its own names for layout choices, e.g. "Map shape" instead of "Photo shape". */
  layoutLabels?: Partial<Record<LayoutKey, string>>;
  /** At most this many on one page (e.g. one menu card). */
  maxPerPage?: number;
  /** Only on these kinds of page (e.g. the piece layout); any page when left out. */
  scope?: string[];
  /** The page's own part (the checkout form, the legal text): always there once, never hidden or deleted. */
  required?: boolean;
  /** The field used as the section's name in the list (falls back to the label). */
  titleField?: string;
  /** Extra checks on the whole section (e.g. a video link must be one the site can play): an error
   *  sentence, or null. `strict` is true when publishing. */
  check?: (content: Content, strict: boolean) => string | null;
  defaults: () => Content;
}

export type SectionDefs = Record<string, SectionDef>;
