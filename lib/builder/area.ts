// A hotspot's place on a Scene picture (components/site-sections/defs.ts `scene`): a box in percent of the
// picture, plus where its numbered pin sits on phones, in percent of the box. Stored as one short string,
// like a map pin (lib/map.ts): "x y w h" or "x y w h px py", e.g. "2 20 35 33 50 45".
// Percent of the picture means a box stays on its object at any width, as long as the frame has the
// picture's own shape (the section's Picture shape).

export interface Area {
  x: number;
  y: number;
  w: number;
  h: number;
  /** The pin, in percent of the box; the centre when not given. */
  px: number;
  py: number;
}

/** The smallest box, in percent of the picture: smaller is too fiddly to hit with a finger. */
export const AREA_MIN = 4;

/** Where a new hotspot starts: a box in the middle, its pin in its centre. */
export const NEW_AREA = '40 35 20 30';

const round = (n: number) => Math.round(n * 10) / 10;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/**
 * Reads a stored area, fitting it inside the picture: a box hanging off an edge is moved in, a box too
 * small grows to AREA_MIN. Null when it is not four or six numbers.
 */
export function parseArea(raw: unknown): Area | null {
  if (typeof raw !== 'string') return null;
  const parts = raw.trim().split(/[\s,]+/);
  if (parts.length !== 4 && parts.length !== 6) return null;
  const n = parts.map(Number);
  if (n.some((v) => !Number.isFinite(v))) return null;
  const w = clamp(n[2], AREA_MIN, 100);
  const h = clamp(n[3], AREA_MIN, 100);
  return {
    x: round(clamp(n[0], 0, 100 - w)),
    y: round(clamp(n[1], 0, 100 - h)),
    w: round(w),
    h: round(h),
    px: round(clamp(n[4] ?? 50, 0, 100)),
    py: round(clamp(n[5] ?? 50, 0, 100)),
  };
}

/** The stored form; the pin is left out when it is the centre. */
export function formatArea(a: Area): string {
  const box = `${a.x} ${a.y} ${a.w} ${a.h}`;
  return a.px === 50 && a.py === 50 ? box : `${box} ${a.px} ${a.py}`;
}

/** How much of the smaller of two boxes the other covers, 0 to 1. */
export function overlap(a: Area, b: Area): number {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return (ix * iy) / Math.min(a.w * a.h, b.w * b.h);
}
