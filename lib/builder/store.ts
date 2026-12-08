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

/** Makes `doc` what visitors see, clears the draft, and keeps the last KEEP_VERSIONS versions. */
export async function publishDoc(db: D1Database, key: string, doc: PageDoc): Promise<void> {
  const json = JSON.stringify(doc);
  await db.batch([
    db
      .prepare(
        `INSERT INTO site_pages (key, published, published_at) VALUES (?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(key) DO UPDATE SET published = excluded.published, published_at = CURRENT_TIMESTAMP,
           draft = NULL, draft_updated_at = NULL`
      )
      .bind(key, json),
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

/** The search description and share image of any page (a built-in page gets a row on first save). */
export async function setPageShare(db: D1Database, key: string, m: { description: string; shareImage: string }): Promise<void> {
  await db
    .prepare(
      `INSERT INTO site_pages (key, description, share_image) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET description = excluded.description, share_image = excluded.share_image`
    )
    .bind(key, m.description, m.shareImage)
    .run();
}

export async function getPageShare(db: D1Database, key: string): Promise<{ description: string; shareImage: string }> {
  try {
    const r = await db.prepare('SELECT description, share_image FROM site_pages WHERE key = ?').bind(key).first<{ description: string | null; share_image: string | null }>();
    return { description: r?.description ?? '', shareImage: r?.share_image ?? '' };
  } catch (err) {
    console.error('[pages] share read failed', err);
    return { description: '', shareImage: '' };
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
}

type MetaRow = { key: string; slug: string; title: string | null; description: string | null; has_draft: number; is_published: number; created_at: string | null; scheduled_at: string | null; share_image: string | null; starter: string | null };
const META_SQL = `SELECT key, slug, title, description, draft IS NOT NULL AS has_draft, published IS NOT NULL AS is_published, created_at, scheduled_at, share_image, starter FROM site_pages`;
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
  const { results } = await db.prepare(`${META_SQL} WHERE slug IS NOT NULL ORDER BY created_at, key`).all<MetaRow>();
  return (results ?? []).map(toMeta);
}

export async function getCustomPage(db: D1Database, key: string): Promise<PageMeta | null> {
  const r = await db.prepare(`${META_SQL} WHERE key = ? AND slug IS NOT NULL`).bind(key).first<MetaRow>();
  return r ? toMeta(r) : null;
}

/** A published page by its address, for visitors. Unpublished pages are not found (a page scheduled
 *  for the first time appears once its time has come). */
export async function getPublishedBySlug(db: D1Database, slug: string, now = Date.now()): Promise<{ key: string; title: string; description: string; shareImage: string; doc: PageDoc } | null> {
  try {
    const r = await db
      .prepare('SELECT key, title, description, share_image, published, scheduled, scheduled_at FROM site_pages WHERE slug = ? AND (published IS NOT NULL OR scheduled IS NOT NULL)')
      .bind(slug)
      .first<LiveRow & { key: string; title: string | null; description: string | null; share_image: string | null }>();
    if (!r) return null;
    const doc = parse(await publishIfDue(db, r.key, r, now));
    return doc ? { key: r.key, title: r.title ?? '', description: r.description ?? '', shareImage: r.share_image ?? '', doc } : null;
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

export async function setCustomPageMeta(db: D1Database, key: string, m: { slug: string; title: string; description: string; shareImage: string }): Promise<void> {
  await db
    .prepare('UPDATE site_pages SET slug = ?, title = ?, description = ?, share_image = ? WHERE key = ? AND slug IS NOT NULL')
    .bind(m.slug, m.title, m.description, m.shareImage, key)
    .run();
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
    db.prepare('DELETE FROM site_page_versions WHERE page_key = ?').bind(key),
    db.prepare('DELETE FROM site_pages WHERE key = ? AND slug IS NOT NULL').bind(key),
  ]);
}
