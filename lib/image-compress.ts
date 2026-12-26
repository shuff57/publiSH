const MAX_DIMENSION = 1600;
const QUALITY = 0.82;
const SKIP_BELOW_BYTES = 200 * 1024;

export async function compressImage(file: File): Promise<File> {
  if (file.size < SKIP_BELOW_BYTES) return file;

  const bitmap = await createImageBitmap(file);
  const longEdge = Math.max(bitmap.width, bitmap.height);
  const scale = longEdge > MAX_DIMENSION ? MAX_DIMENSION / longEdge : 1;
  const targetW = Math.round(bitmap.width * scale);
  const targetH = Math.round(bitmap.height * scale);

  const canvas = new OffscreenCanvas(targetW, targetH);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    return file;
  }
  ctx.drawImage(bitmap, 0, 0, targetW, targetH);
  bitmap.close();

  const blob = await canvas.convertToBlob({ type: 'image/webp', quality: QUALITY });
  const baseName = file.name.replace(/\.[^.]+$/, '');
  return new File([blob], `${baseName}.webp`, { type: 'image/webp' });
}

/**
 * A review photo, always drawn again (lib/review-photos.ts): the copy carries no hidden details (where it was taken, the
 * camera), and a phone photo stands the right way up (the browser turns it as its details say before drawing). At most
 * 1600 on its long side, as WebP. A file the browser can't draw (an iPhone HEIC elsewhere) is sent as it is, and the
 * server says which kinds it takes. The server takes the details out again whatever comes.
 */
export async function prepareReviewPhoto(file: File): Promise<File> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    return file;
  }
  const scale = Math.min(1, MAX_DIMENSION / Math.max(bitmap.width, bitmap.height));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    return file;
  }
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  // Safari can't make WebP and would hand back a large PNG: JPEG there.
  let blob = await canvas.convertToBlob({ type: 'image/webp', quality: QUALITY });
  if (blob.type !== 'image/webp') blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: QUALITY });
  const jpeg = blob.type === 'image/jpeg';
  return new File([blob], jpeg ? 'review-photo.jpg' : 'review-photo.webp', { type: jpeg ? 'image/jpeg' : 'image/webp' });
}
