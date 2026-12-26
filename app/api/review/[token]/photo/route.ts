import { NextResponse } from 'next/server';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { getD1 } from '@/lib/db';
import { getReviewContext } from '@/lib/guest-book';
import { checkPhoto } from '@/lib/collab-photo';
import { dropEntryPhoto, keepReviewPhoto } from '@/lib/review-photos';
import { sendReviewPhotoAlert } from '@/lib/email/send';
import { bodyTooBig } from '@/lib/body-size';
import { MAX_SIZE_BYTES, getR2Bucket } from '@/lib/r2';
import { checkRateLimit, limitByIp } from '@/lib/rate-limit';
import { isSameOrigin } from '@/lib/same-origin';
import type { ImagesBinding } from '@/lib/photo-copy';
import type { ApiResponse } from '@/lib/types';

const bad = (error: string, status = 400) => NextResponse.json<ApiResponse<never>>({ success: false, error }, { status });

function imagesBinding(): ImagesBinding | null {
  try {
    return ((getCloudflareContext().env as unknown as { IMG?: ImagesBinding }).IMG) ?? null;
  } catch {
    return null;
  }
}

/**
 * The review this link belongs to, open for changes, with the piece rated on it: what a photo needs. Anything else is
 * the same plain refusal a review gets (app/api/review/[token]).
 */
async function target(req: Request, token: string, productId: number) {
  const db = getD1();
  const ctx = await getReviewContext(db, token);
  if (!ctx) return { res: bad('This review link is not valid.', 404) } as const;
  if (ctx.closed === 'not-delivered') return { res: bad('You can review this order once it has been delivered.', 409) } as const;
  if (ctx.closed === 'too-late') return { res: bad('Reviews for this order are closed.', 409) } as const;
  if (!ctx.existing) return { res: bad('Save your review first, then add a photo.', 409) } as const;
  if (!Number.isInteger(productId) || !ctx.existing.pieces.some((p) => p.productId === productId)) {
    return { res: bad('Rate this piece first, then add a photo of it.', 400) } as const;
  }
  return { db, ctx, entryId: ctx.existing.id } as const;
}

// POST /api/review/[token]/photo (multipart: productId, photo): one photo for a piece's review, waiting for the shop's
// approval (lib/review-photos.ts). Replaces the piece's earlier photo, which then waits again.
export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  if (!isSameOrigin(req)) return bad('Forbidden', 403);
  const limited = await limitByIp(req, 'reviewPhoto');
  if (limited) return limited;
  // Before reading the body: a photo and its one field, never more (and never an unsized body).
  const big = bodyTooBig(req, MAX_SIZE_BYTES + 64 * 1024);
  if (big) return big;
  const form = await req.formData().catch(() => null);
  const file = form?.get('photo');
  if (!(file instanceof File)) return bad('Choose a photo.');
  const t = await target(req, (await params).token, Number(form?.get('productId')));
  if (t.res) return t.res;
  const checked = await checkPhoto(file);
  if (!checked.ok) return bad(checked.why === 'too_big' ? 'That photo is too large (at most 5 MB).' : 'That file is not a photo we can take (JPEG, PNG or WebP).', checked.why === 'too_big' ? 413 : 415);
  const productId = Number(form!.get('productId'));
  const kept = await keepReviewPhoto(t.db, getR2Bucket(), { entryId: t.entryId, productId, bytes: checked.bytes, type: checked.type }, imagesBinding());
  if (!kept.ok) return bad('That file is not a photo we can take (JPEG, PNG or WebP).', 415);
  // One email an hour for each review at most, however many times its photos are swapped.
  const alert = await checkRateLimit(t.db, 'reviewPhotoAlert', `entry-${t.entryId}`).catch(() => ({ allowed: false }));
  if (alert.allowed) {
    const piece = t.ctx.items.find((i) => i.productId === productId)?.name ?? 'a piece';
    await sendReviewPhotoAlert({ orderId: t.ctx.orderId, name: t.ctx.displayName, piece }).catch((err) =>
      console.error('[review] photo alert failed', err instanceof Error ? err.name : 'error')
    );
  }
  return NextResponse.json<ApiResponse<{ id: number; status: 'pending' }>>({ success: true, data: { id: kept.id, status: 'pending' } });
}

// DELETE /api/review/[token]/photo?productId=: the buyer takes their photo off a piece's review (row and file, at once).
export async function DELETE(req: Request, { params }: { params: Promise<{ token: string }> }) {
  if (!isSameOrigin(req)) return bad('Forbidden', 403);
  const limited = await limitByIp(req, 'reviewPhoto');
  if (limited) return limited;
  const productId = Number(new URL(req.url).searchParams.get('productId'));
  const t = await target(req, (await params).token, productId);
  if (t.res) return t.res;
  const gone = await dropEntryPhoto(t.db, getR2Bucket(), t.entryId, productId);
  return gone ? NextResponse.json<ApiResponse<{ removed: true }>>({ success: true, data: { removed: true } }) : bad('There is no photo on this piece.', 404);
}
