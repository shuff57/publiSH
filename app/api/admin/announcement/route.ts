import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { saveAnnouncement, validateAnnouncement } from '@/lib/announcement';
import { isDropStore } from '@/lib/storefront';
import { site } from '@/lib/site';

// PUT /api/admin/announcement: the scrolling notice above a drop shop's header (lib/announcement.ts).
export async function PUT(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  if (!isDropStore(site())) return fail('This site has no announcement bar.', 404);
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const v = validateAnnouncement(json.body);
  if (!v.ok) return fail(v.error);
  await saveAnnouncement(getD1(), v.value);
  return ok(v.value);
}
