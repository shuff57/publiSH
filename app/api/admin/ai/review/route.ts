import { fail, guardWrite, ok } from '@/lib/admin-api';
import { readCapped } from '@/lib/body-size';
import { getD1 } from '@/lib/db';
import { PAGE_COST } from '@/lib/ai/page-edit';
import { reviewRequest, suggestReview } from '@/lib/ai/review';
import { REVIEW_BATCH, REVIEW_IMAGE_MAX } from '@/lib/ai/review-types';
import { aiGate, askWithCredits } from '@/lib/ai/run';

export async function POST(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;

  const raw = await readCapped(req, REVIEW_BATCH * REVIEW_IMAGE_MAX + 32 * 1024);
  if (!raw.ok) return raw.why === 'too_big' ? fail('Those photos are too large to review together.', 413) : fail('Could not read the request.');
  let body: unknown;
  try {
    body = JSON.parse(raw.text);
  } catch {
    return fail('Invalid JSON');
  }
  const review = reviewRequest(body);
  if (!review) return fail('Could not read the review items. Try again.');

  const db = getD1();
  const cost = PAGE_COST.section;
  const gate = await aiGate(db, cost);
  if (!gate.ok) return gate.res;
  const run = await askWithCredits(db, cost, gate.credits, () => suggestReview(review));
  if (!run.ok) return run.res;
  return ok(run.value);
}
