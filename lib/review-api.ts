// Shared plumbing for the product review routes (app/api/reviews/**). They exist only on a drop shop
// (lib/storefront.ts): every other site answers 404 before anything else is looked at.
import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth/config';
import { getD1 } from '@/lib/db';
import { fail, readJson } from '@/lib/admin-api';
import { limitByIp, type RatePolicyName } from '@/lib/rate-limit';
import { getProductReviews, type ReviewViewer } from '@/lib/reviews';
import { isSessionOrigin } from '@/lib/same-origin';
import { site } from '@/lib/site';
import { isDropStore } from '@/lib/storefront';

export { fail, readJson };

export const reviewsOff = (): NextResponse | null => (isDropStore(site()) ? null : fail('Not found', 404));

/** A positive integer path segment, or null. */
export function pathId(s: string): number | null {
  return /^[1-9]\d{0,14}$/.test(s) ? Number(s) : null;
}

export async function reviewViewer(): Promise<ReviewViewer> {
  const user = (await auth())?.user;
  return {
    customerId: user?.role === 'customer' && user.customerId ? user.customerId : undefined,
    isAdmin: user?.role === 'admin',
  };
}

/**
 * The gate for a write: a drop shop, from the sign-in address (the write rides on a session), signed in as a
 * customer (or, where `admin` is allowed, an admin), and within the rate limit.
 */
export async function reviewWrite(
  req: Request,
  opts: { admin?: boolean; limit?: RatePolicyName } = {}
): Promise<{ ok: true; viewer: ReviewViewer } | { ok: false; res: Response }> {
  const off = reviewsOff();
  if (off) return { ok: false, res: off };
  if (!isSessionOrigin(req)) return { ok: false, res: fail('Forbidden', 403) };
  const viewer = await reviewViewer();
  if (!viewer.customerId && !(opts.admin && viewer.isAdmin)) return { ok: false, res: fail('Unauthorized', 401) };
  const limited = opts.limit ? await limitByIp(req, opts.limit) : null;
  if (limited) return { ok: false, res: limited };
  return { ok: true, viewer };
}

/** Every route answers with the product's reviews as this viewer sees them, so the page just shows the answer. */
export async function summaryResponse(productId: number, viewer: ReviewViewer, status = 200): Promise<NextResponse> {
  return NextResponse.json(
    { success: true, data: await getProductReviews(getD1(), productId, viewer) },
    { status, headers: { 'Cache-Control': 'private, no-store' } }
  );
}

/** The rating (1 to 5) as sent, or null. */
export function parseRating(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 5 ? v : null;
}

/** The trimmed words, or an error to send. */
export function parseText(v: unknown, max: number): { text: string } | { error: string } {
  const text = typeof v === 'string' ? v.trim() : '';
  if (!text) return { error: 'body is required' };
  if (text.length > max) return { error: `It can be at most ${max.toLocaleString('en-US')} characters.` };
  return { text };
}
