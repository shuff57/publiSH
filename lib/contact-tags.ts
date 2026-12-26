// Tags in Admin → Contacts (customer tools 2, migration 0103): the owner's own labels on a person, keyed by normalized
// address like their notes. Admin only: never shown to the person and never in an email. A campaign can go to the part
// of the email list with a tag (lib/contact-groups.ts); only confirmed list members are ever emailed.
import { normEmail } from './norm-email';
import { site } from './site';
import { GROUP_LABEL, GROUPS, type GroupKey } from './contact-groups';

import { BULK_MAX, TAG_MAX, TAG_NAME_MAX, type Tag } from './contact-tag-limits';

export { BULK_MAX, TAG_MAX, TAG_NAME_MAX, type Tag };

/**
 * Characters that show nothing (or a blank) but would make two names that look the same into two tags: every format
 * character (\p{Cf}: zero-width ones, direction marks and embeddings U+200E/F, U+202A-202E, U+2066-2069, the soft
 * hyphen, U+E00xx tag characters, the byte-order mark), the variation selectors (U+FE00-FE0F, U+E0100-E01EF), the
 * combining grapheme joiner U+034F, and the Hangul and Braille blanks (U+115F, U+1160, U+3164, U+FFA0, U+2800); and every
 * Default_Ignorable_Code_Point (the Khmer vowel inherents U+17B4/17B5, the Mongolian selectors U+180B-180D/180F, ...).
 */
const INVISIBLE = /[\p{Cf}\p{Default_Ignorable_Code_Point}\u034f\u115f\u1160\u3164\uffa0\u2800\ufe00-\ufe0f]|[\u{e0100}-\u{e01ef}]/gu;

/** A tag name as stored: one line, no control or invisible characters, spaces collapsed; null when empty or too long. */
export function cleanTagName(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v
    .normalize('NFKC')
    .replace(INVISIBLE, '')
    // Every control character (\p{Cc}: C0, DEL and C1) becomes a space.
    .replace(/\p{Cc}+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // A name must show something: not only combining marks (a lone U+0301) or spaces.
  if (!s.replace(/[\p{M}\s]/gu, '')) return null;
  return [...s].length <= TAG_NAME_MAX ? s : null;
}

/** What makes two names the same tag: the cleaned name in lower case (any letters, not only A-Z; 0103 name_key UNIQUE). */
export const tagKey = (name: string): string => name.normalize('NFC').toLowerCase();

/** A UNIQUE clash from SQLite or D1. */
const isUnique = (err: unknown) => /UNIQUE constraint failed|SQLITE_CONSTRAINT/i.test(err instanceof Error ? err.message : String(err));

export async function listTags(db: D1Database): Promise<Tag[]> {
  const r = await db
    .prepare(`SELECT t.id, t.name, (SELECT COUNT(*) FROM contact_tag_people p WHERE p.tag_id = t.id) AS count FROM contact_tags t ORDER BY t.name_key, t.id`)
    .all<Tag>()
    .catch(() => ({ results: [] as Tag[] }));
  return r.results ?? [];
}

export async function getTag(db: D1Database, id: number): Promise<Tag | null> {
  if (!Number.isInteger(id) || id < 1) return null;
  return (await db.prepare(`SELECT id, name, (SELECT COUNT(*) FROM contact_tag_people WHERE tag_id = ?) AS count FROM contact_tags WHERE id = ?`).bind(id, id).first<Tag>()) ?? null;
}

export type TagResult = { ok: true; id: number } | { ok: false; status: 400 | 404 | 409; error: string };

const badName = (): TagResult => ({ ok: false, status: 400, error: `Give the tag a name of 1 to ${TAG_NAME_MAX} characters.` });

/** The tag with this name (any case), made if it doesn't exist yet, within TAG_MAX (one statement, so two at once can't pass it). */
export async function findOrCreateTag(db: D1Database, rawName: unknown): Promise<TagResult> {
  const name = cleanTagName(rawName);
  if (!name) return badName();
  const key = tagKey(name);
  const found = await db.prepare('SELECT id FROM contact_tags WHERE name_key = ?').bind(key).first<{ id: number }>();
  if (found) return { ok: true, id: found.id };
  const made = await db
    .prepare(`INSERT INTO contact_tags (name, name_key) SELECT ?, ? WHERE (SELECT COUNT(*) FROM contact_tags) < ? ON CONFLICT(name_key) DO NOTHING RETURNING id`)
    .bind(name, key, TAG_MAX)
    .first<{ id: number }>();
  if (made) return { ok: true, id: made.id };
  const again = await db.prepare('SELECT id FROM contact_tags WHERE name_key = ?').bind(key).first<{ id: number }>();
  return again ? { ok: true, id: again.id } : { ok: false, status: 409, error: `You have ${TAG_MAX} tags already. Delete one you don’t use first.` };
}

/** Renames a tag (its id stays, so a campaign for it follows). */
export async function renameTag(db: D1Database, id: number, rawName: unknown): Promise<TagResult> {
  const name = cleanTagName(rawName);
  if (!name) return badName();
  if (!(await getTag(db, id))) return { ok: false, status: 404, error: 'No such tag.' };
  const key = tagKey(name);
  const clash = { ok: false, status: 409, error: 'Another tag already has that name.' } as const;
  if (await db.prepare('SELECT id FROM contact_tags WHERE name_key = ? AND id <> ?').bind(key, id).first()) return clash;
  try {
    await db.prepare('UPDATE contact_tags SET name = ?, name_key = ? WHERE id = ?').bind(name, key, id).run();
  } catch (err) {
    // Another rename or a new tag took the name between the check and this update.
    if (isUnique(err)) return clash;
    throw err;
  }
  return { ok: true, id };
}

/** Plain line on a scheduled email whose tag was deleted: it went back to a draft. */
export const TAG_GONE_NOTE = 'The tag this email was for was deleted, so it went back to a draft. Choose who gets it and schedule it again.';

/**
 * Deletes a tag, everyone's copy of it, and calls back any scheduled email aimed at it (back to a draft with a plain
 * line), in one batch. A draft keeps pointing at the deleted tag and can't be scheduled until another is chosen: never
 * the whole list instead.
 */
export async function deleteTag(db: D1Database, id: number): Promise<boolean> {
  if (!(await getTag(db, id))) return false;
  await db.batch([
    db
      .prepare(
        `UPDATE email_campaigns SET status = 'draft', send_at = NULL, local_at = NULL, repeat = 'none', runs = 0, fail_note = ?, updated_at = datetime('now')
          WHERE kind = 'campaign' AND status = 'scheduled' AND audience = ?`
      )
      .bind(TAG_GONE_NOTE, `tag:${id}`),
    db.prepare('DELETE FROM contact_tag_people WHERE tag_id = ?').bind(id),
    db.prepare('DELETE FROM contact_tags WHERE id = ?').bind(id),
  ]);
  return true;
}

/** A person's tags, by name. */
export async function tagsOf(db: D1Database, email: string): Promise<{ id: number; name: string }[]> {
  const r = await db
    .prepare('SELECT t.id, t.name FROM contact_tag_people p JOIN contact_tags t ON t.id = p.tag_id WHERE p.email = ? ORDER BY t.name COLLATE NOCASE')
    .bind(normEmail(email))
    .all<{ id: number; name: string }>()
    .catch(() => ({ results: [] as { id: number; name: string }[] }));
  return r.results ?? [];
}

export async function addTag(db: D1Database, email: string, tagId: number): Promise<void> {
  await db.prepare('INSERT OR IGNORE INTO contact_tag_people (tag_id, email) VALUES (?, ?)').bind(tagId, normEmail(email)).run();
}

export async function removeTag(db: D1Database, email: string, tagId: number): Promise<boolean> {
  const r = await db.prepare('DELETE FROM contact_tag_people WHERE tag_id = ? AND email = ?').bind(tagId, normEmail(email)).run();
  return (r.meta?.changes ?? 0) > 0;
}

/**
 * Tags everyone in `emails` (worked out by the server, never sent by the browser) in ONE statement: the addresses go
 * in as one JSON array (json_each), so 500 people cost one query, not 500. All or nothing. Returns the new rows.
 */
export async function tagMany(db: D1Database, tagId: number, emails: string[]): Promise<number> {
  if (!emails.length) return 0;
  const r = await db
    .prepare(`INSERT OR IGNORE INTO contact_tag_people (tag_id, email) SELECT ?, value FROM json_each(?)`)
    .bind(tagId, JSON.stringify([...new Set(emails.map(normEmail))]))
    .run();
  return r.meta?.changes ?? 0;
}

/** The ready-made groups this site offers: buyers' groups where it sells, class-goers where it runs classes. */
export function offeredGroups(): GroupKey[] {
  return GROUPS.filter((k) => (k === 'classes' ? !!site().classes : !site().noShop));
}

/** "Who gets it" choices for a campaign (Admin → Email): the offered groups, then every tag. */
export async function audienceOptions(db: D1Database): Promise<{ value: string; label: string }[]> {
  const tags = await listTags(db);
  return [...offeredGroups().map((k) => ({ value: `group:${k}`, label: GROUP_LABEL[k] })), ...tags.map((t) => ({ value: `tag:${t.id}`, label: `Tag: ${t.name}` }))];
}
