// Where pages are kept (D1 tables site_pages and site_page_versions, migrations 0049, 0050, 0052).
// The editor autosaves a draft; Publish copies it to what visitors see and records a version.
// Schedule keeps a checked copy that is published the first time the page is read after its time.
import type { PageDoc } from './types';

export const KEEP_VERSIONS = 20;

export interface PageVersion {
  id: number;
  createdAt: string;
}

export interface PageState {
  draft: PageDoc | null;
  published: PageDoc | null;
  draftUpdatedAt: string | null;
  publishedAt: string | null;
  /** Changes whenever the saved draft or the published page changes. */
  editRevision: string | null;
  versions: PageVersion[];
  /** A copy waiting to go live at `scheduledAt` (ISO, UTC). */
  scheduled: PageDoc | null;
  scheduledAt: string | null;
  /** Search description and share image (every page; built-in pages have no name or address). */
  description: string;
  shareImage: string;
}

function parse(json: unknown): PageDoc | null {
  if (typeof json !== 'string') return null;
  try {
    const d = JSON.parse(json) as PageDoc;
    return d && Array.isArray(d.sections) ? d : null;
  } catch {
    return null;
  }
}

type LiveRow = { published: string | null; scheduled: string | null; scheduled_at: string | null };

const isDue = (at: string | null, now: number) => !!at && Number.isFinite(Date.parse(at)) && Date.parse(at) <= now;

/**
 * Publishes a page's scheduled copy if its time has come. Only the request that clears the schedule
 * records the version, so two visitors arriving together publish it once. The draft is kept unless it
 * is the same as what was scheduled.
 */
async function publishIfDue(db: D1Database, key: string, row: LiveRow | null, now: number): Promise<string | null> {
  if (!row || !row.scheduled || !isDue(row.scheduled_at, now)) return row?.published ?? null;
  const res = await db
    .prepare(
      `UPDATE site_pages SET published = scheduled, published_at = CURRENT_TIMESTAMP,
         draft = CASE WHEN draft = scheduled THEN NULL ELSE draft END,
         draft_updated_at = CASE WHEN draft = scheduled THEN NULL ELSE draft_updated_at END,
         scheduled = NULL, scheduled_at = NULL
       WHERE key = ? AND scheduled_at = ?`
    )
    .bind(key, row.scheduled_at)
    .run();
  if (res.meta?.changes) await recordVersion(db, key, row.scheduled);
  return row.scheduled;
}

/** What visitors see, or null for the built-in layout. A read error also falls back to it. */
export async function getPublishedDoc(db: D1Database, key: string, now = Date.now()): Promise<PageDoc | null> {
  try {
    const row = await db.prepare('SELECT published, scheduled, scheduled_at FROM site_pages WHERE key = ?').bind(key).first<LiveRow>();
    return parse(await publishIfDue(db, key, row, now));
  } catch (err) {
    console.error('[pages] read failed', err);
    return null;
  }
}

/**
 * Publishes every scheduled copy whose time has come. Pages are also published when a visitor opens
 * them; this covers the admin's own lists and the daily job (while the shop is offline, visitors never
 * reach the pages).
 */
export async function publishDueSchedules(db: D1Database, now = Date.now()): Promise<number> {
  const { results } = await db
    .prepare('SELECT key, published, scheduled, scheduled_at FROM site_pages WHERE scheduled IS NOT NULL')
    .all<LiveRow & { key: string }>();
  let n = 0;
  for (const r of results ?? []) {
    if (!isDue(r.scheduled_at, now)) continue;
    await publishIfDue(db, r.key, r, now);
    n++;
  }
  return n;
}

// A read-only summary for the Pages list. Opening the list must not publish a scheduled page.
export async function draftVersions(db: D1Database, key: string) {
  const row = await db.prepare('SELECT draft, published FROM site_pages WHERE key = ?').bind(key)
    .first<{ draft: string | null; published: string | null }>();
  return { draft: parse(row?.draft), published: parse(row?.published) };
}

export async function getPageState(db: D1Database, key: string, now = Date.now()): Promise<PageState> {
  const due = await db.prepare('SELECT published, scheduled, scheduled_at FROM site_pages WHERE key = ?').bind(key).first<LiveRow>();
  if (due?.scheduled && isDue(due.scheduled_at, now)) await publishIfDue(db, key, due, now);
  const [row, versions] = await Promise.all([
    db.prepare('SELECT * FROM site_pages WHERE key = ?').bind(key).first<Record<string, unknown>>(),
    db
      .prepare('SELECT id, created_at FROM site_page_versions WHERE page_key = ? ORDER BY id DESC LIMIT ?')
      .bind(key, KEEP_VERSIONS)
      .all<{ id: number; created_at: string }>(),
  ]);
  return {
    draft: parse(row?.draft),
    published: parse(row?.published),
    draftUpdatedAt: (row?.draft_updated_at as string) ?? null,
    publishedAt: (row?.published_at as string) ?? null,
    editRevision: (row?.edit_revision as string) ?? null,
    versions: (versions.results ?? []).map((v) => ({ id: v.id, createdAt: v.created_at })),
    scheduled: parse(row?.scheduled),
    scheduledAt: (row?.scheduled_at as string) ?? null,
    description: (row?.description as string) ?? '',
    shareImage: (row?.share_image as string) ?? '',
  };
}

export async function saveDraft(db: D1Database, key: string, doc: PageDoc): Promise<void> {
  await db
    .prepare(
      `INSERT INTO site_pages (key, draft, draft_updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(key) DO UPDATE SET draft = excluded.draft, draft_updated_at = CURRENT_TIMESTAMP`
    )
    .bind(key, JSON.stringify(doc))
    .run();
}

/** Reject stale editors atomically, including a save that arrives after the page was deleted. */
export async function saveDraftIfCurrent(db: D1Database, key: string, doc: PageDoc, expected: string | null): Promise<string | null> {
  const next = crypto.randomUUID();
  const result = await db.prepare(`INSERT INTO site_pages (key, draft, draft_updated_at, edit_revision)
    SELECT ?1, ?2, CURRENT_TIMESTAMP, ?3 WHERE ?4 IS NULL OR EXISTS (SELECT 1 FROM site_pages WHERE key = ?1)
    ON CONFLICT(key) DO UPDATE SET draft = excluded.draft, draft_updated_at = CURRENT_TIMESTAMP, edit_revision = excluded.edit_revision
    WHERE site_pages.edit_revision IS ?4`).bind(key, JSON.stringify(doc), next, expected).run();
  return result.meta.changes ? next : null;
}

/** Discard only the draft the editor has seen. */
export async function discardDraftIfCurrent(db: D1Database, key: string, expected: string | null): Promise<{ ok: boolean; revision: string | null }> {
  if (expected === null) {
    const exists = await db.prepare('SELECT key FROM site_pages WHERE key = ?').bind(key).first();
    return { ok: !exists, revision: null };
  }
  const next = crypto.randomUUID();
  const result = await db.prepare('UPDATE site_pages SET draft = NULL, draft_updated_at = NULL, edit_revision = ? WHERE key = ? AND edit_revision = ?')
    .bind(next, key, expected).run();
  return { ok: !!result.meta.changes, revision: result.meta.changes ? next : null };
}

export async function discardDraft(db: D1Database, key: string): Promise<void> {
  await db.prepare('UPDATE site_pages SET draft = NULL, draft_updated_at = NULL WHERE key = ?').bind(key).run();
}

function versionStatements(db: D1Database, key: string, json: string) {
  return [
    db.prepare('INSERT INTO site_page_versions (page_key, doc) VALUES (?, ?)').bind(key, json),
    db
      .prepare(
        `DELETE FROM site_page_versions WHERE page_key = ?1 AND id NOT IN
           (SELECT id FROM site_page_versions WHERE page_key = ?1 ORDER BY id DESC LIMIT ?2)`
      )
      .bind(key, KEEP_VERSIONS),
  ];
}

async function recordVersion(db: D1Database, key: string, json: string): Promise<void> {
  await db.batch(versionStatements(db, key, json));
}

/** The live page and its history never include a deferred style. Keep it on the
 * new page draft in the same transaction so a lost response cannot discard it. */
export async function publishDoc(db: D1Database, key: string, doc: PageDoc, draftLook?: PageDoc['look']): Promise<void> {
  const json = JSON.stringify(doc);
  await db.batch([
    db
      .prepare(
        `INSERT INTO site_pages (key, published, published_at) VALUES (?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(key) DO UPDATE SET published = excluded.published, published_at = CURRENT_TIMESTAMP,
           draft = NULL, draft_updated_at = NULL`
      )
      .bind(key, json),
    ...(draftLook ? [
      db.prepare('UPDATE site_pages SET draft = ?, draft_updated_at = CURRENT_TIMESTAMP WHERE key = ?')
        .bind(JSON.stringify({ ...doc, look: draftLook }), key),
    ] : []),
    ...versionStatements(db, key, json),
  ]);
}

/** Publish, history, an applied look and a new logo are one guarded transaction. `logo`: null takes it away, undefined leaves
 * it. Only the logo of the header's row is written, so menus saved meanwhile stay as they are. */
export async function publishDocIfCurrent(db: D1Database, key: string, doc: PageDoc, expected: string | null, draftLook?: PageDoc['look'], look?: Record<string, unknown>, logo?: PageDoc['logo']): Promise<string | null> {
  const next = crypto.randomUUID();
  const json = JSON.stringify(doc);
  const draft = draftLook ? JSON.stringify({ ...doc, look: draftLook }) : null;
  const current = 'EXISTS (SELECT 1 FROM site_pages WHERE key = ? AND edit_revision = ?)';
  const statements = [
    db.prepare(`INSERT INTO site_pages (key, published, published_at, draft, draft_updated_at, edit_revision)
      SELECT ?1, ?2, CURRENT_TIMESTAMP, ?3, CASE WHEN ?3 IS NULL THEN NULL ELSE CURRENT_TIMESTAMP END, ?4
      WHERE ?5 IS NULL OR EXISTS (SELECT 1 FROM site_pages WHERE key = ?1)
      ON CONFLICT(key) DO UPDATE SET published = excluded.published, published_at = CURRENT_TIMESTAMP,
        draft = excluded.draft, draft_updated_at = excluded.draft_updated_at, edit_revision = excluded.edit_revision
      WHERE site_pages.edit_revision IS ?5`).bind(key, json, draft, next, expected),
    ...(look ? [db.prepare(`INSERT INTO site_theme (id, data, updated_at)
      SELECT 1, json_patch(json(?1), CASE WHEN json_valid((SELECT data FROM site_theme WHERE id = 1))
        AND json_type((SELECT data FROM site_theme WHERE id = 1), '$.css') = 'text'
        THEN json_object('css', json_extract((SELECT data FROM site_theme WHERE id = 1), '$.css')) ELSE '{}' END), CURRENT_TIMESTAMP
      WHERE EXISTS (SELECT 1 FROM site_pages WHERE key = ?2 AND edit_revision = ?3)
      ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = CURRENT_TIMESTAMP`).bind(JSON.stringify(look), key, next)] : []),
    ...(logo !== undefined ? [db.prepare(`INSERT INTO site_menus (key, data, updated_at)
      SELECT 'header', json_object('logo', json(?1)), CURRENT_TIMESTAMP
      WHERE EXISTS (SELECT 1 FROM site_pages WHERE key = ?2 AND edit_revision = ?3)
      ON CONFLICT(key) DO UPDATE SET data = CASE WHEN json_valid(site_menus.data) THEN
        CASE json_type(site_menus.data) WHEN 'object' THEN json_set(site_menus.data, '$.logo', json(?1)) ELSE excluded.data END
        ELSE excluded.data END, updated_at = CURRENT_TIMESTAMP`).bind(JSON.stringify(logo), key, next)] : []),
    db.prepare(`INSERT INTO site_page_versions (page_key, doc) SELECT ?, ? WHERE ${current}`).bind(key, json, key, next),
    db.prepare(`DELETE FROM site_page_versions WHERE page_key = ?1 AND id NOT IN
      (SELECT id FROM site_page_versions WHERE page_key = ?1 ORDER BY id DESC LIMIT ?2)
      AND EXISTS (SELECT 1 FROM site_pages WHERE key = ?1 AND edit_revision = ?3)`).bind(key, KEEP_VERSIONS, next),
  ];
  const result = await db.batch(statements);
  return result[0].meta.changes ? next : null;
}

/**
 * Makes `doc` what visitors see and records a version, like publishDoc, but keeps the owner's draft: `draft` replaces
 * it when given (e.g. with the same change made in it), and is dropped when it is now the same as what is published.
 * Used by Keep B (lib/try-tests.ts), which must not throw away unpublished work on the rest of the page.
 */
export async function publishKeepingDraft(db: D1Database, key: string, doc: PageDoc, draft: PageDoc | null): Promise<void> {
  const json = JSON.stringify(doc);
  const draftJson = draft ? JSON.stringify(draft) : null;
  await db.batch([
    db
      .prepare(
        `UPDATE site_pages SET published = ?1, published_at = CURRENT_TIMESTAMP,
           draft = CASE WHEN ?2 IS NULL OR ?2 = ?1 THEN NULL ELSE ?2 END,
           draft_updated_at = CASE WHEN ?2 IS NULL OR ?2 = ?1 THEN NULL ELSE draft_updated_at END
         WHERE key = ?3`
      )
      .bind(json, draftJson, key),
    ...versionStatements(db, key, json),
  ]);
}

/** Sets `doc` to go live at `at` (ISO, UTC), replacing any earlier schedule. The draft is left as it is. */
export async function scheduleDoc(db: D1Database, key: string, doc: PageDoc, at: string): Promise<void> {
  await db
    .prepare(
      `INSERT INTO site_pages (key, scheduled, scheduled_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET scheduled = excluded.scheduled, scheduled_at = excluded.scheduled_at`
    )
    .bind(key, JSON.stringify(doc), at)
    .run();
}

export async function cancelSchedule(db: D1Database, key: string): Promise<void> {
  await db.prepare('UPDATE site_pages SET scheduled = NULL, scheduled_at = NULL WHERE key = ?').bind(key).run();
}

// ── "Hide this page from search" (migration 0100, site_pages.noindex) ──────────────────────────
// Code can reach a database before its migration (a hand-run deploy, a local copy): reads then fall back to
// the query without the column, as "not hidden", so no page loses its search description or its place in the
// sitemap; turning it on says the site needs an update first.

/** The database has no site_pages.noindex yet (migration 0100). */
export const missingNoindex = (err: unknown) => /no such column:?\s*noindex|has no column named noindex/i.test(String((err as { message?: unknown })?.message ?? err));

/** Turning "Hide this page from search" on before migration 0100 reached this site's database. */
export class NoindexNotReady extends Error {
  constructor() {
    super('Hiding a page from search needs a site update first.');
  }
}

/** Runs `withCol`; without the noindex column, `withoutCol` instead. */
async function orWithoutNoindex<T>(withCol: () => Promise<T>, withoutCol: () => Promise<T>): Promise<T> {
  try {
    return await withCol();
  } catch (err) {
    if (!missingNoindex(err)) throw err;
    return withoutCol();
  }
}

// ── A page's own search title (migration 0114, site_pages.search_title) ─────────────────────────
// Read and written on their own, so a database before the migration reads it as "none" and every other setting
// still saves; only setting one says the site needs an update first.

/** The database has no site_pages.search_title yet (migration 0114). */
export const missingSearchTitle = (err: unknown) => /no such column:?\s*search_title|has no column named search_title/i.test(String((err as { message?: unknown })?.message ?? err));

/** Setting a search title before migration 0114 reached this site's database. */
export class SearchTitleNotReady extends Error {
  constructor() {
    super('A search title of its own needs a site update first.');
  }
}

/** The page's own search title, or '' (none, or a database before migration 0114, or a failed read). */
export async function getSearchTitle(db: D1Database, key: string): Promise<string> {
  try {
    const r = await db.prepare('SELECT search_title FROM site_pages WHERE key = ?').bind(key).first<{ search_title: string | null }>();
    return r?.search_title ?? '';
  } catch (err) {
    if (!missingSearchTitle(err)) console.error('[pages] search title read failed', err);
    return '';
  }
}

/** The database has site_pages.search_title (migration 0114). Checked before a save that sets one, so nothing is half saved. */
export async function searchTitleReady(db: D1Database): Promise<boolean> {
  try {
    await db.prepare('SELECT search_title FROM site_pages LIMIT 0').all();
    return true;
  } catch (err) {
    if (missingSearchTitle(err)) return false;
    throw err;
  }
}

/** Sets (or with '' clears) the page's own search title. The page's row exists: call after its other settings save. */
export async function setSearchTitle(db: D1Database, key: string, title: string): Promise<void> {
  try {
    await db.prepare('UPDATE site_pages SET search_title = ? WHERE key = ?').bind(title || null, key).run();
  } catch (err) {
    if (!missingSearchTitle(err)) throw err;
    if (title) throw new SearchTitleNotReady();
  }
}

// ── A page's own share text (migration 0117, site_pages.share_title / share_description) ─────────
// Like the search title: read and written on their own, so a database before the migration reads them as "none" and
// every other setting (the search title too) still saves; only setting one says the site needs an update first.

/** The database has no site_pages.share_title / share_description yet (migration 0117). */
export const missingShareText = (err: unknown) => /no such column:?\s*share_(title|description)|has no column named share_(title|description)/i.test(String((err as { message?: unknown })?.message ?? err));

/** Setting share text before migration 0117 reached this site's database. */
export class ShareTextNotReady extends Error {
  constructor() {
    super('A share title or share text of its own needs a site update first.');
  }
}

export interface ShareText {
  /** og:title instead of the search title; '' none. */
  title: string;
  /** og:description instead of the search description; '' none. */
  description: string;
}

/** The page's own share text, or '' for each (none, a database before migration 0117, or a failed read). */
export async function getShareText(db: D1Database, key: string): Promise<ShareText> {
  try {
    const r = await db.prepare('SELECT share_title, share_description FROM site_pages WHERE key = ?').bind(key).first<{ share_title: string | null; share_description: string | null }>();
    return { title: r?.share_title ?? '', description: r?.share_description ?? '' };
  } catch (err) {
    if (!missingShareText(err)) console.error('[pages] share text read failed', err);
    return { title: '', description: '' };
  }
}

/** The database has the share text columns (migration 0117). Checked before a save that sets one, so nothing is half saved. */
export async function shareTextReady(db: D1Database): Promise<boolean> {
  try {
    await db.prepare('SELECT share_title, share_description FROM site_pages LIMIT 0').all();
    return true;
  } catch (err) {
    if (missingShareText(err)) return false;
    throw err;
  }
}

/**
 * Sets (or with '' clears) the page's share title and share text; a part left out keeps what is saved. The page's row
 * exists: call after its other settings save.
 */
export async function setShareText(db: D1Database, key: string, t: { title?: string; description?: string }): Promise<void> {
  const sets: string[] = [];
  const values: (string | null)[] = [];
  if (t.title !== undefined) {
    sets.push('share_title = ?');
    values.push(t.title || null);
  }
  if (t.description !== undefined) {
    sets.push('share_description = ?');
    values.push(t.description || null);
  }
  if (!sets.length) return;
  try {
    await db.prepare(`UPDATE site_pages SET ${sets.join(', ')} WHERE key = ?`).bind(...values, key).run();
  } catch (err) {
    if (!missingShareText(err)) throw err;
    if (t.title || t.description) throw new ShareTextNotReady();
  }
}

export interface PageShareRow {
  description: string;
  shareImage: string;
  /** Hidden from search: noindex, and out of the sitemap. */
  noindex: boolean;
}

/**
 * The search description, share image and "hide from search" of any page (a built-in page gets a row on first
 * save). `noindex` left out keeps what is stored.
 */
export async function setPageShare(db: D1Database, key: string, m: { description: string; shareImage: string; noindex?: boolean }): Promise<void> {
  const without = () =>
    db
      .prepare(
        `INSERT INTO site_pages (key, description, share_image) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET description = excluded.description, share_image = excluded.share_image`
      )
      .bind(key, m.description, m.shareImage)
      .run();
  if (m.noindex === undefined) {
    await without();
    return;
  }
  await orWithoutNoindex(
    () =>
      db
        .prepare(
          `INSERT INTO site_pages (key, description, share_image, noindex) VALUES (?, ?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET description = excluded.description, share_image = excluded.share_image, noindex = excluded.noindex`
        )
        .bind(key, m.description, m.shareImage, m.noindex ? 1 : 0)
        .run(),
    async () => {
      if (m.noindex) throw new NoindexNotReady();
      return without();
    }
  );
}

/** Save a reviewed search description only if the editor still has the current one. */
export async function updateSearchDescription(db: D1Database, key: string, before: string, description: string, custom: boolean): Promise<boolean> {
  const statement = custom || before
    ? db.prepare("UPDATE site_pages SET description = ? WHERE key = ? AND COALESCE(description, '') = ?").bind(description, key, before)
    : db.prepare(`INSERT INTO site_pages (key, description) VALUES (?, ?)
        ON CONFLICT(key) DO UPDATE SET description = excluded.description
        WHERE COALESCE(site_pages.description, '') = ''`).bind(key, description);
  return (await statement.run()).meta.changes > 0;
}

export async function getPageShare(db: D1Database, key: string): Promise<PageShareRow> {
  type Row = { description: string | null; share_image: string | null; noindex?: number | null };
  try {
    const r = await orWithoutNoindex(
      () => db.prepare('SELECT description, share_image, noindex FROM site_pages WHERE key = ?').bind(key).first<Row>(),
      () => db.prepare('SELECT description, share_image FROM site_pages WHERE key = ?').bind(key).first<Row>()
    );
    return { description: r?.description ?? '', shareImage: r?.share_image ?? '', noindex: Boolean(r?.noindex) };
  } catch (err) {
    console.error('[pages] share read failed', err);
    return { description: '', shareImage: '', noindex: false };
  }
}

export async function getVersion(db: D1Database, key: string, id: number): Promise<PageDoc | null> {
  const row = await db.prepare('SELECT doc FROM site_page_versions WHERE page_key = ? AND id = ?').bind(key, id).first<{ doc: string }>();
  return parse(row?.doc);
}

// ── Pages the owner makes (migration 0050): an address (slug), a name and a search description ───

export interface PageMeta {
  key: string;
  slug: string;
  title: string;
  description: string;
  hasDraft: boolean;
  isPublished: boolean;
  createdAt: string | null;
  scheduledAt: string | null;
  shareImage: string;
  /** The starting layout it was made from (components/site-sections/defaults.ts STARTERS). */
  starter: string;
  /** Hidden from search (migration 0100). */
  noindex: boolean;
}

type MetaRow = { key: string; slug: string; title: string | null; description: string | null; has_draft: number; is_published: number; created_at: string | null; scheduled_at: string | null; share_image: string | null; starter: string | null; noindex?: number | null };
const META_COLS = `key, slug, title, description, draft IS NOT NULL AS has_draft, published IS NOT NULL AS is_published, created_at, scheduled_at, share_image, starter`;
const META_SQL = `SELECT ${META_COLS}, noindex FROM site_pages`;
/** Before migration 0100. */
const META_SQL_OLD = `SELECT ${META_COLS} FROM site_pages`;
const toMeta = (r: MetaRow): PageMeta => ({
  key: r.key,
  slug: r.slug,
  title: r.title ?? '',
  description: r.description ?? '',
  hasDraft: Boolean(r.has_draft),
  isPublished: Boolean(r.is_published),
  createdAt: r.created_at,
  scheduledAt: r.scheduled_at,
  shareImage: r.share_image ?? '',
  starter: r.starter ?? 'blank',
  noindex: Boolean(r.noindex),
});

/** Whether each page in the table has a draft and a published copy, for the editor's list of pages. */
export async function listPageStatus(db: D1Database): Promise<Map<string, { hasDraft: boolean; isPublished: boolean }>> {
  const { results } = await db
    .prepare('SELECT key, draft IS NOT NULL AS has_draft, published IS NOT NULL AS is_published FROM site_pages')
    .all<{ key: string; has_draft: number; is_published: number }>();
  return new Map((results ?? []).map((r) => [r.key, { hasDraft: Boolean(r.has_draft), isPublished: Boolean(r.is_published) }]));
}

export async function listCustomPages(db: D1Database, now = Date.now()): Promise<PageMeta[]> {
  await publishDueSchedules(db, now);
  const where = ' WHERE slug IS NOT NULL ORDER BY created_at, key';
  const { results } = await orWithoutNoindex(
    () => db.prepare(META_SQL + where).all<MetaRow>(),
    () => db.prepare(META_SQL_OLD + where).all<MetaRow>()
  );
  return (results ?? []).map(toMeta);
}

export async function getCustomPage(db: D1Database, key: string): Promise<PageMeta | null> {
  const where = ' WHERE key = ? AND slug IS NOT NULL';
  const r = await orWithoutNoindex(
    () => db.prepare(META_SQL + where).bind(key).first<MetaRow>(),
    () => db.prepare(META_SQL_OLD + where).bind(key).first<MetaRow>()
  );
  return r ? toMeta(r) : null;
}

/** A published page by its address, for visitors. Unpublished pages are not found (a page scheduled
 *  for the first time appears once its time has come). */
export async function getPublishedBySlug(db: D1Database, slug: string, now = Date.now()): Promise<{ key: string; title: string; description: string; shareImage: string; noindex: boolean; doc: PageDoc } | null> {
  try {
    type Row = LiveRow & { key: string; title: string | null; description: string | null; share_image: string | null; noindex?: number | null };
    const sql = (cols: string) => `SELECT key, title, description, share_image, published, scheduled, scheduled_at${cols} FROM site_pages WHERE slug = ? AND (published IS NOT NULL OR scheduled IS NOT NULL)`;
    const r = await orWithoutNoindex(
      () => db.prepare(sql(', noindex')).bind(slug).first<Row>(),
      () => db.prepare(sql('')).bind(slug).first<Row>()
    );
    if (!r) return null;
    const doc = parse(await publishIfDue(db, r.key, r, now));
    return doc ? { key: r.key, title: r.title ?? '', description: r.description ?? '', shareImage: r.share_image ?? '', noindex: Boolean(r.noindex), doc } : null;
  } catch (err) {
    console.error('[pages] read by address failed', err);
    return null;
  }
}

export async function slugTaken(db: D1Database, slug: string, exceptKey?: string): Promise<boolean> {
  const r = await db.prepare('SELECT key FROM site_pages WHERE slug = ? AND key != ?').bind(slug, exceptKey ?? '').first();
  return Boolean(r);
}

/** A new page with `doc` as its first draft. Not shown to visitors until it is published. */
export async function createCustomPage(db: D1Database, key: string, m: { slug: string; title: string; description: string; starter: string }, doc: PageDoc): Promise<void> {
  await db
    .prepare(
      `INSERT INTO site_pages (key, slug, title, description, starter, draft, draft_updated_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`
    )
    .bind(key, m.slug, m.title, m.description, m.starter, JSON.stringify(doc))
    .run();
}

/** `noindex` left out keeps what is stored. */
export async function setCustomPageMeta(db: D1Database, key: string, m: { slug: string; title: string; description: string; shareImage: string; noindex?: boolean }): Promise<void> {
  const without = () =>
    db
      .prepare('UPDATE site_pages SET slug = ?, title = ?, description = ?, share_image = ? WHERE key = ? AND slug IS NOT NULL')
      .bind(m.slug, m.title, m.description, m.shareImage, key)
      .run();
  if (m.noindex === undefined) {
    await without();
    return;
  }
  await orWithoutNoindex(
    () =>
      db
        .prepare('UPDATE site_pages SET slug = ?, title = ?, description = ?, share_image = ?, noindex = ? WHERE key = ? AND slug IS NOT NULL')
        .bind(m.slug, m.title, m.description, m.shareImage, m.noindex ? 1 : 0, key)
        .run(),
    async () => {
      if (m.noindex) throw new NoindexNotReady();
      return without();
    }
  );
}

/** Takes a page off the site; what was published becomes the draft, so nothing is lost. A scheduled
 *  publish is cancelled too (it would bring the page back). */
export async function unpublishCustomPage(db: D1Database, key: string): Promise<void> {
  await db
    .prepare(
      `UPDATE site_pages SET draft = COALESCE(draft, published), draft_updated_at = CURRENT_TIMESTAMP, published = NULL, published_at = NULL,
         scheduled = NULL, scheduled_at = NULL
       WHERE key = ? AND slug IS NOT NULL`
    )
    .bind(key)
    .run();
}

export async function deleteCustomPage(db: D1Database, key: string): Promise<void> {
  await db.batch([
    db.prepare('DELETE FROM page_follow_up WHERE page_key = ?').bind(key),
    db.prepare('DELETE FROM site_page_versions WHERE page_key = ?').bind(key),
    db.prepare('DELETE FROM site_pages WHERE key = ? AND slug IS NOT NULL').bind(key),
  ]);
}
