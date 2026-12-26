// The preset layout choices. Each section type offers a subset (SectionDef.layout). Presets, not
// pixels: every choice is designed to look right on a phone as well, where columns stack.
import type { LayoutKey } from './types';

export interface LayoutOption {
  value: string;
  label: string;
}

export const LAYOUT_OPTIONS: Record<LayoutKey, { label: string; help?: string; options: LayoutOption[] }> = {
  width: {
    label: 'Width',
    options: [
      { value: 'narrow', label: 'Narrow' },
      { value: 'wide', label: 'Wide' },
      { value: 'full', label: 'Full' },
    ],
  },
  columns: {
    label: 'Columns',
    help: 'On phones, columns stack into one.',
    options: [
      { value: '1', label: '1' },
      { value: '2', label: '2' },
      { value: '3', label: '3' },
      { value: '4', label: '4' },
    ],
  },
  imageSide: {
    label: 'Photo side',
    options: [
      { value: 'left', label: 'Left' },
      { value: 'right', label: 'Right' },
    ],
  },
  photo: {
    label: 'Photo',
    help: 'Behind the words: the photo fills the whole width, darkened so the words stay readable.',
    options: [
      { value: 'beside', label: 'Beside the words' },
      { value: 'behind', label: 'Behind the words' },
    ],
  },
  ratio: {
    label: 'Photo shape',
    options: [
      { value: 'portrait', label: 'Tall' },
      { value: 'square', label: 'Square' },
      { value: 'landscape', label: 'Wide' },
      { value: 'cinema', label: 'Extra wide' },
    ],
  },
  height: {
    label: 'Height',
    options: [
      { value: 'S', label: 'S' },
      { value: 'M', label: 'M' },
      { value: 'L', label: 'L' },
      { value: 'screen', label: 'Screen' },
    ],
  },
  spacing: {
    label: 'Space above and below',
    options: [
      { value: 'none', label: 'None' },
      { value: 'S', label: 'S' },
      { value: 'M', label: 'M' },
      { value: 'L', label: 'L' },
    ],
  },
  tone: {
    label: 'Background',
    options: [
      { value: 'plain', label: 'Plain' },
      { value: 'lined', label: 'Line above' },
      { value: 'soft', label: 'Shaded' },
      { value: 'glow', label: 'Glow' },
    ],
  },
  align: {
    label: 'Text',
    options: [
      { value: 'left', label: 'Left' },
      { value: 'center', label: 'Centered' },
    ],
  },
  valign: {
    label: 'Line up',
    help: 'Top keeps the photo in view while a long text scrolls past.',
    options: [
      { value: 'center', label: 'Middle' },
      { value: 'top', label: 'Top' },
    ],
  },
  textSize: {
    label: 'Text size',
    options: [
      { value: 'S', label: 'Small' },
      { value: 'M', label: 'Medium' },
      { value: 'L', label: 'Large' },
      { value: 'XL', label: 'Very large' },
    ],
  },
  style: {
    label: 'Style',
    options: [
      { value: 'cards', label: 'Plain' },
      { value: 'people', label: 'People' },
      { value: 'logos', label: 'Logos' },
    ],
  },
  rhythm: {
    label: 'Arrangement',
    options: [
      { value: 'even', label: 'Even' },
      { value: 'stepped', label: 'Stepped' },
    ],
  },
};

/**
 * The sections with words whose size can be picked, on top of Text and Quote (which have had sizes of their own). Their
 * words are scaled (sections.module.css). Not in SectionDef.layout: nothing is stored until a size is picked, so pages,
 * templates and new sections are exactly as before.
 */
export const SCALED_TEXT: ReadonlySet<string> = new Set(['hero', 'imageText', 'features', 'reviews', 'priceList', 'hours', 'newsletter', 'faq', 'cta', 'contact']);

/** The size picked for a scaled section's words, or nothing: unset and Medium draw the section exactly as it was. */
export function pickedSize(sec: { type: string; layout?: Partial<Record<LayoutKey, string>> }): string | undefined {
  const v = sec.layout?.textSize;
  return v && v !== 'M' && SCALED_TEXT.has(sec.type) ? v : undefined;
}

/** Order the layout controls appear in the side panel. */
export const LAYOUT_ORDER: LayoutKey[] = ['style', 'width', 'columns', 'photo', 'imageSide', 'ratio', 'height', 'valign', 'align', 'textSize', 'rhythm', 'tone', 'spacing'];

/** A Text section's largest choice is a heading across the page, not bigger words (sections.module.css .size-XL). */
export function textSizeOptions(type: string | undefined): LayoutOption[] {
  const { options } = LAYOUT_OPTIONS.textSize;
  return type === 'text' ? options.map((o) => (o.value === 'XL' ? { ...o, label: 'Big heading' } : o)) : options;
}

/**
 * The layout choices one kind of section offers, in panel order, with its own labels: the page editor's
 * side panel and publiSH's Try it panel both use this, so they always match.
 */
export function layoutControls(def: { type?: string; layout: Partial<Record<LayoutKey, string>>; layoutLabels?: Partial<Record<LayoutKey, string>> }) {
  const layout: Partial<Record<LayoutKey, string>> = def.type && SCALED_TEXT.has(def.type) ? { ...def.layout, textSize: 'M' } : def.layout;
  return LAYOUT_ORDER.filter((k) => k in layout).map((k) => ({
    key: k,
    label: def.layoutLabels?.[k] ?? LAYOUT_OPTIONS[k].label,
    help: LAYOUT_OPTIONS[k].help,
    options: k === 'textSize' ? textSizeOptions(def.type) : LAYOUT_OPTIONS[k].options,
    fallback: layout[k]!,
  }));
}

export const RATIO_CSS: Record<string, string> = { portrait: '4 / 5', square: '1 / 1', landscape: '4 / 3', cinema: '16 / 9' };
