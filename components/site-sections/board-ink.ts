export type BoardPoint = [number, number];

export const PEN_COLORS = { ink: 'Board ink', red: 'Red', blue: 'Blue', green: 'Green', gold: 'Gold', purple: 'Purple' } as const;
export const PEN_SIZES = { fine: 2, medium: 3.2, bold: 7 } as const;
export type PenColor = keyof typeof PEN_COLORS;
export type PenSize = keyof typeof PEN_SIZES;
export const DEFAULT_PEN = { color: 'ink', size: 'medium' } as const;
export type BoardStroke = { points: BoardPoint[]; color: PenColor; size: PenSize };

export const BOARD_WIDTH = 1000;
export const BOARD_HEIGHT = 650;
export const MAX_STROKES = 90;
export const MAX_STROKE_POINTS = 850;
export const MAX_DRAWING_POINTS = 2400;
// Cutting a line can add two endpoints and split a stroke into fragments.
export const MAX_STROKE_FRAGMENTS = MAX_STROKES * 2;
export const MAX_SAVED_DRAWING_POINTS = MAX_DRAWING_POINTS + MAX_STROKE_FRAGMENTS * 2;
// A point takes at most 11 characters including its separator. Allow for each stroke's pen settings.
export const MAX_DRAWING_LENGTH = MAX_SAVED_DRAWING_POINTS * 11 + MAX_STROKE_FRAGMENTS * 64 + 1;

function isBoardPoint(point: unknown): point is BoardPoint {
  if (!Array.isArray(point) || point.length !== 2) return false;
  const [x, y] = point;
  return Number.isInteger(x) && x >= 0 && x <= BOARD_WIDTH && Number.isInteger(y) && y >= 0 && y <= BOARD_HEIGHT;
}

/** Earlier drawings stored each stroke as an array of points with the board's default ink. */
export function readBoardStroke(value: unknown): BoardStroke | null {
  const stroke = Array.isArray(value)
    ? { points: value, ...DEFAULT_PEN }
    : value as Partial<BoardStroke> | null;
  if (!stroke || typeof stroke.color !== 'string' || !Object.hasOwn(PEN_COLORS, stroke.color)
    || typeof stroke.size !== 'string' || !Object.hasOwn(PEN_SIZES, stroke.size)) return null;
  const { points, color, size } = stroke;
  if (!Array.isArray(points) || !points.length || points.length > MAX_STROKE_POINTS || !points.every(isBoardPoint)) return null;
  return { points, color, size };
}

export function readBoardDrawing(value: string): BoardStroke[] | null {
  if (!value) return [];
  if (value.length > MAX_DRAWING_LENGTH) return null;
  try {
    const raw: unknown = JSON.parse(value);
    if (!Array.isArray(raw) || raw.length > MAX_STROKE_FRAGMENTS) return null;
    const drawing: BoardStroke[] = [];
    let points = 0;
    for (const value of raw) {
      const stroke = readBoardStroke(value);
      if (!stroke) return null;
      points += stroke.points.length;
      if (points > MAX_SAVED_DRAWING_POINTS) return null;
      drawing.push(stroke);
    }
    return drawing;
  } catch {
    return null;
  }
}

export function formatBoardDrawing(strokes: BoardStroke[]): string {
  if (!strokes.length) return '';
  return JSON.stringify(strokes.map((stroke) =>
    stroke.color === DEFAULT_PEN.color && stroke.size === DEFAULT_PEN.size ? stroke.points : stroke));
}

type Interval = [number, number];

function intersect(a: Interval, b: Interval): Interval | undefined {
  const start = Math.max(a[0], b[0]);
  const end = Math.min(a[1], b[1]);
  return start < end ? [start, end] : undefined;
}

function between(start: number, end: number, min: number, max: number): Interval | undefined {
  if (start === end) return min <= start && start <= max ? [0, 1] : undefined;
  const a = (min - start) / (end - start);
  const b = (max - start) / (end - start);
  return intersect([Math.min(a, b), Math.max(a, b)], [0, 1]);
}

function inCircle(a: BoardPoint, b: BoardPoint, center: number, radius: number): Interval | undefined {
  const x = a[0] - center;
  const y = a[1];
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lengthSquared = dx * dx + dy * dy;
  if (!lengthSquared) return x * x + y * y <= radius * radius ? [0, 1] : undefined;
  const cross = x * dy - y * dx;
  const reachSquared = radius * radius - cross * cross / lengthSquared;
  if (reachSquared <= 0) return undefined;
  const closest = -(x * dx + y * dy) / lengthSquared;
  const span = Math.sqrt(reachSquared / lengthSquared);
  return intersect([closest - span, closest + span], [0, 1]);
}

/** The part of a line segment inside the eraser's sweep. Its round ends and strip form a convex shape. */
function cutInterval(a: BoardPoint, b: BoardPoint, length: number, radius: number): Interval | undefined {
  if (Math.max(a[0], b[0]) < -radius || Math.min(a[0], b[0]) > length + radius
    || Math.max(a[1], b[1]) < -radius || Math.min(a[1], b[1]) > radius) return undefined;
  let cut = inCircle(a, b, 0, radius);
  if (!length) return cut;
  const across = between(a[0], b[0], 0, length);
  const along = between(a[1], b[1], -radius, radius);
  for (const interval of [across && along && intersect(across, along), inCircle(a, b, length, radius)]) {
    if (interval) cut = cut ? [Math.min(cut[0], interval[0]), Math.max(cut[1], interval[1])] : interval;
  }
  return cut;
}

function pointAlong(a: BoardPoint, b: BoardPoint, t: number): BoardPoint {
  return [Math.round(a[0] + (b[0] - a[0]) * t), Math.round(a[1] + (b[1] - a[1]) * t)];
}

/** Clip the ink under the eraser's path, preserving the pen settings on each remaining fragment. */
export function eraseBoardStrokes(strokes: BoardStroke[], from: BoardPoint, to: BoardPoint, scale: BoardPoint): BoardStroke[] {
  const dx = (to[0] - from[0]) * scale[0];
  const dy = (to[1] - from[1]) * scale[1];
  const length = Math.hypot(dx, dy);
  const cos = length ? dx / length : 1;
  const sin = length ? dy / length : 0;
  // Rotate the screen coordinates so the swipe runs from (0, 0) to (length, 0).
  const project = (point: BoardPoint): BoardPoint => {
    const x = (point[0] - from[0]) * scale[0];
    const y = (point[1] - from[1]) * scale[1];
    return [x * cos + y * sin, y * cos - x * sin];
  };
  let changed = false;
  const remaining = strokes.flatMap((stroke) => {
    const { points } = stroke;
    const radius = 9 + PEN_SIZES[stroke.size] / 2;
    let previous = project(points[0]);
    if (points.length === 1) {
      if (!cutInterval(previous, previous, length, radius)) return [stroke];
      changed = true;
      return [];
    }

    let fragments: BoardPoint[][] | undefined;
    let fragment: BoardPoint[] | undefined;
    function keep(a: BoardPoint, b: BoardPoint) {
      fragment ??= [a];
      const last = fragment[fragment.length - 1];
      if (last[0] !== b[0] || last[1] !== b[1]) fragment.push(b);
    }

    for (let i = 1; i < points.length; i++) {
      const next = project(points[i]);
      const cut = cutInterval(previous, next, length, radius);
      previous = next;
      const a = points[i - 1];
      const b = points[i];
      if (!cut) {
        if (fragments) keep(a, b);
        continue;
      }
      if (!fragments) {
        fragments = [];
        if (i > 1) fragment = points.slice(0, i);
      }
      if (cut[0] > 0) keep(a, pointAlong(a, b, cut[0]));
      if (fragment) fragments.push(fragment);
      fragment = undefined;
      if (cut[1] < 1) keep(pointAlong(a, b, cut[1]), b);
    }
    if (!fragments) return [stroke];
    if (fragment) fragments.push(fragment);
    changed = true;
    return fragments.map((points) => ({ ...stroke, points }));
  });
  return changed ? remaining : strokes;
}
