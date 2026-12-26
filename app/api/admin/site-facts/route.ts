import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { IMAGE_URL } from '@/lib/catalog-validate';
import { cleanOwnFacts } from '@/lib/builder/facts';
import { cleanProfile, EMPTY_PROFILE, PHRASES_MAX_SEO, saveProfile, SITE_FACT_FIELDS, storedForSave } from '@/lib/site-profile';

export const dynamic = 'force-dynamic';

const isImage = (u: string) => IMAGE_URL.test(u) && !u.startsWith('https://');

// PUT /api/admin/site-facts  body: { phone, email, address, hours, facts }: Admin → Pages → Site facts.
// Changes only these answers; the rest of the saved answers (Get started) stay as they are. Pages fill
// facts in as they are shown (lib/builder/facts.ts), so nothing needs publishing.
export async function PUT(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const b = (json.body && typeof json.body === 'object' ? json.body : {}) as Record<string, unknown>;
  const own = cleanOwnFacts(b.facts);
  if (!own.ok) return fail(own.error);
  const db = getD1();
  // Read without getProfile's fallback: a failed read must not save empty answers over the real ones. Nor may a stored
  // profile that can't be read (it would lose every other answer): Admin → Pages already hides this card then, so only
  // a page opened before can get here. Get started's own save still replaces it. A new site has no row yet: empty.
  const stored = await storedForSave(db, isImage);
  if (!stored && (await db.prepare('SELECT 1 AS x FROM site_profile WHERE id = 1').first())) {
    return fail('Your answers couldn’t be read just now, so nothing was saved. Try again.', 500);
  }
  const profile = stored ?? EMPTY_PROFILE;
  // Only the answers sent change; one left out keeps what is stored.
  const sent = Object.fromEntries(SITE_FACT_FIELDS.filter((k) => k in b).map((k) => [k, b[k]]));
  // The phrases are the stored ones (never sent here): kept as they are, however many the add-on allowed.
  const next = cleanProfile({ ...profile, ...sent, ...('facts' in b ? { facts: own.facts } : {}) }, isImage, PHRASES_MAX_SEO);
  await saveProfile(db, next, true);
  return ok({ phone: next.phone, email: next.email, address: next.address, hours: next.hours, facts: next.facts });
}
