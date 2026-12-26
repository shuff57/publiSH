import { requireAdmin } from '@/lib/auth/guards';
import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok } from '@/lib/admin-api';
import { cappedJson, notHere } from '@/lib/campaign-api';
import { listAutomatics, setAutomatic } from '@/lib/campaigns';

export const dynamic = 'force-dynamic';

// GET /api/admin/email/automatic: the automatic emails this site offers (lib/campaign-auto.ts), each on or off.
export async function GET() {
  const off = notHere();
  if (off) return off;
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  return ok(await listAutomatics(getD1()));
}

// PUT /api/admin/email/automatic  body: { kind, on, days? }: switches one on or off, and sets the thank-you's delay
// (1 to 14 days). Allowed while sending is locked: nothing goes until it opens, and nothing due before it was switched on.
export async function PUT(req: Request) {
  const off = notHere();
  if (off) return off;
  const denied = await guardWrite(req);
  if (denied) return denied;
  const json = await cappedJson(req);
  if (!json.ok) return json.res;
  const r = await setAutomatic(getD1(), (json.body ?? {}) as Record<string, unknown>);
  return r.ok ? ok({ saved: true }) : fail(r.error, r.status);
}
