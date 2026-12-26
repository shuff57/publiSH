import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { fail, guardWrite, ok, readJson } from '@/lib/admin-api';
import { bodyTooBig } from '@/lib/body-size';
import { IMAGE_URL } from '@/lib/catalog-validate';
import { cleanProfile, EMPTY_PROFILE, PHRASES_MAX_SEO } from '@/lib/site-profile';
import { keepPhrases, phraseBoxes } from '@/lib/seo-phrase-boxes';
import { site } from '@/lib/site';

export const dynamic = 'force-dynamic';

const isImage = (u: string) => IMAGE_URL.test(u) && !u.startsWith('https://');
/** Ten phrases of PHRASE_MAX characters, twice (typed and seen), with room to spare. */
const BODY_MAX = 8 * 1024;

const phrasesOf = (raw: unknown) => cleanProfile({ phrases: raw }, isImage, PHRASES_MAX_SEO).phrases;
const same = (a: string[], b: string[]) => JSON.stringify(a) === JSON.stringify(b);

/** Someone saved other phrases since this dialog opened: nothing saved; here are the ones stored now. */
const changed = (phrases: string[]) =>
  NextResponse.json(
    { success: false, error: 'The search phrases were changed somewhere else since you opened this. Here they are now: make your change again, then Save.', data: { phrases } },
    { status: 409 }
  );

// PUT /api/admin/profile/phrases  body: { phrases: string[], seen: string[] }  → { phrases, boxes }
// The site's search phrases only, from Page settings: the way into them on a live site, where the menu has no Get started
// (2026-12-12). Every other Get started answer stays as stored. Same rules as Get started (app/api/admin/profile): as
// many as the boxes (3, or 10 with SEO tracking, lib/seo-phrase-boxes.ts); any saved beyond them are kept.
// `seen`: the phrases as the dialog loaded them. When the stored ones differ (saved in another tab meanwhile), nothing
// is saved: 409 with the current ones. The write changes the phrases alone, in one statement that also checks they are
// still the ones read, so a save landing in between (here or in Get started) is never undone; and never touches a stored
// profile that isn't valid JSON (it would lose the client's other answers).
export async function PUT(req: Request) {
  const denied = await guardWrite(req);
  if (denied) return denied;
  // publiSH's own site has no Get started answers.
  if (site().showcase) return fail('Not found', 404);
  const big = bodyTooBig(req, BODY_MAX);
  if (big) return big;
  const json = await readJson(req);
  if (!json.ok) return json.res;
  const b = (json.body ?? {}) as { phrases?: unknown; seen?: unknown };
  if (!Array.isArray(b.phrases) || !Array.isArray(b.seen)) return fail('Send the search phrases, and the ones you started from, as lists.', 400);
  const seen = phrasesOf(b.seen);
  const db = getD1();
  try {
    const boxes = await phraseBoxes();
    const typed = cleanProfile({ phrases: b.phrases }, isImage, boxes).phrases;
    const row = await db.prepare('SELECT data FROM site_profile WHERE id = 1').first<{ data: string }>();
    if (!row) {
      if (seen.length) return changed([]);
      const phrases = keepPhrases(typed, [], boxes);
      const made = await db
        .prepare(`INSERT INTO site_profile (id, data, updated_at) VALUES (1, ?, CURRENT_TIMESTAMP) ON CONFLICT(id) DO NOTHING RETURNING id`)
        .bind(JSON.stringify({ ...EMPTY_PROFILE, phrases }))
        .first();
      // Get started saved first: its phrases may differ.
      if (!made) return changed(await current(db));
      return ok({ phrases, boxes });
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(row.data);
    } catch {
      parsed = null;
    }
    if (!parsed || typeof parsed !== 'object') return fail('Your answers couldn’t be read just now, so nothing was saved. Try again.', 500);
    const raw = (parsed as { phrases?: unknown }).phrases;
    const stored = phrasesOf(raw);
    if (!same(stored, seen)) return changed(stored);
    const phrases = keepPhrases(typed, stored, boxes);
    const saved = await db
      .prepare(
        `UPDATE site_profile SET data = json_set(data, '$.phrases', json(?)), updated_at = CURRENT_TIMESTAMP
          WHERE id = 1 AND json_valid(data) AND json(COALESCE(json_extract(data, '$.phrases'), '[]')) = json(?)
          RETURNING id`
      )
      .bind(JSON.stringify(phrases), JSON.stringify(Array.isArray(raw) ? raw : []))
      .first();
    // Another save changed the phrases between the read and the write.
    if (!saved) return changed(await current(db));
    return ok({ phrases, boxes });
  } catch (err) {
    console.error('[profile] saving search phrases failed', err);
    return fail('The search phrases couldn’t be saved just now. Try again.', 500);
  }
}

async function current(db: D1Database): Promise<string[]> {
  const row = await db.prepare('SELECT data FROM site_profile WHERE id = 1').first<{ data: string }>();
  try {
    return row ? phrasesOf((JSON.parse(row.data) as { phrases?: unknown }).phrases) : [];
  } catch {
    return [];
  }
}
