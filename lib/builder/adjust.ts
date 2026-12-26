// Moving and resizing blocks on top of a preset layout (docs/pixel-layout-design.md). A block's override is an offset
// from where the preset puts it, kept separately for computers and phones. Pure functions: the types, their limits,
// the changes to a section, the attributes the renderer adds and the geometry the canvas uses.
import { SCALED_TEXT } from './layout';
import { updateSection } from './ops';
import type { FieldDef, Layout, LayoutKey, ListItem, PageDoc, Section, SectionDefs } from './types';

export type Device = 'desktop' | 'phone';
export const DEVICES: readonly Device[] = ['desktop', 'phone'];

/** A computer layout applies from this width, a phone layout up to that one; between them the preset shows.
 *  The same numbers are in components/site-sections/sections.module.css. */
export const DESKTOP_MIN = 961;
export const PHONE_MAX = 600;

/** x and w: percent of the section's content column. y and h: pixels. z: stacking order. */
export interface Box {
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  z?: number;
  /** `w` was taken only so the words could sit where they were put; a later move chooses again. */
  fit?: true;
}
export interface DeviceAdjust {
  /** The section's own blocks, by field name ("title", "image"). */
  blocks?: Record<string, Box>;
  /** Extra space under the section, so a block moved down does not cover the next one. */
  grow?: number;
}
export type Adjust = Partial<Record<Device, DeviceAdjust>>;
/** A card's, photo's or row's override, stored on the list item so it follows the item. */
export type ItemAdjust = Partial<Record<Device, Box>>;

export const LIMITS = {
  x: [-100, 100],
  y: [-4000, 4000],
  w: [2, 100],
  h: [8, 4000],
  z: [0, 20],
  grow: [0, 4000],
} as const;

/** Layout choices that only change how a section looks: its arrangement, and so the offsets, stay true. */
const KEEPS_POSITIONS: ReadonlySet<LayoutKey> = new Set<LayoutKey>(['tone', 'spacing']);

const round3 = (n: number) => Math.round(n * 1000) / 1000;

function num(v: unknown, [min, max]: readonly [number, number], whole: boolean): number | undefined {
  if (typeof v !== 'number' || !Number.isFinite(v)) return undefined;
  const n = Math.min(max, Math.max(min, v));
  return (whole ? Math.round(n) : round3(n)) || 0;
}

const record = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** A box with only real, in-range numbers; null when nothing is left to adjust. */
export function cleanBox(raw: unknown): Box | null {
  const o = record(raw);
  if (!o) return null;
  const out: Box = {};
  const x = num(o.x, LIMITS.x, false);
  const y = num(o.y, LIMITS.y, true);
  const w = num(o.w, LIMITS.w, false);
  const h = num(o.h, LIMITS.h, true);
  const z = num(o.z, LIMITS.z, true);
  if (x) out.x = x;
  if (y) out.y = y;
  if (w !== undefined) out.w = w;
  if (w !== undefined && o.fit === true) out.fit = true;
  if (h !== undefined) out.h = h;
  if (z !== undefined && z !== 1) out.z = z;
  return Object.keys(out).length ? out : null;
}

export function cleanItemAdjust(raw: unknown): ItemAdjust | undefined {
  const o = record(raw);
  if (!o) return undefined;
  const out: ItemAdjust = {};
  for (const d of DEVICES) {
    const box = cleanBox(o[d]);
    if (box) out[d] = box;
  }
  return Object.keys(out).length ? out : undefined;
}

/** A section's overrides, keeping only the block names in `keys`. */
export function cleanAdjust(raw: unknown, keys: ReadonlySet<string>): Adjust | undefined {
  const o = record(raw);
  if (!o) return undefined;
  const out: Adjust = {};
  for (const d of DEVICES) {
    const from = record(o[d]);
    if (!from) continue;
    const to: DeviceAdjust = {};
    const blocks: Record<string, Box> = {};
    for (const [key, value] of Object.entries(record(from.blocks) ?? {})) {
      const box = keys.has(key) ? cleanBox(value) : null;
      if (box) blocks[key] = box;
    }
    if (Object.keys(blocks).length) to.blocks = blocks;
    const grow = num(from.grow, LIMITS.grow, true);
    if (grow) to.grow = grow;
    if (Object.keys(to).length) out[d] = to;
  }
  return Object.keys(out).length ? out : undefined;
}

// ── Reading and changing a section ───────────────────────────────────────────────────────────

/** "items.2" → the list and the place in it; "title" → the section's own block. */
export function parseBlock(path: string): { key: string; index: number | null } | null {
  const m = /^([A-Za-z][A-Za-z0-9]*)(?:\.(\d{1,3}))?$/.exec(path);
  return m ? { key: m[1], index: m[2] === undefined ? null : Number(m[2]) } : null;
}

function itemAt(sec: Section, key: string, index: number): ListItem | null {
  const list = sec.content[key];
  return Array.isArray(list) ? (list[index] ?? null) : null;
}

export function boxOf(sec: Section, path: string, device: Device): Box | undefined {
  const b = parseBlock(path);
  if (!b) return undefined;
  if (b.index === null) return sec.adjust?.[device]?.blocks?.[b.key];
  return (itemAt(sec, b.key, b.index)?._adjust as ItemAdjust | undefined)?.[device];
}

/** The section with `adjust` set, or without it when there is nothing in it. */
function withAdjust(sec: Section, adjust: Adjust): Section {
  const { adjust: _old, ...rest } = sec;
  void _old;
  return Object.keys(adjust).length ? { ...rest, adjust } : rest;
}

function withDevice(sec: Section, device: Device, patch: (d: DeviceAdjust) => DeviceAdjust): Section {
  const { [device]: current, ...others } = sec.adjust ?? {};
  const next = patch({ ...current });
  if (next.blocks && !Object.keys(next.blocks).length) delete next.blocks;
  if (!next.grow) delete next.grow;
  return withAdjust(sec, Object.keys(next).length ? { ...others, [device]: next } : others);
}

function withItemAdjust(item: ListItem, device: Device, box: Box | null): ListItem {
  const { _adjust, ...rest } = item;
  const { [device]: _old, ...others } = (_adjust as ItemAdjust | undefined) ?? {};
  void _old;
  const next: ItemAdjust = box ? { ...others, [device]: box } : others;
  return Object.keys(next).length ? { ...rest, _adjust: next } : rest;
}

/** Sets or (with null) removes one block's override for one layout. The same section when nothing changes. */
export function setBox(sec: Section, path: string, device: Device, raw: Box | null): Section {
  const b = parseBlock(path);
  if (!b) return sec;
  const box = raw ? cleanBox(raw) : null;
  if (JSON.stringify(boxOf(sec, path, device) ?? null) === JSON.stringify(box)) return sec;
  if (b.index === null) {
    return withDevice(sec, device, (d) => {
      const blocks = { ...d.blocks };
      if (box) blocks[b.key] = box;
      else delete blocks[b.key];
      return { ...d, blocks };
    });
  }
  const list = sec.content[b.key];
  if (!Array.isArray(list) || !list[b.index]) return sec;
  const items = list.map((it, i) => (i === b.index ? withItemAdjust(it, device, box) : it));
  return { ...sec, content: { ...sec.content, [b.key]: items } };
}

export function setGrow(sec: Section, device: Device, grow: number): Section {
  const next = num(grow, LIMITS.grow, true) ?? 0;
  if ((sec.adjust?.[device]?.grow ?? 0) === next) return sec;
  return withDevice(sec, device, (d) => ({ ...d, grow: next }));
}

/** The paths of every block with an override ("title", "items.0"), for one layout. */
export function adjustedBlocks(sec: Section, device: Device): string[] {
  const out = Object.keys(sec.adjust?.[device]?.blocks ?? {});
  for (const [key, value] of Object.entries(sec.content)) {
    if (!Array.isArray(value)) continue;
    value.forEach((it, i) => {
      if ((it._adjust as ItemAdjust | undefined)?.[device]) out.push(`${key}.${i}`);
    });
  }
  return out;
}

/** "Reset section to preset": one layout's overrides go; the other layout's stay. */
export function resetSection(sec: Section, device: Device): Section {
  let next = sec;
  for (const path of adjustedBlocks(sec, device)) next = setBox(next, path, device, null);
  return setGrow(next, device, 0);
}

/** Every override in both layouts goes. The same section when there is none. */
export function dropAdjust(sec: Section): Section {
  return DEVICES.reduce(resetSection, sec);
}

export const isAdjusted = (sec: Section) => DEVICES.some((d) => adjustedBlocks(sec, d).length > 0 || !!sec.adjust?.[d]?.grow);

/** Do offsets made against layout `a` still mean something against layout `b`? */
export function samePlacement(a: Layout, b: Layout): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<LayoutKey>;
  return [...keys].every((k) => KEEPS_POSITIONS.has(k) || a[k] === b[k]);
}

/** A layout choice. When it rearranges the section, its moved and resized blocks go back to the preset (`reset`). */
export function changeLayout(sec: Section, key: LayoutKey, value: string): { section: Section; reset: boolean } {
  const layout = { ...sec.layout, [key]: value };
  // Medium is what a scaled section has with nothing stored: keeping the key would read as a change to the page.
  if (key === 'textSize' && value === 'M' && SCALED_TEXT.has(sec.type)) delete layout.textSize;
  if (samePlacement(sec.layout, layout) || !isAdjusted(sec)) return { section: { ...sec, layout }, reset: false };
  return { section: { ...dropAdjust(sec), layout }, reset: true };
}

// ── What the renderer adds ───────────────────────────────────────────────────────────────────

/** While arranging, the editor's preview draws a section exactly as visitors get it, plus the block names. A symbol,
 *  so nothing stored can set it, and copying a section keeps it. */
const ARRANGING = Symbol.for('publish.arranging');
export const forArranging = (doc: PageDoc): PageDoc => ({ ...doc, sections: doc.sections.map((s) => ({ ...s, [ARRANGING]: true })) });
const isArranging = (sec: Section) => !!(sec as Section & { [ARRANGING]?: boolean })[ARRANGING];

/** Is any block moved sideways? Then the public page keeps it inside the column (components/site-sections/KeepInside). */
export const movedSideways = (sec: Section) => DEVICES.some((d) => adjustedBlocks(sec, d).some((p) => !!boxOf(sec, p, d)?.x));

export interface BlockProps {
  /** In the editor's preview only: how the canvas finds the block. */
  'data-block'?: string;
  'data-block-kind'?: 'photo';
  /** Which layouts and which parts are set: "d dw p pfh". */
  'data-adj'?: string;
  style?: Record<string, string | number>;
}

const PREFIX: Record<Device, 'd' | 'p'> = { desktop: 'd', phone: 'p' };

/**
 * The attributes one block element gets. An unadjusted block on a public page gets none at all. `photo`: its height
 * is exact (the picture is cropped to it); otherwise a height is a minimum, so words are never cut off.
 */
export function blockProps(sec: Section, path: string, editing: boolean, kind: 'box' | 'photo' = 'box'): BlockProps {
  const out: BlockProps = {};
  if (editing || isArranging(sec)) {
    out['data-block'] = path;
    if (kind === 'photo') out['data-block-kind'] = 'photo';
  }
  const tokens: string[] = [];
  const style: Record<string, string | number> = {};
  for (const device of DEVICES) {
    // Read through the cleaner: a page stored by hand can never put anything but numbers into a style.
    const box = cleanBox(boxOf(sec, path, device));
    if (!box) continue;
    const p = PREFIX[device];
    tokens.push(p);
    style[`--adj-${p}x`] = box.x ?? 0;
    style[`--adj-${p}y`] = box.y ?? 0;
    style[`--adj-${p}z`] = box.z ?? 1;
    if (box.w !== undefined) {
      tokens.push(`${p}w`);
      style[`--adj-${p}w`] = box.w;
    }
    if (box.h !== undefined) {
      tokens.push(kind === 'photo' ? `${p}fh` : `${p}h`);
      style[`--adj-${p}h`] = box.h;
    }
  }
  if (tokens.length) {
    out['data-adj'] = tokens.join(' ');
    out.style = style;
  }
  return out;
}

/** The section element's own attributes, when anything in it is adjusted. */
export function frameProps(sec: Section): { 'data-adjusted'?: string; style?: Record<string, string | number> } {
  const tokens: string[] = [];
  const style: Record<string, string | number> = {};
  for (const device of DEVICES) {
    const grow = num(sec.adjust?.[device]?.grow, LIMITS.grow, true) ?? 0;
    if (!grow && !adjustedBlocks(sec, device).length) continue;
    tokens.push(PREFIX[device]);
    if (grow) style[`--adj-${PREFIX[device]}grow`] = `${grow}px`;
  }
  return tokens.length ? { 'data-adjusted': tokens.join(' '), style } : {};
}

// ── Edits that make offsets stale ────────────────────────────────────────────────────────────

/** A list item that changed places keeps its size, not its offset: that was measured from its old place. */
export function stripPlace(item: ListItem): ListItem {
  let next = item;
  for (const device of DEVICES) {
    const box = (next._adjust as ItemAdjust | undefined)?.[device];
    if (!box || (box.x === undefined && box.y === undefined && !box.fit)) continue;
    const { x: _x, y: _y, fit, ...rest } = box;
    void _x;
    void _y;
    // A width that only made room for the old place goes with it.
    if (fit) delete rest.w;
    next = withItemAdjust(next, device, cleanBox(rest));
  }
  return next;
}

/** Choices kept with the words that rearrange a section: a select (a button row's place), a photo added or removed. */
export function sameArrangement(a: Section, b: Section, fields: readonly FieldDef[]): boolean {
  return fields.every((f) =>
    f.kind === 'select' ? a.content[f.key] === b.content[f.key] : f.kind === 'image' ? !a.content[f.key] === !b.content[f.key] : true
  );
}

const placements = (sec: Section) => JSON.stringify(DEVICES.map((d) => adjustedBlocks(sec, d).map((p) => [p, boxOf(sec, p, d)])));

/**
 * After an edit to a page: offsets the edit carried over that no longer fit go. A section rearranged by its content
 * loses them all; a list item now in another place (reordered, or the one before it deleted) loses its offset.
 */
export function settleEdit(before: PageDoc, after: PageDoc, defs: SectionDefs): PageDoc {
  if (before === after) return after;
  const old = new Map(before.sections.map((s) => [s.id, s]));
  let changed = false;
  const sections = after.sections.map((now) => {
    const was = old.get(now.id);
    if (!was || was === now || was.type !== now.type || !isAdjusted(now)) return now;
    const def = defs[now.type];
    // Offsets that differ too came with the change (a version loaded from History): they are its own.
    if (def && !sameArrangement(was, now, def.fields) && placements(was) === placements(now)) {
      changed = true;
      return dropAdjust(now);
    }
    let content = now.content;
    for (const [key, value] of Object.entries(now.content)) {
      const prev = was.content[key];
      if (!Array.isArray(value) || !Array.isArray(prev) || prev === value) continue;
      const items = value.map((item, i) => {
        const from = prev.indexOf(item);
        return from < 0 || from === i || prev[i] === item ? item : stripPlace(item);
      });
      if (items.some((item, i) => item !== value[i])) content = { ...content, [key]: items };
    }
    if (content === now.content) return now;
    changed = true;
    return { ...now, content };
  });
  return changed ? { ...after, sections } : after;
}

// ── Geometry (the canvas measures; these decide) ─────────────────────────────────────────────

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The area a block may be in: the content column sideways, and no higher than the section's top. */
export interface Bounds {
  left: number;
  right: number;
  top: number;
  /** Set only where the section cannot grow (words over a photo). */
  bottom?: number;
}

export type Grip = 'move' | 'right' | 'bottom' | 'corner';

/** The rectangle after dragging `start` by (dx, dy) with one grip, before snapping. */
export function dragRect(start: Rect, grip: Grip, dx: number, dy: number): Rect {
  if (grip === 'move') return { ...start, left: start.left + dx, top: start.top + dy };
  return {
    ...start,
    width: grip === 'bottom' ? start.width : start.width + dx,
    height: grip === 'right' ? start.height : start.height + dy,
  };
}

export const MIN_WIDTH = 24;
export const MIN_HEIGHT = 16;

/** Keeps a rectangle usable and inside its bounds. A move shifts it; a resize trims it. */
export function clampRect(r: Rect, b: Bounds, grip: Grip): Rect {
  const column = b.right - b.left;
  let { left, top, width, height } = r;
  if (grip === 'move') {
    left = width >= column ? b.left : Math.min(b.right - width, Math.max(b.left, left));
    if (b.bottom !== undefined) top = Math.min(b.bottom - height, top);
    top = Math.max(b.top, top);
  } else {
    width = Math.max(MIN_WIDTH, Math.min(width, Math.max(MIN_WIDTH, b.right - left)));
    height = Math.max(MIN_HEIGHT, height);
    if (b.bottom !== undefined) height = Math.min(height, Math.max(MIN_HEIGHT, b.bottom - top));
  }
  return { left, top, width, height };
}

export interface Guides {
  x?: number;
  y?: number;
}

/** The nearest line within `threshold` of one of `edges`, and how far to shift to reach it. */
function nearest(edges: number[], lines: number[], threshold: number): { shift: number; line: number } | null {
  let best: { shift: number; line: number } | null = null;
  for (const line of lines) {
    for (const edge of edges) {
      const shift = line - edge;
      if (Math.abs(shift) <= threshold && (!best || Math.abs(shift) < Math.abs(best.shift))) best = { shift, line };
    }
  }
  return best;
}

/** Lines a block can snap to: each rectangle's sides and centre. */
export function snapLines(rects: Rect[]): { xs: number[]; ys: number[] } {
  return {
    xs: rects.flatMap((r) => [r.left, r.left + r.width / 2, r.left + r.width]),
    ys: rects.flatMap((r) => [r.top, r.top + r.height / 2, r.top + r.height]),
  };
}

/**
 * Snaps a dragged rectangle to the nearest lines. A move snaps any of its sides or its centre; a resize only the side
 * being dragged. `preset` is the block's own untouched rectangle: coming back within reach of it lands exactly on it.
 */
export function snapRect(r: Rect, lines: { xs: number[]; ys: number[] }, threshold: number, grip: Grip, preset?: Rect): { rect: Rect; guides: Guides } {
  const rect = { ...r };
  const guides: Guides = {};
  if (grip === 'move') {
    if (preset && Math.abs(r.left - preset.left) <= threshold && Math.abs(r.top - preset.top) <= threshold) {
      return { rect: { ...r, left: preset.left, top: preset.top }, guides: { x: preset.left, y: preset.top } };
    }
    const x = nearest([r.left, r.left + r.width / 2, r.left + r.width], lines.xs, threshold);
    const y = nearest([r.top, r.top + r.height / 2, r.top + r.height], lines.ys, threshold);
    if (x) {
      rect.left += x.shift;
      guides.x = x.line;
    }
    if (y) {
      rect.top += y.shift;
      guides.y = y.line;
    }
  } else {
    const x = grip === 'bottom' ? null : nearest([r.left + r.width], lines.xs, threshold);
    const y = grip === 'right' ? null : nearest([r.top + r.height], lines.ys, threshold);
    if (x) {
      rect.width += x.shift;
      guides.x = x.line;
    }
    if (y) {
      rect.height += y.shift;
      guides.y = y.line;
    }
  }
  return { rect, guides };
}

/** The offset that puts a block whose preset place is `natural` at `target`. */
export function offsetBox(target: Rect, natural: Rect, column: number): Pick<Box, 'x' | 'y'> {
  if (!(column > 0)) return { x: 0, y: 0 };
  return { x: round3(((target.left - natural.left) / column) * 100), y: Math.round(target.top - natural.top) };
}

/**
 * Where a text block goes when its words are moved sideways. `words` is where they should be. The block stays as wide
 * as the preset had it (`natural`) when that fits the column from there, so longer words later still have room; else
 * as wide as fits, never narrower than the words. The alignment says which side of the words stays put.
 */
export function fitWords(words: Rect, natural: number, align: 'left' | 'center' | 'right', column: { left: number; width: number }): { left: number; width: number } {
  const right = column.left + column.width;
  const centre = words.left + words.width / 2;
  const end = words.left + words.width;
  const room = align === 'right' ? end - column.left : align === 'center' ? 2 * Math.min(centre - column.left, right - centre) : right - words.left;
  const width = Math.max(words.width, Math.min(natural, room));
  return { left: align === 'right' ? end - width : align === 'center' ? centre - width / 2 : words.left, width };
}

export const widthPercent = (width: number, column: number) => (column > 0 ? round3((width / column) * 100) : 100);

/** How much taller the section must be for its lowest adjusted block: how far it passes the content's bottom. */
export function growFor(bottoms: number[], contentBottom: number): number {
  return Math.max(0, Math.ceil(Math.max(contentBottom, ...bottoms) - contentBottom - 0.5));
}

/** Bring to front / send to back among the section's adjusted blocks: the new z for `path`. */
export function stackTo(sec: Section, path: string, device: Device, where: 'front' | 'back'): number {
  const others = adjustedBlocks(sec, device)
    .filter((p) => p !== path)
    .map((p) => boxOf(sec, p, device)?.z ?? 1);
  if (where === 'back') return Math.max(0, Math.min(1, ...others) - 1);
  return Math.min(LIMITS.z[1], Math.max(1, ...others) + 1);
}

// ── One change from the canvas, applied the same way there and in the editor ────────────────

export interface AdjustChange {
  sid: string;
  device: Device;
  /** Block path → its new override; null puts it back to the preset. */
  boxes: Record<string, Box | null>;
  grow: number;
}

export function applyAdjust(doc: PageDoc, c: AdjustChange): PageDoc {
  const before = doc.sections.find((s) => s.id === c.sid);
  if (!before) return doc;
  let next = before;
  for (const [path, box] of Object.entries(c.boxes)) next = setBox(next, path, c.device, box);
  next = setGrow(next, c.device, c.grow);
  return next === before ? doc : updateSection(doc, c.sid, () => next);
}

/** What a block is called, in plain words: "Heading", "Photo", "Card 2". */
export function blockLabel(path: string, sectionType: string): string {
  const b = parseBlock(path);
  if (!b) return 'Block';
  if (b.index !== null) {
    const item = b.key === 'photos' ? 'Photo' : b.key === 'hours' ? 'Opening hours'
      : ({ features: 'Card', buttons: 'Button', linkList: 'Button', faq: 'Question', reviews: 'Review', priceList: 'Price' } as Record<string, string>)[sectionType] ?? 'Item';
    return `${item} ${b.index + 1}`;
  }
  const names: Record<string, string> = {
    title: 'Heading', eyebrow: 'Small line', text: sectionType === 'quote' ? 'Quote' : 'Text', body: 'Text', lede: 'Opening line', intro: 'Introduction',
    image: 'Photo', primary: 'Button', secondary: 'Second button', link: 'Link', cite: 'Name', caption: 'Caption', note: 'Note', address: 'Address',
    phone: 'Phone', pin: 'Map',
  };
  return names[b.key] ?? 'Block';
}
