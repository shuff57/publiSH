// A collab post's one optional photo (lib/collab.ts), kept in the makers' own R2 bucket (MARKET: publish-market)
// under collab/. Never a public link: the board serves it through app/api/makers/collab/photo/[id], which checks the
// viewer first. The browser makes it smaller before sending (lib/image-compress.ts, components/showcase/CollabPhotoInput).
// Here it goes through the same check and keeping as the free cards' photos (app/api/publish/card/photo): at most
// 5 MB (lib/r2.ts), really a JPEG, PNG or WebP by its first bytes (lib/etsy-import.ts sniffImage), and made smaller
// again where an Images binding is passed (lib/photo-copy.ts keepPhoto; publiSH's Worker has none, as for cards).
import { MAX_SIZE_BYTES } from './r2';
import { sniffImage, type PhotoType } from './etsy-import';
import { keepPhoto, type ImagesBinding } from './photo-copy';

export type PhotoCheck = { ok: true; bytes: Uint8Array; type: PhotoType } | { ok: false; why: 'too_big' | 'not_photo' };

/** Checks an uploaded file: at most 5 MB (before it is read), and really a photo (its bytes, not its name or label). */
export async function checkPhoto(file: File): Promise<PhotoCheck> {
  if (file.size > MAX_SIZE_BYTES) return { ok: false, why: 'too_big' };
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.byteLength > MAX_SIZE_BYTES) return { ok: false, why: 'too_big' };
  const type = sniffImage(bytes);
  return type ? { ok: true, bytes, type } : { ok: false, why: 'not_photo' };
}

/** Puts a checked photo in the bucket under a fresh key in this maker's collab/ folder; returns the key. */
export async function keepCollabPhoto(bucket: R2Bucket, makerId: number, photo: { bytes: Uint8Array; type: PhotoType }, images?: ImagesBinding | null): Promise<string> {
  const rand = Array.from(crypto.getRandomValues(new Uint8Array(12)), (x) => x.toString(16).padStart(2, '0')).join('');
  return keepPhoto(bucket, `collab/${makerId}/${rand}`, photo.bytes, photo.type, images);
}

/** Deletes a photo; a failure is logged, never thrown (the post is already gone and the photo can't be reached). */
export async function dropCollabPhoto(bucket: R2Bucket | null, key: string | null | undefined): Promise<void> {
  if (!bucket || !key) return;
  await bucket.delete(key).catch((err) => console.error('[collab] photo delete failed', err instanceof Error ? err.name : 'error'));
}
