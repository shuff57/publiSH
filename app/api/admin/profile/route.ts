import { getD1 } from '@/lib/db';
import { requireAdmin } from '@/lib/auth/guards';
import { guardWrite, ok, readJson } from '@/lib/admin-api';
import { IMAGE_URL } from '@/lib/catalog-validate';
import { cleanProfile, getProfile, profileProgress, saveProfile, SITE_FACT_FIELDS, storedForSave } from '@/lib/site-profile';
import { keepPhrases, phraseBoxes } from '@/lib/seo-phrase-boxes';
import { EMPTY_TOUR } from '@/lib/make-it-yours';

export const dynamic = 'force-dynamic';

/** The questionnaire keeps only this site's own uploads (and template pictures) as photos. */
const isImage = (u: string) => IMAGE_URL.test(u) && !u.startsWith('https://');

// GET /api/admin/profile: the client's answers (Get started).
export async function GET() {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.res;
  return ok(await getProfile(getD1(), isImage));
}

// PUT /api/admin/profile  body: { profile, seen? }: saves the answers as they are typed. `seen` is phone, email,
// address and hours as this tab last loaded or saved them: one it didn't change keeps the stored value, so a
// tab left open never undoes a change made since in Admin → Pages → Site facts (those show on pages at once).
export async function PUT(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const db = getD1();
  // The owner's own site facts belong to Admin → Pages → Site facts: a Get started tab left open keeps them.
  // Read without getProfile's fallback: a failed read must not save the facts away.
  const stored = await storedForSave(db, isImage);
  const b = (json.body ?? {}) as { profile?: unknown; seen?: unknown };
  // Search phrases: as many as the boxes Get started shows (3, or 10 with SEO tracking); any saved beyond them stay.
  const boxes = await phraseBoxes();
  const sent = cleanProfile(b.profile, isImage, boxes);
  // "Make it yours" progress belongs to app/api/admin/profile/tour: a Get started tab never changes it.
  const profile = { ...sent, phrases: keepPhrases(sent.phrases, stored?.phrases ?? [], boxes), facts: stored?.facts ?? [], tour: stored?.tour ?? EMPTY_TOUR };
  const seenInput = b.seen && typeof b.seen === 'object' ? b.seen : null;
  const seen = seenInput ? cleanProfile(seenInput, isImage, boxes) : null;
  const preserveGoogleReview = !!seenInput && !!seen && 'googleReview' in seenInput && sent.googleReview === seen.googleReview;
  if (stored && seenInput && seen) {
    for (const k of SITE_FACT_FIELDS) {
      if (JSON.stringify(sent[k]) === JSON.stringify(seen[k])) (profile as Record<string, unknown>)[k] = stored[k];
    }
    // The search phrases the same way: Page settings saves them too (app/api/admin/profile/phrases). Only when the tab
    // sent the phrases it last saw (a tab from before this, which doesn't, saves its own as before).
    if ('phrases' in seenInput && JSON.stringify(sent.phrases) === JSON.stringify(seen.phrases)) profile.phrases = stored.phrases;
  }
  await saveProfile(db, profile, preserveGoogleReview);
  return ok({ saved: true, progress: profileProgress(profile) });
}
