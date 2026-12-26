import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { checkDetails, changesIdentity, detailsLocked, readStoredDetails, saveSiteDetails, DETAIL_KEYS, type DetailsInput } from '@/lib/site-details';
import { site } from '@/lib/site';

export const dynamic = 'force-dynamic';

// PUT /api/admin/policies/details  Admin → Policies → Your details (docs/policy-picker-design.md, slice 3b).
//   { businessName, supportEmail, mailingAddress, damageReportDays, pickupHoldDays, inStockShipDays, confirm? }
// An empty field means "use the standard one". Changing the business name or the support email also needs
// confirm: true (what the policies and emails say about who you are), asked for by the server so no form can skip it.
// A site whose policy Left Hand Dev locked (lib/sites.ts policyLock, or the owner board) refuses it.
export async function PUT(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  if (site().showcase) return fail('Not found', 404);
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const body = (json.body && typeof json.body === 'object' ? json.body : {}) as Record<string, unknown>;
  const input: DetailsInput = {};
  for (const k of DETAIL_KEYS) input[k] = body[k];
  const checked = checkDetails(input);
  if (!checked.ok) return NextResponse.json({ success: false, error: checked.error, field: checked.field }, { status: 400 });
  const db = getD1();
  if (await detailsLocked(db)) return fail('Left Hand Dev chose this site’s policy wording and details. Ask them if you want a change.', 403);
  const before = await readStoredDetails(db);
  if (before === null) return fail('Details can’t be saved yet: this site’s database needs its latest update.', 503);
  if (changesIdentity(before, checked.values) && body.confirm !== true) {
    return NextResponse.json({ success: false, error: 'Changing the business name or support email changes what your policies and emails say about who you are. Confirm to continue.', confirm: true }, { status: 409 });
  }
  const saved = await saveSiteDetails(db, checked.values);
  if (!saved.ok) return fail(saved.error, saved.locked ? 403 : 500);
  return ok({ saved: true });
}
