import { getD1 } from '@/lib/db';
import { fail, guardWrite, idParam, ok } from '@/lib/admin-api';
import { cappedJson, notHere } from '@/lib/campaign-api';
import { cancelSchedule, scheduleCampaign } from '@/lib/campaigns';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };

// POST /api/admin/email/campaigns/<id>/schedule  body: { when: 'now' } | { when: 'later', local: 'YYYY-MM-DDTHH:00',
// repeat: 'none' | 'week' | 'month' }: a draft goes out with the next hourly run, or at that hour on the site's clock.
// Every lock is checked here (and again by the hourly run, lib/campaign-run.ts).
export async function POST(req: Request, { params }: Ctx) {
  const off = notHere();
  if (off) return off;
  const denied = await guardWrite(req);
  if (denied) return denied;
  const id = await idParam(params);
  if (!id) return fail('No such campaign.', 404);
  const json = await cappedJson(req);
  if (!json.ok) return json.res;
  const r = await scheduleCampaign(getD1(), id, (json.body ?? {}) as Record<string, unknown>);
  if (!r.ok) return Response.json({ success: false, error: r.error, ...(r.locks ? { locks: r.locks } : {}) }, { status: r.status });
  return ok({ sendAt: r.sendAt });
}

// DELETE /api/admin/email/campaigns/<id>/schedule: back to a draft, only before it starts sending.
export async function DELETE(req: Request, { params }: Ctx) {
  const off = notHere();
  if (off) return off;
  const denied = await guardWrite(req);
  if (denied) return denied;
  const id = await idParam(params);
  if (!id || !(await cancelSchedule(getD1(), id))) return fail('Only an email that hasn’t started sending can be called back.', 409);
  return ok({ cancelled: true });
}
