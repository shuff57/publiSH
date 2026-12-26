import { requireAdmin } from '@/lib/auth/guards';
import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok } from '@/lib/admin-api';
import { cappedJson, notHere } from '@/lib/campaign-api';
import { campaignLocks, listCampaigns, listNumbers, saveDraft } from '@/lib/campaigns';

export const dynamic = 'force-dynamic';

// GET /api/admin/email/campaigns: the list's numbers, the campaigns, and what locks sending (lib/campaigns.ts).
export async function GET() {
  const off = notHere();
  if (off) return off;
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  const db = getD1();
  const [numbers, campaigns, locks] = await Promise.all([listNumbers(db), listCampaigns(db), campaignLocks()]);
  return ok({ numbers, campaigns, locks });
}

// POST /api/admin/email/campaigns  body: { subject, preheader, blocks }: a new draft. Drafts can be written while
// sending is locked; nothing is sent from here.
export async function POST(req: Request) {
  const off = notHere();
  if (off) return off;
  const denied = await guardWrite(req);
  if (denied) return denied;
  const json = await cappedJson(req);
  if (!json.ok) return json.res;
  const r = await saveDraft(getD1(), null, json.body);
  return r.ok ? ok({ id: r.id }) : fail(r.error, r.status);
}
