import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { cleanRule, createRule } from '@/lib/auto-discounts';
import { hasOrderPolicies } from '@/lib/legal';
import { siteTimeZone } from '@/lib/site';

export const dynamic = 'force-dynamic';

// POST /api/admin/auto-discounts  body: the rule's fields (lib/auto-discounts.ts cleanRule). Makes an automatic
// discount, switched on (refused while another of its kind is on).
export async function POST(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  if (!hasOrderPolicies()) return fail('This site takes orders by message, so it has no checkout for discounts.', 404);
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const c = cleanRule(json.body, siteTimeZone());
  if (!c.ok) return fail(c.error);
  const r = await createRule(getD1(), c.value);
  if (!r.ok) return fail(r.error, 409);
  return ok({ id: r.id });
}
