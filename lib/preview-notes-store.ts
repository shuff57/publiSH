// Notes on previews, on the client site (lib/preview-notes.ts): when notes are on, and the notes table.
import { site } from './site';
import { isOpenPreview, isTrial } from './preview';
import { storedStage } from './site-stage';
import { ownPasswordKey } from './preview-password';
import { ADDS_PER_HOUR, notesKeyFrom, OPEN_MAX, PER_HOUR, type NewNote, type PreviewNote } from './preview-notes';

type Env = Record<string, string | undefined>;

/**
 * Whether this Worker could have notes at all: a client site whose stage the owner board sets, an open
 * preview, not a trial, never publiSH's own site and never 4U3D. Cheap (no database): the layout uses it to
 * decide whether to load the notes tag at all. Routes also need notesOpen.
 */
export function notesOnHere(env: Env = process.env as Env): boolean {
  const s = site();
  return !s.showcase && s.key !== '3d4u' && s.stageFromBoard === true && isOpenPreview(env) && !isTrial(env);
}

type Db = {
  prepare: (sql: string) => {
    bind: (...v: unknown[]) => { first: <T>() => Promise<T | null>; run: () => Promise<unknown>; all: <T>() => Promise<{ results: T[] }> };
    first: <T>() => Promise<T | null>;
  };
};

/**
 * Notes are open: notesOnHere AND the stage the board last gave, stored in this site's own database, is
 * "preview". The PREVIEW var alone is not enough: it is also the fallback when publiSH and this database can't
 * be read, which a live site or a trial must never fall back into here (lib/site-stage.ts).
 */
export async function notesOpen(db: Db, env: Env = process.env as Env): Promise<boolean> {
  if (!notesOnHere(env)) return false;
  return (await storedStage(db as unknown as Parameters<typeof storedStage>[0])) === 'preview';
}

/** This site's notes key (from its own preview-password key), or null when it has none. */
export async function ownNotesKey(env: Record<string, unknown>): Promise<string | null> {
  const k = ownPasswordKey(env);
  return k ? notesKeyFrom(k) : null;
}

type Row = { id: number; path: string; place: string; anchor: string; screen: string; body: string; author: string; created_at: string; done_at: string | null };
const toNote = (r: Row): PreviewNote => ({
  id: r.id,
  path: r.path,
  place: r.place,
  anchor: r.anchor,
  screen: r.screen === 'phone' ? 'phone' : 'desktop',
  body: r.body,
  author: r.author,
  createdAt: r.created_at,
  doneAt: r.done_at,
});

/** Every note: open ones first (oldest first, the order they were left), then done ones (latest done first). */
export async function listNotes(db: Db): Promise<PreviewNote[]> {
  const { results } = await db
    .prepare(
      `SELECT id, path, place, anchor, screen, body, author, created_at, done_at FROM preview_notes
       ORDER BY done_at IS NOT NULL, CASE WHEN done_at IS NULL THEN id END ASC, done_at DESC, id DESC LIMIT ?`
    )
    .bind(OPEN_MAX + 100)
    .all<Row>();
  return results.map(toNote);
}

/**
 * Adds a note, holding both limits in the same statement (open notes on the site, notes added in the last
 * hour), so two at once can't slip past. 'full': a limit is reached.
 */
export async function addNote(db: Db, note: NewNote, author: string, now = new Date()): Promise<{ ok: true; id: number } | { ok: false; why: 'full' }> {
  const at = now.toISOString().replace('T', ' ').slice(0, 19);
  const hourAgo = new Date(now.getTime() - 3600_000).toISOString().replace('T', ' ').slice(0, 19);
  const row = await db
    .prepare(
      `INSERT INTO preview_notes (path, place, anchor, screen, body, author, created_at)
       SELECT ?, ?, ?, ?, ?, ?, ?
       WHERE (SELECT COUNT(*) FROM preview_notes WHERE done_at IS NULL) < ?
         AND (SELECT COUNT(*) FROM preview_notes WHERE created_at > ?) < ?
       RETURNING id`
    )
    .bind(note.path, note.place, note.anchor, note.screen, note.body, author.slice(0, 120), at, OPEN_MAX, hourAgo, ADDS_PER_HOUR)
    .first<{ id: number }>();
  return row ? { ok: true, id: row.id } : { ok: false, why: 'full' };
}

/** Takes back an open note the client left (a done one stays: the owner acted on it). */
export async function removeNote(db: Db, id: number): Promise<boolean> {
  const res = (await db.prepare('DELETE FROM preview_notes WHERE id = ? AND done_at IS NULL').bind(id).run()) as { meta?: { changes?: number } };
  return !!res?.meta?.changes;
}

/** The board's "Mark done" (done) or "Reopen". False: no such note. */
export async function markNote(db: Db, id: number, done: boolean, now = new Date()): Promise<boolean> {
  const stmt = done
    ? db.prepare('UPDATE preview_notes SET done_at = COALESCE(done_at, ?) WHERE id = ?').bind(now.toISOString().replace('T', ' ').slice(0, 19), id)
    : db.prepare('UPDATE preview_notes SET done_at = NULL WHERE id = ?').bind(id);
  const res = (await stmt.run()) as { meta?: { changes?: number } };
  return !!res?.meta?.changes;
}

/** Records a signed request's nonce the first time it is seen, holding the hour's quota in the same statement. */
export async function claimNotesNonce(db: Db, nonce: string, nowSec = Math.floor(Date.now() / 1000)): Promise<'ok' | 'replay' | 'limited'> {
  await db.prepare('DELETE FROM notes_requests WHERE seen_at < ?').bind(nowSec - 3600).run();
  const res = (await db
    .prepare(`INSERT OR IGNORE INTO notes_requests (nonce, seen_at) SELECT ?, ? WHERE (SELECT COUNT(*) FROM notes_requests) < ?`)
    .bind(nonce, nowSec, PER_HOUR)
    .run()) as { meta?: { changes?: number } };
  if (res?.meta?.changes) return 'ok';
  const seen = await db.prepare('SELECT 1 AS x FROM notes_requests WHERE nonce = ?').bind(nonce).first<{ x: number }>();
  return seen ? 'replay' : 'limited';
}
