import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { requireAdmin } from '@/lib/auth/guards';
import { getSocialLinks, resetSocialCache, saveSocialLinks, validateSocialLinks } from '@/lib/social-links';

// The site's social accounts (Admin → Settings, lib/social-links.ts): the footer's icons and the
// structured data's sameAs. Saved links show on every page within a few seconds.
export async function GET() {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  resetSocialCache();
  return ok(await getSocialLinks(getD1()));
}

export async function PUT(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const v = validateSocialLinks(json.body);
  if (!v.ok) return fail(v.error);
  await saveSocialLinks(getD1(), v.value);
  return ok({ links: v.value, saved: true });
}
