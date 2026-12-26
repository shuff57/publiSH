import { requireAdmin } from '@/lib/auth/guards';
import { getD1 } from '@/lib/db';
import { fail, ok } from '@/lib/admin-api';
import { notHere } from '@/lib/campaign-api';
import { audienceCount, checkAudience } from '@/lib/campaigns';

export const dynamic = 'force-dynamic';

// GET /api/admin/email/audience?audience=group:repeat|tag:<id>  (none: the whole list): how many people on the email list
// it reaches now, and how many are in the group or have the tag at all (Admin → Email's "Who gets it").
export async function GET(req: Request) {
  const off = notHere();
  if (off) return off;
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  const raw = new URL(req.url).searchParams.get('audience');
  const db = getD1();
  const a = await checkAudience(db, raw || null);
  if (!a.ok) return fail(a.error, 404);
  const n = await audienceCount(db, a.value);
  return n ? ok(n) : fail('That tag no longer exists.', 404);
}
