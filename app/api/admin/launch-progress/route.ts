import { requireAdmin } from '@/lib/auth/guards';
import { getD1 } from '@/lib/db';
import { fail, ok } from '@/lib/admin-api';
import { IMAGE_URL } from '@/lib/catalog-validate';
import { getProfile } from '@/lib/site-profile';
import { getChecklist } from '@/lib/site-profile-checklist';

// Re-read the actual checklist after a page update. Publishing can change
// the first unfinished task. Do not return the owner's setup answers.
export async function GET() {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  try {
    const db = getD1();
    const profile = await getProfile(db, url => IMAGE_URL.test(url) && !url.startsWith('https://'));
    if (profile.failed) return fail('Could not load launch progress.', 503);
    const steps = await getChecklist(db, profile);
    const index = steps.findIndex(step => !step.done);
    const next = steps[index];
    const response = ok({
      done: steps.filter(step => step.done).length,
      total: steps.length,
      nextNumber: next ? index + 1 : null,
      next: next?.id === 'about' ? 'Business setup' : next?.title ?? null,
    });
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  } catch {
    return fail('Could not load launch progress.', 503);
  }
}
