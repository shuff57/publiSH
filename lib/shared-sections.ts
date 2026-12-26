// Shared sections in this site's database (table shared_sections, migration 0084; the rules are in
// lib/builder/shared.ts). Without the table (a site not yet updated) every read is empty and pages show
// as they did before; making one says the site needs an update. Server only.
import { cache } from 'react';
import { bodyOf, refsIn, resolveShared, sameBody, unlinkEverywhere, type SharedBody, type SharedInfo } from './builder/shared';
import type { PageDoc } from './builder/types';
import type { Result } from './builder/validate';
import { site } from './site';
import { shopWords } from './shop-words';
import { isPageKey, pageInfo } from '@/components/site-sections/defaults';

export const noTable = (err: unknown) => /no such table/i.test(String((err as Error)?.message ?? err));

export interface SharedRow {
  id: string;
  name: string;
  type: string;
  published: SharedBody;
  draft: SharedBody | null;
}

function parseBody(json: string | null): SharedBody | null {
  if (!json) return null;
  try {
    const b = JSON.parse(json) as SharedBody;
    return b && typeof b.content === 'object' && typeof b.layout === 'object' ? b : null;
  } catch {
    return null;
  }
}

/**
 * Every shared section, read once per request. `ready` false: the table isn't there yet. Any other failure
 * throws: the editor must not open a page as if its shared sections were gone, or its next save would drop
 * the links for good.
 */
export const sharedRows = cache(async function sharedRows(db: D1Database): Promise<{ ready: boolean; rows: SharedRow[] }> {
  try {
    const r = await db.prepare('SELECT id, name, type, published, draft FROM shared_sections ORDER BY name COLLATE NOCASE').all<{ id: string; name: string; type: string; published: string; draft: string | null }>();
    const rows: SharedRow[] = [];
    for (const x of r.results ?? []) {
      const published = parseBody(x.published);
      if (published) rows.push({ id: x.id, name: x.name, type: x.type, published, draft: parseBody(x.draft) });
    }
    return { ready: true, rows };
  } catch (err) {
    if (!noTable(err)) throw err;
    return { ready: false, rows: [] };
  }
});

/** What visitors see of each shared section, read once per request. Drafts are never read for visitors. */
const liveBodies = cache(async function liveBodies(db: D1Database): Promise<Record<string, { type: string; body: SharedBody }>> {
  try {
    const r = await db.prepare('SELECT id, type, published FROM shared_sections').all<{ id: string; type: string; published: string }>();
    // fromEntries makes every id an own key (never a prototype); resolveShared reads only shared-section ids, as own keys.
    const entries: [string, { type: string; body: SharedBody }][] = [];
    for (const x of r.results ?? []) {
      const body = parseBody(x.published);
      if (body) entries.push([x.id, { type: x.type, body }]);
    }
    return Object.fromEntries(entries);
  } catch (err) {
    if (!noTable(err)) console.error('[shared] read failed', err);
    return {};
  }
});

/** A page as visitors see it: each shared section's published body; a link to one that is gone is left out. */
export async function sharedForVisitors(db: D1Database, doc: PageDoc): Promise<PageDoc> {
  if (!refsIn(doc).length) return doc;
  return resolveShared(doc, await liveBodies(db), 'drop');
}

/** A page for the editor: each shared section's draft when it has one. */
export async function sharedForEditor<T extends PageDoc | null>(db: D1Database, doc: T): Promise<T> {
  if (!doc || !refsIn(doc).length) return doc;
  const { rows } = await sharedRows(db);
  return resolveShared(doc, Object.fromEntries(rows.map((r) => [r.id, { type: r.type, body: r.draft ?? r.published }])), 'drop') as T;
}

type PageRow = { key: string; title: string | null; draft: string | null; published: string | null; scheduled: string | null };

async function pageRows(db: D1Database): Promise<PageRow[]> {
  return (await db.prepare('SELECT key, title, draft, published, scheduled FROM site_pages').all<PageRow>()).results ?? [];
}

const docOf = (json: string | null): PageDoc | null => {
  if (!json) return null;
  try {
    const d = JSON.parse(json) as PageDoc;
    return Array.isArray(d?.sections) ? d : null;
  } catch {
    return null;
  }
};

/** A page's name as Admin → Pages shows it. */
export function pageRowName(r: { key: string; title: string | null }): string {
  return r.title || (isPageKey(r.key) ? pageInfo(r.key, shopWords(site())).name : r.key);
}

/** Where each shared section is used: on published pages, and in drafts or schedules only. */
export async function sharedUsage(db: D1Database): Promise<Record<string, { live: string[]; draft: string[] }>> {
  const out: Record<string, { live: string[]; draft: string[] }> = {};
  for (const r of await pageRows(db).catch(() => [] as PageRow[])) {
    const name = pageRowName(r);
    const live = new Set(refsIn(docOf(r.published)));
    const later = new Set([...refsIn(docOf(r.draft)), ...refsIn(docOf(r.scheduled))]);
    for (const id of live) (out[id] ??= { live: [], draft: [] }).live.push(name);
    for (const id of later) if (!live.has(id)) (out[id] ??= { live: [], draft: [] }).draft.push(name);
  }
  return out;
}

/** The shared sections with where they are used, for the editor and Admin → Pages. */
export async function listShared(db: D1Database): Promise<{ ready: boolean; items: SharedInfo[] }> {
  const [{ ready, rows }, usage] = await Promise.all([sharedRows(db), sharedUsage(db)]);
  return {
    ready,
    items: rows.map((r) => ({ id: r.id, name: r.name, type: r.type, body: r.draft ?? r.published, hasDraft: !!r.draft, usage: usage[r.id] ?? { live: [], draft: [] } })),
  };
}

async function getRow(db: D1Database, id: string): Promise<SharedRow | null> {
  const x = await db.prepare('SELECT id, name, type, published, draft FROM shared_sections WHERE id = ?').bind(id).first<{ id: string; name: string; type: string; published: string; draft: string | null }>();
  const published = x ? parseBody(x.published) : null;
  return x && published ? { id: x.id, name: x.name, type: x.type, published, draft: parseBody(x.draft) } : null;
}

export { getRow as getShared };

/** The kind of each shared section, to check the links a page sends. */
export async function sharedTypes(db: D1Database): Promise<Map<string, string>> {
  try {
    const r = await db.prepare('SELECT id, type FROM shared_sections').all<{ id: string; type: string }>();
    return new Map((r.results ?? []).map((x) => [x.id, x.type]));
  } catch (err) {
    if (!noTable(err)) throw err;
    return new Map();
  }
}

/**
 * A page sent with a link to a shared section that is gone (deleted in another tab) or of another kind:
 * it keeps the words the editor sent, as its own section, rather than losing it. `check` validates the raw
 * doc again; returns the checked doc, or its error.
 */
export async function keepLostLinks(db: D1Database, raw: unknown, doc: PageDoc, check: (raw: unknown) => Result<PageDoc>): Promise<Result<PageDoc>> {
  if (!refsIn(doc).length) return { ok: true, value: doc };
  const types = await sharedTypes(db);
  const lost = new Set(doc.sections.filter((x) => x.shared && types.get(x.shared) !== x.type).map((x) => x.shared));
  if (!lost.size) return { ok: true, value: doc };
  const r = raw as { sections: Record<string, unknown>[] };
  return check({ ...r, sections: r.sections.map((x) => (lost.has(x.shared as string) ? { ...x, shared: undefined } : x)) });
}

/** The pages whose published copy shows shared section `id`, by key. */
export async function livePagesUsing(db: D1Database, id: string): Promise<string[]> {
  return (await pageRows(db)).filter((r) => refsIn(docOf(r.published)).includes(id)).map((r) => r.key);
}

export async function countShared(db: D1Database): Promise<number> {
  return (await db.prepare('SELECT COUNT(*) AS n FROM shared_sections').first<{ n: number }>())?.n ?? 0;
}

/** A new shared section: what visitors will see wherever a published page uses it is `body`. */
export async function createShared(db: D1Database, s: { id: string; name: string; type: string; body: SharedBody }): Promise<void> {
  await db.prepare('INSERT INTO shared_sections (id, name, type, published) VALUES (?, ?, ?, ?)').bind(s.id, s.name, s.type, JSON.stringify(s.body)).run();
}

/** Saves the draft; a draft the same as what visitors see is no draft. False: no such shared section. */
export async function saveSharedDraft(db: D1Database, id: string, body: SharedBody): Promise<{ hasDraft: boolean } | null> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const row = await getRow(db, id);
    if (!row) return null;
    const hasDraft = !sameBody(body, row.published);
    const result = await db.prepare('UPDATE shared_sections SET draft = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND json(published) = json(?)')
      .bind(hasDraft ? JSON.stringify(body) : null, id, JSON.stringify(row.published)).run();
    if (result.meta.changes) return { hasDraft };
  }
  throw new Error('This section changed while saving. Try again.');
}

/** The draft goes live on every published page that uses it. */
export async function publishShared(db: D1Database, id: string, body: SharedBody, expected: Pick<SharedRow, 'published' | 'draft'>): Promise<boolean> {
  const r = await db.prepare(`UPDATE shared_sections SET published = ?, draft = NULL, published_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND json(draft) IS json(?) AND json(published) = json(?)`)
    .bind(JSON.stringify(body), id, expected.draft ? JSON.stringify(expected.draft) : null, JSON.stringify(expected.published)).run();
  return !!r.meta.changes;
}

export async function renameShared(db: D1Database, id: string, name: string): Promise<boolean> {
  const r = await db.prepare('UPDATE shared_sections SET name = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').bind(name, id).run();
  return !!r.meta?.changes;
}

/**
 * Deletes a shared section. Every page that uses it keeps a copy of its own: live and scheduled pages with
 * what visitors see now, drafts with the draft. Old History versions keep the link, which then shows nothing.
 */
export async function deleteShared(db: D1Database, id: string): Promise<boolean> {
  const row = await getRow(db, id);
  if (!row) return false;
  const editorBody = row.draft ?? row.published;
  const next = (json: string | null, body: SharedBody) => {
    const d = docOf(json);
    if (!d || !refsIn(d).includes(id)) return json;
    return JSON.stringify(unlinkEverywhere(d, id, body));
  };
  // Each copy is changed only if it is still what was read: a page saved or published meanwhile is never
  // written back over. Copies that changed meanwhile are read and tried again (a few rounds at most).
  for (let round = 0; round < 3; round++) {
    const stmts: D1PreparedStatement[] = [];
    for (const r of await pageRows(db)) {
      for (const [col, body] of [['published', row.published], ['draft', editorBody], ['scheduled', row.published]] as const) {
        const was = r[col];
        const now = next(was, body);
        if (now !== was) stmts.push(db.prepare(`UPDATE site_pages SET ${col} = ? WHERE key = ? AND ${col} IS ?`).bind(now, r.key, was));
      }
    }
    if (!stmts.length) break;
    await db.batch(stmts);
  }
  await db.prepare('DELETE FROM shared_sections WHERE id = ?').bind(id).run();
  return true;
}

export { bodyOf };
