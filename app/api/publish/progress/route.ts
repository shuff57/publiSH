import { getD1 } from '@/lib/db';
import { IMAGE_URL } from '@/lib/catalog-validate';
import { isOpenPreview } from '@/lib/preview';
import { getProfile, profileProgress } from '@/lib/site-profile';
import { getChecklist } from '@/lib/site-profile-checklist';

// GET /api/publish/progress (client previews and trials only): how far the client is with Get started, as
// four numbers, for the owner's board on publiSH's /admin (lib/publish-owner-sites.ts). Public on purpose and
// counts only: no answers, no names, no step titles. A live customer's site answers 404, like /views.
export async function GET() {
  if (!isOpenPreview()) return new Response('Not found', { status: 404 });
  try {
    const db = getD1();
    const stored = await getProfile(db, (u) => IMAGE_URL.test(u) && !u.startsWith('https://'));
    const steps = await getChecklist(db, stored);
    const { answered, total } = profileProgress(stored.profile);
    return Response.json(
      { stepsDone: steps.filter((s) => s.done).length, steps: steps.length, answered, questions: total },
      { headers: { 'cache-control': 'public, max-age=60' } }
    );
  } catch {
    return Response.json({ stepsDone: null }, { status: 503, headers: { 'cache-control': 'no-store' } });
  }
}
