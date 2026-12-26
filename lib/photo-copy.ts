// Keeping a copied photo in our own R2: made smaller first when Cloudflare's Images binding is there (the hosted
// sites' IMG), else kept as the checked original. The bucket is passed in, so a hosted site's IMAGES and the makers
// directory's own bucket both use it. Server only.
import type { PhotoType } from './etsy-import';

/** Cloudflare's Images binding (wrangler.toml [images] binding = "IMG"), as app/api/images uses it. */
export interface ImagesBinding {
  input(stream: ReadableStream): {
    transform(t: { width: number; fit?: 'scale-down' }): {
      output(o: { format: 'image/webp'; quality?: number }): Promise<{ response(): Response }>;
    };
  };
}

/** The longest side kept, and the quality, as the admin's own uploads (lib/image-compress.ts). */
export const COPY_MAX_EDGE = 1600;
const QUALITY = 82;

/** A smaller WebP when the binding can make one, else the original bytes. Never fails: the original is the fallback. */
export async function recompress(bytes: Uint8Array, type: PhotoType, images: ImagesBinding | null | undefined): Promise<{ bytes: Uint8Array; type: PhotoType }> {
  if (!images) return { bytes, type };
  try {
    const out = await images
      .input(new Blob([bytes as BlobPart]).stream())
      .transform({ width: COPY_MAX_EDGE, fit: 'scale-down' })
      .output({ format: 'image/webp', quality: QUALITY });
    const made = new Uint8Array(await out.response().arrayBuffer());
    // Only keep it when it really is a WebP and is smaller.
    if (made.byteLength > 12 && made.byteLength < bytes.byteLength) return { bytes: made, type: 'image/webp' };
  } catch (err) {
    console.error('[photo-copy] resize failed, keeping the original', err instanceof Error ? err.name : 'error');
  }
  return { bytes, type };
}

export const EXT: Record<PhotoType, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/** Puts the (recompressed) photo in the bucket under `keyBase` + its extension; returns the full key. */
export async function keepPhoto(bucket: R2Bucket, keyBase: string, bytes: Uint8Array, type: PhotoType, images?: ImagesBinding | null): Promise<string> {
  const out = await recompress(bytes, type, images);
  const key = `${keyBase}.${EXT[out.type]}`;
  await bucket.put(key, out.bytes, { httpMetadata: { contentType: out.type } });
  return key;
}
