

import { getCloudflareContext } from '@opennextjs/cloudflare';

const ALLOWED_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
export const MAX_SIZE_BYTES = 5 * 1024 * 1024; // 5MB

export function getR2Bucket(): R2Bucket {
  const ctx = getCloudflareContext();
  return ctx.env.IMAGES as R2Bucket;
}

/** The bucket, or null where there is none (tests, a bare `next start`): for deletes that a daily sweep backs up. */
export function imagesBucketOrNull(): R2Bucket | null {
  try {
    return (getCloudflareContext().env.IMAGES as R2Bucket | undefined) ?? null;
  } catch {
    return null;
  }
}

/**
 * Base URL for uploaded images. Read from the Worker env first: under `next dev` the
 * wrangler [vars] are only on the Cloudflare context, not process.env.
 */
export function r2PublicBase(): string {
  let fromEnv: string | undefined;
  try {
    fromEnv = (getCloudflareContext().env as { R2_PUBLIC_URL?: string }).R2_PUBLIC_URL;
  } catch {
    fromEnv = undefined;
  }
  return (fromEnv ?? process.env.R2_PUBLIC_URL ?? '/api/images').replace(/\/$/, '');
}

export function generateImageKey(productSlug: string, originalName: string): string {
  const sanitized = originalName
    .toLowerCase()
    .replace(/[^a-z0-9.-]/g, '-')
    .replace(/-+/g, '-');
  const timestamp = Date.now();
  return `products/${productSlug}/${timestamp}-${sanitized}`;
}

export async function uploadImage(
  bucket: R2Bucket,
  file: File,
  filename: string
): Promise<string> {
  if (!ALLOWED_TYPES.includes(file.type)) {
    throw new Error(`Invalid file type: ${file.type}. Allowed: jpeg, png, webp`);
  }
  if (file.size > MAX_SIZE_BYTES) {
    throw new Error(`File too large: ${file.size} bytes. Maximum: 5MB`);
  }

  const arrayBuffer = await file.arrayBuffer();
  await bucket.put(filename, arrayBuffer, {
    httpMetadata: { contentType: file.type },
  });

  return `${r2PublicBase()}/${filename}`;
}

export async function deleteImage(bucket: R2Bucket, key: string): Promise<void> {
  await bucket.delete(key);
}
