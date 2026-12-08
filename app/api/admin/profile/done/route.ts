import { getD1 } from '@/lib/db';
import { guardWrite, ok } from '@/lib/admin-api';
import { IMAGE_URL } from '@/lib/catalog-validate';
import { getProfile, markSubmitted, profileProgress } from '@/lib/site-profile';
import { sendIntakeDone } from '@/lib/email/send';

export const dynamic = 'force-dynamic';

// POST /api/admin/profile/done: the client pressed "I'm done". The platform owner is emailed, at most
// once an hour (lib/site-profile.ts markSubmitted); the answers stay editable afterwards.
export async function POST(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const db = getD1();
  const tell = await markSubmitted(db);
  if (tell) {
    const { profile } = await getProfile(db, (u) => IMAGE_URL.test(u));
    await sendIntakeDone({ name: profile.name, progress: profileProgress(profile) }).catch((err) => console.error('[profile] owner email failed', err));
  }
  return ok({ submitted: true });
}
