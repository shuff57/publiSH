import { requireAdmin } from '@/lib/auth/guards';
import { getD1 } from '@/lib/db';
import { fail, idParam, ok } from '@/lib/admin-api';
import { isSessionOrigin } from '@/lib/same-origin';
import { notHere } from '@/lib/campaign-api';
import { sendTest } from '@/lib/campaigns';

export const dynamic = 'force-dynamic';

// POST /api/admin/email/campaigns/<id>/test: sends the campaign to the signed-in admin's own address, and nowhere
// else. The body is ignored: no address can be typed in. Every lock is checked here (lib/campaigns.ts sendTest).
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const off = notHere();
  if (off) return off;
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  if (!isSessionOrigin(req)) return fail('Forbidden', 403);
  const id = await idParam(params);
  if (!id) return fail('No such campaign.', 404);
  const r = await sendTest(getD1(), id, Number(guard.session.user?.id));
  if (!r.ok) return Response.json({ success: false, error: r.error, ...(r.locks ? { locks: r.locks } : {}) }, { status: r.status });
  return ok({ sentTo: r.to });
}
