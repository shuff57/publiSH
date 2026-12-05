// Small colour helpers for the site style: WCAG contrast, mixing, and finding the nearest colour that
// stays readable. Hex in, hex out (#rrggbb).

export type RGB = [number, number, number];

export const HEX = /^#[0-9a-fA-F]{6}$/;

export function parseHex(hex: string): RGB | null {
  if (!HEX.test(hex)) return null;
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function toHex([r, g, b]: RGB): string {
  return '#' + [r, g, b].map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('').toUpperCase();
}

function channel(v: number): number {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function luminance(hex: string): number {
  const c = parseHex(hex);
  if (!c) return 0;
  return 0.2126 * channel(c[0]) + 0.7152 * channel(c[1]) + 0.0722 * channel(c[2]);
}

/** WCAG 2 contrast ratio, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** `a` moved `t` (0 to 1) of the way towards `b`. */
export function mix(a: string, b: string, t: number): string {
  const x = parseHex(a)!;
  const y = parseHex(b)!;
  return toHex([x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t]);
}

/**
 * The colour nearest to `hex` (by mixing towards white or black) that reaches `min` contrast against
 * every colour in `against`. Returns null if none does.
 */
export function nearestReadable(hex: string, against: string[], min: number): string | null {
  const ok = (c: string) => against.every((bg) => contrast(c, bg) >= min);
  if (ok(hex)) return hex;
  for (let i = 1; i <= 40; i++) {
    const t = i / 40;
    for (const towards of ['#FFFFFF', '#000000']) {
      const c = mix(hex, towards, t);
      if (ok(c)) return c;
    }
  }
  return null;
}
