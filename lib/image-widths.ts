// Resized photo widths. Uploaded photos (R2, /api/images/...) are resized by Cloudflare's Images
// binding to one of these widths only, so each photo costs at most WIDTHS.length unique
// transformations a month (the Free plan allows 5,000; past that the route serves the original).
// Uploads are at most 1600px on the long edge (lib/image-compress.ts), so 1600 is the original.
export const IMAGE_WIDTHS = [384, 768, 1200] as const;
export const ORIGINAL_WIDTH = 1600;

/** The smallest allowed width that covers `requested`, or null for "use the original". */
export function pickWidth(requested: number): number | null {
  if (!Number.isFinite(requested) || requested <= 0) return null;
  return IMAGE_WIDTHS.find((w) => w >= requested) ?? null;
}

/** Parses ?w= from an image request: only the allowed widths are accepted. */
export function widthParam(value: string | null): number | null {
  if (!value) return null;
  const n = Number(value);
  return (IMAGE_WIDTHS as readonly number[]).includes(n) ? n : null;
}
