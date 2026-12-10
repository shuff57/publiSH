import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { requireAdmin } from '@/lib/auth/guards';
import { getGoogleReviewLink, normalizeGoogleReview, saveGoogleReviewLink } from '@/lib/review-links';

// The site's Google review link (Admin → Reviews; also a Get started question): lib/review-links.ts.
export async function GET() {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  return ok({ url: (await getGoogleReviewLink(getD1())) ?? '' });
}

export async function PUT(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const url = normalizeGoogleReview((json.body as { url?: unknown } | null)?.url);
  if (url === null) return fail('That is not a Google review link. Copy it from your Google Business Profile: “Ask for reviews”.');
  await saveGoogleReviewLink(getD1(), url);
  return ok({ url });
}
