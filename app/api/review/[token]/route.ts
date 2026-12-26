import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { getReviewContext, saveEntry, validateEntry } from '@/lib/guest-book';
import { sendReviewAlert } from '@/lib/email/send';
import { limitByIp } from '@/lib/rate-limit';
import { isSameOrigin } from '@/lib/same-origin';
import { dropUnratedPhotos } from '@/lib/review-photos';
import { imagesBucketOrNull } from '@/lib/r2';
import type { ApiResponse } from '@/lib/types';

const bad = (error: string, status = 400) => NextResponse.json<ApiResponse<never>>({ success: false, error }, { status });

// POST /api/review/[token]: the Guest Book form behind an order's private review link. Creates the
// order's entry or updates it; published at once. The maker gets an email for a new entry.
export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  if (!isSameOrigin(req)) return bad('Forbidden', 403);
  const limited = await limitByIp(req, 'reviewCreate');
  if (limited) return limited;
  const db = getD1();
  const ctx = await getReviewContext(db, (await params).token);
  if (!ctx) return bad('This review link is not valid.', 404);
  if (ctx.closed === 'not-delivered') return bad('You can review this order once it has been delivered.', 409);
  if (ctx.closed === 'too-late') return bad('Reviews for this order are closed.', 409);
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return bad('Invalid JSON body');
  }
  const v = validateEntry(body);
  if (!v.ok) return bad(v.error);
  const { id, created } = await saveEntry(db, ctx, v.value);
  // A piece no longer rated loses its photo, row and file (lib/review-photos.ts).
  await dropUnratedPhotos(db, imagesBucketOrNull(), id);
  if (created) {
    await sendReviewAlert({ orderId: ctx.orderId, name: ctx.displayName, rating: v.value.rating, comment: v.value.comment }).catch((err) =>
      console.error('[review] maker alert failed', err)
    );
  }
  return NextResponse.json<ApiResponse<{ id: number; created: boolean }>>({ success: true, data: { id, created } });
}
