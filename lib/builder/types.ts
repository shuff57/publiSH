// The page builder's data model. A page is a list of sections; each section has a type, its content
// (fields the owner fills in) and a layout (preset choices: width, columns, spacing, ...).
//
// This folder (lib/builder, components/builder) is the engine and knows nothing about the shop. The
// site's own section types live in components/site-sections and are passed in as a SectionDefs map.

import type { Adjust, ItemAdjust } from './adjust';
import type { ShowWhen } from './when';

export const DOC_VERSION = 1;

export type LinkValue = { label: string; href: string };
export type FieldValue = string | boolean | LinkValue | ListItem[];
/** A list item's fields. `_adjust` (lib/builder/adjust.ts) is where it was moved or resized to. */
export type ListItem = Record<string, string | boolean | LinkValue | ItemAdjust>;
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
  /** Shows only between these dates on the site's clock, once or every year (lib/builder/when.ts). */
  show?: ShowWhen;
  /**
   * A shared section's id (lib/builder/shared.ts): the words, photos, layout and dates come from it, and
   * are the same on every page that uses it. Stored pages keep only { id, type, shared, hidden }.
   */
  shared?: string;
  /** A name to link to the section by (/page#name): lower-case letters, digits and hyphens, once a page (validate.ts). */
  anchor?: string;
  content: Content;
  layout: Layout;
  /** Blocks moved or resized on top of the preset, per computer and phone (lib/builder/adjust.ts). */
  adjust?: Adjust;
}

/** An uploaded logo, `height` in px. `name`: the business name beside it. */
export interface PageLogo {
  src: string;
  height: number;
  name?: boolean;
}

export interface PageDoc {
  version: number;
  sections: Section[];
  /**
   * A change to the whole site's look (colours, fonts, buttons) that goes live when this page is
   * published, e.g. from a template. Opaque to the engine: the site checks it (ValidateOptions.look).
   */
  look?: Record<string, unknown>;
  /**
   * The logo at the top of every page, changed when this page is published. `null` takes the logo away, so the business
   * name shows; left out, nothing changes. The site checks it (ValidateOptions.logo).
   */
  logo?: PageLogo | null;
  /** The logo that was on the site when `logo` was picked (logoKey in ./logo.ts): one changed since then is newer, and stays. */
  logoFrom?: string;
  /**
   * The kind of business a template is for (e.g. 'food'). Publishing it as the Home page switches the
   * site's privacy policy wording to that kind. Opaque to the engine: the site checks it
   * (ValidateOptions.policy).
   */
  policy?: string;
}

/**
 * One finding of a page check (the editor's Checks panel and the note before Publish). The site works
 * them out (it knows its own sections); the engine only lists them and helps fix them.
 */
export interface PageCheck {
  id: string;
  /** "fix": people may miss something (a photo with no description, a button that goes nowhere).
   *  "tip": it would help searches or sharing (a search description, a share picture). */
  level: 'fix' | 'tip';
  text: string;
  /** The section to open to fix it. */
  section?: string;
  /** Another way to fix it, e.g. opening the page's settings. */
  fix?: { label: string; run: () => void };
}

// ── Fields ───────────────────────────────────────────────────────────────────────────────────

interface FieldBase {
  key: string;
  label: string;
  help?: string;
  /** Few people need it: the page editor keeps it under More options until it is used. */
  rare?: true;
  /** Text can be edited by clicking it on the page preview, not only in the side panel. */
  inline?: boolean;
  /** A top-level value edited using a control on the preview and preserved during AI edits. */
  canvasOnly?: true;
  /**
   * The box holds a template for data ({field} from a feed, lib/feed.ts), not the owner's words: site facts never
   * fill it and Checks never asks about its braces (lib/builder/facts.ts).
   */
  notWords?: true;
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
  /** A box on a Scene picture, in percent, with its phone pin: "x y w h [px py]" (lib/builder/area.ts). */
  | (FieldBase & { kind: 'area' })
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
  | 'rhythm'
  | 'style';

export type Layout = Partial<Record<LayoutKey, string>>;

// ── Section definitions ──────────────────────────────────────────────────────────────────────

/**
 * A ready-made way to start one kind of section, offered as its own tile in the Add panel (e.g.
 * "People" is Columns with round photos). It is the same section type afterwards: its layout can be
 * switched back in the side panel.
 */
export interface SectionStarter {
  id: string;
  label: string;
  /** One line, shown on its tile. */
  description: string;
  /** Layout choices on top of the section's own defaults. */
  layout?: Layout;
  /** Content instead of the section's defaults. */
  content?: () => Content;
}

export interface SectionDef {
  type: string;
  label: string;
  /** The web designer's name for it, shown small after the label where there is room: "Top banner (Hero)". Display only. */
  alias?: string;
  /** One line, shown in the "Add a section" list. */
  description: string;
  /** "content" sections hold their own words and photos; "shop" ones show live shop data. */
  group: 'content' | 'shop';
  fields: FieldDef[];
  /** Which layout presets this section offers, and their defaults. */
  layout: Partial<Record<LayoutKey, string>>;
  /** Its own names for layout choices, e.g. "Map shape" instead of "Photo shape". */
  layoutLabels?: Partial<Record<LayoutKey, string>>;
  /** Its blocks can be moved and resized in the Designer view (lib/builder/adjust.ts). */
  adjustable?: boolean;
  /** At most this many on one page (e.g. one menu card). */
  maxPerPage?: number;
  /** Only on these kinds of page (e.g. the piece layout); any page when left out. */
  scope?: string[];
  /** The page's own part (the checkout form, the legal text): always there once, never hidden or deleted. */
  required?: boolean;
  /** The field used as the section's name in the list (falls back to the label). */
  titleField?: string;
  /** Whether the rendered heading is a link destination, e.g. a template's #studio-steps-title. */
  hasLinkedHeading?: (content: Content) => boolean;
  /** Extra checks on the whole section (e.g. a video link must be one the site can play): an error
   *  sentence, or null. `strict` is true when publishing. */
  check?: (content: Content, strict: boolean) => string | null;
  defaults: () => Content;
  /** Extra tiles in the Add panel that start this section another way (SectionStarter). */
  starters?: SectionStarter[];
  /** Ready-made designs of it, picked by their picture in the page editor's "Add a part" (never listed by name alone).
   *  `plain` names the kind's own start as one of them. */
  designs?: { plain?: string; more: SectionStarter[] };
}

export type SectionDefs = Record<string, SectionDef>;
