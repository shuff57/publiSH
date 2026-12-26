// The free canvas: pieces placed anywhere. A place is stored on the piece as "x y w h z": x and w in percent of the
// canvas width, y and h in pixels, z the stacking order; h 0 is "as tall as it needs". Computer and phone are separate.

export interface Spot { x: number; y: number; w: number; h: number; z: number }

export const ROW_PX = 80;
/** The column width a computer arrangement is made at, unless the canvas says another (`design`). */
export const DESIGN_WIDTH = 1216;
export const MAX_COLUMNS = 12;
export const MAX_ROWS = 30;
export const SNAP_PX = 6;

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const round = (n: number) => Math.round(n * 1000) / 1000;

export function clampSpot(s: Spot): Spot {
  const w = clamp(s.w, 5, 100);
  return { x: round(clamp(s.x, 0, 100 - w)), y: Math.round(clamp(s.y, 0, 4000)), w: round(w), h: Math.round(clamp(s.h, 0, 2000)), z: Math.round(clamp(s.z, 0, 60)) };
}

export function readSpot(value: unknown): Spot | null {
  if (typeof value !== 'string') return null;
  const n = value.split(' ').map(Number);
  if (n.length !== 5 || !n.every(Number.isFinite)) return null;
  return clampSpot({ x: n[0], y: n[1], w: n[2], h: n[3], z: n[4] });
}

export const writeSpot = (s: Spot) => { const c = clampSpot(s); return `${c.x} ${c.y} ${c.w} ${c.h} ${c.z}`; };

export function readCount(value: unknown, max: number): number {
  const n = Number(value);
  return Number.isInteger(n) ? clamp(n, 0, max) : 0;
}

/** Top to bottom, then left to right, by the computer places: the order phones, tablets and screen readers follow. */
export function readingOrder(spots: readonly (Spot | null)[]): number[] {
  return spots.map((_, i) => i).sort((a, b) => (spots[a]?.y ?? Infinity) - (spots[b]?.y ?? Infinity) || (spots[a]?.x ?? 0) - (spots[b]?.x ?? 0) || a - b);
}

/** Moves `at` onto the nearest line within reach, trying each of the piece's own edges (offsets from `at`). */
export function snap(at: number, edges: readonly number[], lines: readonly number[], reach = SNAP_PX): number {
  let best = at;
  let gap = reach + 0.001;
  for (const edge of edges) for (const line of lines) {
    const d = Math.abs(at + edge - line);
    if (d < gap) { gap = d; best = line - edge; }
  }
  return best;
}

/** A piece with no place yet (added from the side panel) goes below everything that has one, one under another. */
export function fill(spots: readonly (Spot | null)[], width: number): Spot[] {
  let bottom = Math.max(0, ...spots.map((p) => (p ? p.y + (p.h || ROW_PX) : 0)));
  return spots.map((p) => {
    if (p) return p;
    const spot = clampSpot({ x: 0, y: bottom ? bottom + 16 : 0, w: width, h: 0, z: 1 });
    bottom = spot.y + ROW_PX;
    return spot;
  });
}
