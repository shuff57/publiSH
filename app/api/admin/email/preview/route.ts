import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok } from '@/lib/admin-api';
import { cappedJson, notHere } from '@/lib/campaign-api';
import { checkDraft } from '@/lib/campaign-blocks';
import { previewEmail } from '@/lib/campaigns';
import { publicUrl } from '@/lib/email/send';

export const dynamic = 'force-dynamic';

// POST /api/admin/email/preview  body: { subject, preheader, blocks }: the email a draft makes, saved or not, for the
// editor's sandboxed preview frame. Checked like a save; nothing is stored or sent.
export async function POST(req: Request) {
  const off = notHere();
  if (off) return off;
  const denied = await guardWrite(req);
  if (denied) return denied;
  const json = await cappedJson(req);
  if (!json.ok) return json.res;
  const d = checkDraft(json.body, publicUrl().replace(/\/+$/, ''));
  if (!d.ok) return fail(d.error, 400);
  return ok(await previewEmail(getD1(), d.value, new URL(req.url).origin));
}
