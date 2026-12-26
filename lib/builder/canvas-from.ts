// Turning an ordinary section into a free canvas: its words, photos and buttons become pieces, each starting where the
// preview draws it now. The preview measures (measureSection); toCanvas builds the section. Ids, dates, the link name,
// background and spacing stay, so Undo and links to the section keep working.
import { clampSpot, writeSpot } from './canvas';
import { anchorProblem } from './validate';
import { focusKey, type LinkValue, type ListItem, type Section } from './types';

/** Section types made only of words, photos and buttons. Others have parts a canvas cannot hold. */
const TURNABLE = new Set(['hero', 'text', 'imageText', 'photo', 'cta', 'features']);

export function canTurn(sec: Section): boolean {
  if (!TURNABLE.has(sec.type) || sec.shared) return false;
  // Words over a photo need its dark wash, a video has to play, logos are sized their own way.
  return !(sec.layout.photo === 'behind' || sec.layout.style === 'logos' || (typeof sec.content.video === 'string' && sec.content.video));
}

/** One thing on the page: a field's words (`part`), or a photo (`part` "img"). Pixels from the column's left and the section's top. */
export interface Mark {
  part: string; x: number; y: number; w: number; h: number; font: number;
  /** Which card ("items.…") it is in. */
  item?: number;
  center?: boolean;
  /** How a button or link is drawn. */
  look?: 'solid' | 'outline' | 'link';
}
export interface Measured { width: number; marks: Mark[] }

const text = (v: unknown) => (typeof v === 'string' ? v : '');

function headingSize(font: number) { return font >= 64 ? 'XL' : font >= 52 ? 'L' : font >= 32 ? 'M' : 'S'; }
function textSize(font: number) { return font >= 30 ? 'XL' : font >= 24 ? 'L' : font >= 18 ? 'M' : 'S'; }

export const MAX_PIECES = 40;

/** The canvas that looks like `sec` as measured; null when nothing on it could be carried over, 'many' over the limit. */
export function toCanvas(sec: Section, { width, marks }: Measured): Section | null | 'many' {
  if (!canTurn(sec) || !(width > 0)) return null;
  const items = (Array.isArray(sec.content.items) ? sec.content.items : []) as ListItem[];
  const photos: Record<string, unknown>[] = sec.type === 'features' ? items.filter((it) => text(it.image)) : text(sec.content.image) ? [sec.content] : [];
  let photo = 0;
  const top = Math.min(...marks.map((m) => m.y), Infinity);
  const pieces: ListItem[] = [];
  for (const mark of marks) {
    const n = mark.item ?? 0;
    const [first, second, third] = mark.part.split('.');
    const piece: ListItem = { kind: 'text', text: '', image: '', imageAlt: '', link: { label: '', href: '' }, size: 'M', look: 'solid', align: mark.center ? 'center' : 'left', at: '', atPhone: '' };
    if (mark.part === 'img') {
      // Photos are drawn in the order they are stored.
      const from = photos[photo++];
      if (!from) continue;
      Object.assign(piece, { kind: 'photo', image: text(from.image), imageAlt: text(from.imageAlt) });
      if (text(from[focusKey('image')])) piece[focusKey('image')] = text(from[focusKey('image')]);
    } else {
      // "title", "primary.label", and for cards "items.title", "items.link.label" (the n-th of each).
      const holder: Record<string, unknown> | undefined = first === 'items' ? items[n] : sec.content;
      const key = first === 'items' ? second : first;
      const label = first === 'items' ? third : second;
      const value = holder?.[key];
      if (label === 'label') {
        const link = value as LinkValue | undefined;
        if (!link?.label) continue;
        Object.assign(piece, { kind: 'button', link: { ...link }, look: mark.look ?? 'solid' });
      } else {
        if (!text(value)) continue;
        const heading = key === 'title';
        Object.assign(piece, { kind: heading ? 'heading' : 'text', text: text(value), size: key === 'eyebrow' ? 'EY' : heading ? headingSize(mark.font) : textSize(mark.font) });
      }
    }
    // A little to spare, so the words do not wrap where they did not before.
    piece.at = writeSpot(clampSpot({ x: (mark.x / width) * 100, y: mark.y - top, w: Math.min(100 - (mark.x / width) * 100, ((mark.w * (mark.part === 'img' ? 1 : 1.03)) / width) * 100), h: mark.part === 'img' ? mark.h : 0, z: 1 }));
    pieces.push(piece);
  }
  if (!pieces.length) return null;
  if (pieces.length > MAX_PIECES) return 'many';
  const { adjust: _adjust, content: _content, layout, type: _type, ...kept } = sec;
  void _adjust; void _content; void _type;
  // Links made to the section's heading (#id-title) keep working.
  const heading = `${sec.id}-title`.toLowerCase();
  const anchor = kept.anchor ?? (pieces.some((p) => p.kind === 'heading') && `${sec.id}-title` === heading && !anchorProblem(heading) ? heading : undefined);
  return {
    ...kept,
    ...(anchor ? { anchor } : {}),
    type: 'canvas',
    content: { columns: '2', rows: '0', order: 'list', design: String(Math.round(width)), pieces },
    layout: {
      width: layout.width ?? 'wide', tone: layout.tone ?? 'plain',
      // The top banner has less room above and below than other sections at the same setting.
      spacing: sec.type === 'hero' && layout.spacing !== 'none' ? 'S' : (layout.spacing ?? 'M'),
    },
  };
}
