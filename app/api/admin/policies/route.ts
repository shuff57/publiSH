import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { followTemplate, getSitePolicy, pickPolicyKind } from '@/lib/privacy-policy';
import { site } from '@/lib/site';

export const dynamic = 'force-dynamic';

// POST /api/admin/policies  Admin → Policies (docs/policy-picker-design.md).
//   { action: 'use', kind }   pick a ready-made pack; a later Home template no longer switches it
//   { action: 'follow' }      go back to following the Home template
// A site whose policy the platform owner locked (lib/sites.ts policyLock) refuses both.
export async function POST(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  if (site().showcase) return fail('Not found', 404);
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const b = (json.body ?? {}) as { action?: unknown; kind?: unknown };
  const db = getD1();
  const result = b.action === 'use' ? await pickPolicyKind(db, b.kind) : b.action === 'follow' ? await followTemplate(db) : null;
  if (!result) return fail('Choose a pack, or follow your template.');
  if (!result.ok) return fail(result.error, result.locked ? 403 : 400);
  const policy = await getSitePolicy(db);
  return ok({ kind: policy.kind, pinned: policy.pinned, changed: result.changed });
}
