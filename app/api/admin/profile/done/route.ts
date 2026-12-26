import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok } from '@/lib/admin-api';
import { IMAGE_URL } from '@/lib/catalog-validate';
import { getProfile, markSubmitted, profileProgress, setupAnswers } from '@/lib/site-profile';
import { sendIntakeDone } from '@/lib/email/send';

export const dynamic = 'force-dynamic';

// Only the explicit Notify action sends email. Reserve one attempt across tabs while
// the provider responds, without marking the checklist complete before it accepts.
export async function POST(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const db = getD1();
  const attempt = await db.prepare(
    `INSERT INTO rate_limits (key, window_start, count) VALUES ('intake:site', unixepoch(), 1)
     ON CONFLICT(key) DO UPDATE SET window_start = excluded.window_start
     WHERE window_start < unixepoch() - 300 RETURNING window_start`
  ).first<{ window_start: number }>();
  if (!attempt) return fail('A notification is already in progress. Check again shortly.', 409);
  try {
    const stored = await getProfile(db, (u) => IMAGE_URL.test(u) && !u.startsWith('https://'));
    if (stored.failed) return fail('Could not load your saved answers. Try again.', 503);
    if (stored.submittedAt && await db.prepare(
      "SELECT 1 FROM site_profile WHERE id = 1 AND submitted_at >= datetime('now', '-1 hour')"
    ).first()) return ok({ submitted: true });
    if (!setupAnswers(stored.profile).some(Boolean)) return fail('Add your business name or another answer before notifying the team.');
    const progress = profileProgress(stored.profile);
    const result = await sendIntakeDone({ name: stored.profile.name, progress }).catch(() => null);
    if (!result?.success) return fail('Your answers are saved. We couldn’t send the notification. Try again or email support@lefthanddev.com.', 503);
    await markSubmitted(db);
    return ok({ submitted: true });
  } finally {
    await db.prepare("DELETE FROM rate_limits WHERE key = 'intake:site' AND window_start = ?")
      .bind(attempt.window_start).run();
  }
}
