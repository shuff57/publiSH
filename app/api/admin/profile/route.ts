import { getD1 } from '@/lib/db';
import { requireAdmin } from '@/lib/auth/guards';
import { guardWrite, ok, readJson } from '@/lib/admin-api';
import { IMAGE_URL } from '@/lib/catalog-validate';
import { cleanProfile, getProfile, profileProgress, saveProfile } from '@/lib/site-profile';

export const dynamic = 'force-dynamic';

/** The questionnaire keeps only this site's own uploads (and template pictures) as photos. */
const isImage = (u: string) => IMAGE_URL.test(u) && !u.startsWith('https://');

// GET /api/admin/profile: the client's answers (Get started).
export async function GET() {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  return ok(await getProfile(getD1(), isImage));
}

// PUT /api/admin/profile  body: { profile }: saves the answers as they are typed.
export async function PUT(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const profile = cleanProfile((json.body as { profile?: unknown } | null)?.profile, isImage);
  await saveProfile(getD1(), profile);
  return ok({ saved: true, progress: profileProgress(profile) });
}
