import { getD1 } from '@/lib/db';
import { saveSettings } from '@/lib/catalog';
import { validateSettings } from '@/lib/catalog-validate';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';

// PUT /api/admin/settings: shipping and pickup.
export async function PUT(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const v = validateSettings(json.body);
  if (!v.ok) return fail(v.error);
  await saveSettings(getD1(), v.value);
  return ok(v.value);
}
