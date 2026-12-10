import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { hasStripeKeys } from '@/lib/stripe';
import { site } from '@/lib/site';
import { classImage, saveClass, type ClassInput } from '@/lib/classes';
import { classesPolicy } from '@/lib/classes-policy';

export const dynamic = 'force-dynamic';

// POST /api/admin/classes  body: class fields. Makes a class or course.
export async function POST(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  if (!site().classes) return fail('Classes are not switched on for this site.', 404);
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const r = await saveClass(getD1(), json.body as ClassInput, { isImage: classImage, canPayOnline: hasStripeKeys() });
  if (!r.ok) return fail(r.error);
  await classesPolicy(getD1(), true);
  return ok(r);
}
