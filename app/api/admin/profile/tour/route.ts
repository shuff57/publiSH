import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { IMAGE_URL } from '@/lib/catalog-validate';
import { cleanProfile, EMPTY_PROFILE, PHRASES_MAX_SEO } from '@/lib/site-profile';
import { applyTour, isTourAction, tourView } from '@/lib/make-it-yours';
import { homePublished, offersTour } from '@/lib/make-it-yours-data';

export const dynamic = 'force-dynamic';

const isImage = (u: string) => IMAGE_URL.test(u) && !u.startsWith('https://');

// POST /api/admin/profile/tour  body: { action: 'start' } | { action: 'done' | 'skip' | 'again', step }
//   | { action: 'finish', did: step[] }  → the tour
// "Make it yours" (lib/make-it-yours.ts). Writes the tour alone, in one statement, so a Get started save landing at
// the same time keeps its answers (and its saves keep the tour: app/api/admin/profile). Publishes nothing, sends nothing.
export async function POST(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  if (!isTourAction(json.body)) return fail('Send a step and what to do with it.');
  const db = getD1();
  try {
    // Compare the whole row when writing: another tab may save the profile or tour between the read and write.
    // Retry from the newer row instead of overwriting its progress, including when another request inserts it first.
    for (let attempt = 0; attempt < 5; attempt++) {
      const row = await db.prepare('SELECT data FROM site_profile WHERE id = 1').first<{ data: string }>();
      const profile = row ? cleanProfile(JSON.parse(row.data), isImage, PHRASES_MAX_SEO) : EMPTY_PROFILE;
      if (!offersTour(profile.tour.startedAt ? false : await homePublished(db), !!profile.tour.startedAt)) return fail('This is offered once the first version of your site is ready.', 409);
      const tour = applyTour(profile.tour, json.body, new Date().toISOString());
      const saved = row
        ? await db.prepare(`UPDATE site_profile SET data = json_set(data, '$.tour', json(?)), updated_at = CURRENT_TIMESTAMP WHERE id = 1 AND data = ? RETURNING id`)
            .bind(JSON.stringify(tour), row.data).first()
        : await db.prepare(`INSERT INTO site_profile (id, data, updated_at) VALUES (1, ?, CURRENT_TIMESTAMP) ON CONFLICT(id) DO NOTHING RETURNING id`)
            .bind(JSON.stringify({ ...EMPTY_PROFILE, tour })).first();
      if (saved) return ok(tourView(tour));
    }
    return fail('Your progress changed in another tab. Try again.', 409);
  } catch (err) {
    console.error('[make-it-yours] save failed', err instanceof Error ? err.name : 'error');
    return fail('Your progress couldn’t be saved just now. Try again.', 500);
  }
}
