import { requireAdmin } from '@/lib/auth/guards';
import { getD1 } from '@/lib/db';
import { fail, guardWrite, idParam, ok } from '@/lib/admin-api';
import { cappedJson, notHere } from '@/lib/campaign-api';
import { chooseHeld } from '@/lib/campaign-stall';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };

// POST /api/admin/email/campaigns/<id>/held  body: { choice: 'send' | 'drop' }: the client's choice for a campaign held
// after stalling for two days (lib/campaign-stall.ts). Only while it is held: otherwise 409. Logged on the campaign
// (the choice, when, and by which admin).
export async function POST(req: Request, { params }: Ctx) {
  const off = notHere();
  if (off) return off;
  const denied = await guardWrite(req);
  if (denied) return denied;
  const id = await idParam(params);
  if (!id) return fail('No such campaign.', 404);
  const json = await cappedJson(req);
  if (!json.ok) return json.res;
  const choice = (json.body as { choice?: unknown } | null)?.choice;
  if (choice !== 'send' && choice !== 'drop') return fail('Choose to send the rest or drop them.');
  const guard = await requireAdmin();
  const by = guard.ok ? String(guard.session.user?.email || guard.session.user?.id || 'admin') : 'admin';
  const r = await chooseHeld(getD1(), id, choice, by);
  return r.ok ? ok({ dropped: r.dropped }) : fail(r.error, 409);
}
