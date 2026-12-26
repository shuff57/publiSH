import { requireAdmin } from '@/lib/auth/guards';
import { getD1 } from '@/lib/db';
import { fail, guardWrite, idParam, ok } from '@/lib/admin-api';
import { cappedJson, notHere } from '@/lib/campaign-api';
import { deleteDraft, getCampaign, saveDraft } from '@/lib/campaigns';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };

// GET /api/admin/email/campaigns/<id>: one campaign, its blocks re-checked (lib/campaigns.ts).
export async function GET(_req: Request, { params }: Ctx) {
  const off = notHere();
  if (off) return off;
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  const id = await idParam(params);
  const c = id ? await getCampaign(getD1(), id) : null;
  return c ? ok(c) : fail('No such campaign.', 404);
}

// PUT /api/admin/email/campaigns/<id>  body: { subject, preheader, blocks }: changes a draft (only a draft).
export async function PUT(req: Request, { params }: Ctx) {
  const off = notHere();
  if (off) return off;
  const denied = await guardWrite(req);
  if (denied) return denied;
  const id = await idParam(params);
  if (!id) return fail('No such campaign.', 404);
  const json = await cappedJson(req);
  if (!json.ok) return json.res;
  const r = await saveDraft(getD1(), id, json.body);
  return r.ok ? ok({ id: r.id }) : fail(r.error, r.status);
}

// DELETE /api/admin/email/campaigns/<id>: deletes a draft (only a draft).
export async function DELETE(req: Request, { params }: Ctx) {
  const off = notHere();
  if (off) return off;
  const denied = await guardWrite(req);
  if (denied) return denied;
  const id = await idParam(params);
  if (!id || !(await deleteDraft(getD1(), id))) return fail('No such draft.', 404);
  return ok({ deleted: true });
}
