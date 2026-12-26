// The free card's daily tidy (custom-worker.js scheduled(), publiSH's Worker only): sign-in links a day after they
// ran out (used or not), sessions once they have run out (lib/market-cards.ts), and the email log's record of each
// sign-in email after a day (publiSH's Worker has no other email_log purge; the privacy page says a day). Also the
// photo sweep: a card photo folder that no card uses (photos added, then never saved, or a delete that stopped
// part-way) goes, with its row in card_photo_folders, once nothing in it is newer than a day. Imports nothing, so the
// Worker file can use it.
export async function purgeCardLogins(db: D1Database, now = Math.floor(Date.now() / 1000)): Promise<void> {
  await db.batch([
    db.prepare('DELETE FROM card_logins WHERE expires_at < ?').bind(now - 86_400),
    db.prepare('DELETE FROM card_sessions WHERE expires_at < ?').bind(now),
    db.prepare(`DELETE FROM email_log WHERE kind = 'card_signin' AND created_at < datetime(?, 'unixepoch')`).bind(now - 86_400),
  ]);
}

/** An object in R2 and when it was put there (ms), or null when the bucket doesn't say. */
export interface StoredObject {
  key: string;
  uploaded: number | null;
}

/** Every object under a prefix (R2 lists 1,000 at a time). */
export async function listObjects(bucket: R2Bucket, prefix: string): Promise<StoredObject[]> {
  const out: StoredObject[] = [];
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix, cursor });
    for (const o of page.objects) {
      const at = (o as { uploaded?: Date }).uploaded;
      out.push({ key: o.key, uploaded: at instanceof Date ? at.getTime() : null });
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return out;
}

/** Deletes every object under a prefix, whatever its age (R2 deletes up to 1,000 keys at a time). */
export async function deleteFolder(bucket: R2Bucket, prefix: string): Promise<number> {
  const keys = (await listObjects(bucket, prefix)).map((o) => o.key);
  for (let i = 0; i < keys.length; i += 1000) await bucket.delete(keys.slice(i, i + 1000));
  return keys.length;
}

/** How long a folder no card uses is kept: about a day after the last photo went into it. */
export const UNSAVED_FOLDER_TTL_SEC = 86_400;

/** The key range one folder's photos sit in: from `cards/<folder>/` up to, not including, `cards/<folder>0` ('0' follows '/'). */
const folderRange = (folder: string) => [`cards/${folder}/`, `cards/${folder}0`] as const;

/**
 * Removes every card photo folder (cards/<folder>/ in R2, and its row in card_photo_folders) that no card uses and
 * that has had nothing new for a day. The bucket is passed in from the Worker's env (env.MARKET); with none, only
 * the rows are looked at and nothing is deleted.
 *
 * A card can be saved while the sweep runs, so what it read is checked again as it deletes: the folder's row goes
 * first, in one statement that holds only while no card has that address and no saved piece points into the folder,
 * and the photos go only when that statement deleted the row. A folder with no row goes only while no piece points
 * into it.
 */
export async function sweepCardPhotos(db: D1Database, bucket: R2Bucket | null | undefined, now = Math.floor(Date.now() / 1000)): Promise<{ folders: number; photos: number }> {
  if (!bucket) return { folders: 0, photos: 0 };
  const cutoffMs = (now - UNSAVED_FOLDER_TTL_SEC) * 1000;
  // Every folder in R2, with its newest photo.
  const folders = new Map<string, { keys: string[]; newest: number }>();
  for (const o of await listObjects(bucket, 'cards/')) {
    const m = /^cards\/([^/]+)\//.exec(o.key);
    if (!m) continue;
    const f = folders.get(m[1]) ?? { keys: [], newest: 0 };
    f.keys.push(o.key);
    // An object with no upload time is treated as new, so it is never deleted by mistake.
    f.newest = Math.max(f.newest, o.uploaded ?? Number.MAX_SAFE_INTEGER);
    folders.set(m[1], f);
  }
  // Every folder the database knows, and whether a card still has that address.
  const { results } = await db
    .prepare(
      `SELECT f.folder, f.email, f.created_at,
              EXISTS (SELECT 1 FROM makers m WHERE m.kind = 'card' AND m.owner_email = f.email) AS has_card
         FROM card_photo_folders f`
    )
    .all<{ folder: string; email: string; created_at: number; has_card: number }>();
  const known = new Map((results ?? []).map((r) => [r.folder, r]));
  let swept = 0;
  let photos = 0;
  for (const folder of new Set([...folders.keys(), ...known.keys()])) {
    const row = known.get(folder);
    if (row?.has_card) continue;
    const inR2 = folders.get(folder);
    const newest = Math.max(inR2?.newest ?? 0, row ? row.created_at * 1000 : 0);
    if (newest > cutoffMs) continue;
    const [lo, hi] = folderRange(folder);
    if (row) {
      const gone = await db
        .prepare(
          `DELETE FROM card_photo_folders
            WHERE folder = ?1 AND email = ?2
              AND NOT EXISTS (SELECT 1 FROM makers m WHERE m.kind = 'card' AND m.owner_email = ?2)
              AND NOT EXISTS (SELECT 1 FROM maker_pieces p WHERE p.photo_key >= ?3 AND p.photo_key < ?4)`
        )
        .bind(folder, row.email, lo, hi)
        .run();
      // A card was saved meanwhile (or a piece points here): the folder stays, photos and all.
      if (!gone.meta?.changes) continue;
    } else {
      const used = await db.prepare('SELECT 1 AS x FROM maker_pieces WHERE photo_key >= ? AND photo_key < ? LIMIT 1').bind(lo, hi).first();
      if (used) continue;
    }
    if (inR2?.keys.length) {
      for (let i = 0; i < inR2.keys.length; i += 1000) await bucket.delete(inR2.keys.slice(i, i + 1000));
      photos += inR2.keys.length;
    }
    swept++;
  }
  return { folders: swept, photos };
}
