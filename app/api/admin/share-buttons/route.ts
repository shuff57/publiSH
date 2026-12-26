import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { requireAdmin } from '@/lib/auth/guards';
import { getShareSettings, resetShareCache, saveShareSettings, validateShareSettings } from '@/lib/share-buttons';

// Share buttons (Admin → Settings, lib/share-buttons.ts): on or off for the site, and whether product and class
// pages show them. Pages show them where the owner adds a Share section.
export async function GET() {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  resetShareCache();
  return ok(await getShareSettings(getD1()));
}

export async function PUT(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const v = validateShareSettings(json.body);
  if (!v.ok) return fail(v.error);
  await saveShareSettings(getD1(), v.value);
  return ok(v.value);
}
