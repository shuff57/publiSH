import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { cleanCode, createCode } from '@/lib/discounts';
import { hasOrderPolicies } from '@/lib/legal';
import { siteTimeZone } from '@/lib/site';

export const dynamic = 'force-dynamic';

// POST /api/admin/discounts  body: the code's fields (lib/discounts.ts cleanCode). Makes a discount code.
export async function POST(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  if (!hasOrderPolicies()) return fail('This site takes orders by message, so it has no checkout for codes.', 404);
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const c = cleanCode(json.body, siteTimeZone());
  if (!c.ok) return fail(c.error);
  if (!(await createCode(getD1(), c.value))) return fail(`There is already a code ${c.value.code}.`, 409);
  return ok({ code: c.value.code });
}
