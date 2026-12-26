import { getD1 } from '@/lib/db';
import { bodyTooBig } from '@/lib/body-size';
import { dropUnusedPhotos, photoPrefix, saveCard, validateCard } from '@/lib/market-cards';
import { marketBucket } from '@/lib/market-bucket';
import { json, refuse, signedIn } from './_shared';

// POST /api/publish/card (JSON): saves the signed-in maker's own card. A new card waits for the owner's Approve; an
// edit keeps its status, and the owner's Hide holds; a listed card with a new shop link waits for the owner again.
// Photos must be this maker's own uploads (their R2 folder), and the ones the card no longer uses are removed once
// they are an hour old (so a photo just added in another tab stays).
export async function POST(req: Request) {
  const no = refuse(req);
  if (no) return no;
  const email = await signedIn(req);
  if (!email) return json({ ok: false, error: 'You’re signed out. Ask for a new link.' }, 401);
  const big = bodyTooBig(req, 64 * 1024);
  if (big) return big;
  const body = await req.json().catch(() => null);
  const prefix = await photoPrefix(getD1(), email);
  const v = validateCard(body, prefix);
  if (!v.ok) return json({ ok: false, error: v.error }, 400);
  const saved = await saveCard(getD1(), email, v.card);
  const bucket = marketBucket();
  if (bucket) await dropUnusedPhotos(bucket, prefix, v.card.pieces.map((p) => p.photoKey)).catch((err) => console.error('[card] photo tidy failed', err instanceof Error ? err.name : 'error'));
  return json({ ok: true, ...saved });
}
