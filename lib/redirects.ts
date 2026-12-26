// Moved addresses (migration 0079, page_redirects). When an address finds no page, the Worker asks
// resolveRedirect() and sends the visitor on with a 301 (custom-worker.js), so links people saved, shared or
// found in a search keep working after a page moves, is deleted, or the site replaces an older one.
//
// Rows come from three places: a page's address changing (recordMove), a page deleted or unpublished
// with a place chosen for its visitors (pageGone), and the owner's own list in Admin → Pages (addRedirect).
// A live page always wins: the lookup only happens on a 404, so a row under a page's address does nothing.
//
// The Worker imports this file, so it uses relative imports only. A site whose database does not have the
// table yet still renames, deletes and answers 404 as before (every reader treats "no such table" as empty).
import { DROP_ONLY_SLUGS, ROUTE_SLUGS } from './page-slugs';
import { ASSET_PATHS } from './custom-css';

/** Where a moved address goes: one of the owner's own pages (follows it when it moves), or a built-in page. */
export type RedirectTarget = { key: string } | { path: string };

export const MAX_OWNER_REDIRECTS = 500;
const MAX_PATH = 300;

/** True for "no such table" (a site whose database is behind on migrations). */
export const missingTable = (err: unknown) => /no such table/i.test(String((err as { message?: unknown })?.message ?? err));

/**
 * An address in the one form the table keeps: the path only, decoded, lower case, single slashes and no
 * trailing slash. Takes a path or a whole address ("https://old-site.com/About-Us/?ref=x" → "/about-us").
 * null when it is not an address.
 */
export function normalizePath(input: string): string | null {
  let raw = input.trim();
  if (!raw) return null;
  if (/^https?:\/\//i.test(raw)) {
    try {
      raw = new URL(raw).pathname;
    } catch {
      return null;
    }
  }
  raw = raw.replace(/[?#].*$/, '');
  if (!raw.startsWith('/') || raw.length > MAX_PATH * 3) return null;
  let path: string;
  try {
    path = decodeURIComponent(raw);
  } catch {
    return null;
  }
  path = path.toLowerCase().replace(/\/{2,}/g, '/');
  if (path.length > 1) path = path.replace(/\/+$/, '');
  // After decoding, % ? and # would read differently a second time round (removing a row passes the stored
  // value back through here), so an address that holds them is refused.
  if (!path || path.length > MAX_PATH || /[\s\\<>"%?#]/.test(path) || /[\u0000-\u001f\u007f]/.test(path)) return null;
  return path;
}

/** A Location the Worker can send: a path on this site only, never "//other-site" or a whole address. */
export function safeLocation(path: string): string | null {
  return path.startsWith('/') && !path.startsWith('//') && !path.includes('\\') ? path : null;
}

/** null when the owner may add this old address; otherwise what is wrong with it, in words. `drop`: on a drop shop (lib/storefront.ts). */
export function fromProblem(input: string, drop = false): string | null {
  const path = normalizePath(input);
  if (!path) return 'Type the old address, for example /about-us or a whole link to the old page.';
  if (path === '/') return 'The home page is always here; pick another address.';
  const first = path.split('/')[1];
  if (ROUTE_SLUGS.has(first) && (drop || !DROP_ONLY_SLUGS.has(first))) return `/${first} is used by this site, so visitors would never be sent on from there.`;
  return null;
}

type TargetRow = { slug: string | null; published: string | null; scheduled_at: string | null };
const isLive = (t: TargetRow, now: number) =>
  !!t.slug && (t.published !== null || (!!t.scheduled_at && Number.isFinite(Date.parse(t.scheduled_at)) && Date.parse(t.scheduled_at) <= now));

/**
 * Where a visitor to `pathname` should be sent, or null (then they see "Page not found"). A row pointing at
 * one of the owner's pages that is not on the site right now goes one step further, to where that page's
 * own address was sent when it was unpublished, if anywhere.
 */
/**
 * Addresses a moved-address row never answers for: the API, the admin, the build's files and the site's asset
 * files (lib/custom-css.ts ASSET_PATHS). A picture a stylesheet asks for must stay a picture (or a 404): never a
 * redirect to a page, which would count as a visit and could carry what a visitor typed.
 */
export function neverRedirected(pathname: string): boolean {
  const p = pathname.toLowerCase();
  return /^\/(api|admin|_next)(\/|$)/.test(p) || ASSET_PATHS.some((a) => p.startsWith(a) || p === a.replace(/\/$/, ''));
}

export async function resolveRedirect(db: D1Database, pathname: string, now = Date.now()): Promise<string | null> {
  const path = normalizePath(pathname);
  if (!path || path === '/') return null;
  if (neverRedirected(path)) return null;
  try {
    // A live page at this address written another way (/Fair, /fair/): send the visitor to it, so a row
    // left under a page that is back on the site never takes them elsewhere.
    const here = await db.prepare("SELECT slug, published, scheduled_at FROM site_pages WHERE slug IS NOT NULL AND '/' || slug = ?").bind(path).first<TargetRow>();
    if (here && isLive(here, now)) return pathname === path ? null : safeLocation(path);
    return await follow(db, path, now, 0);
  } catch (err) {
    if (!missingTable(err)) console.error('[redirects] lookup failed', (err as Error)?.name ?? 'error');
    return null;
  }
}

async function follow(db: D1Database, path: string, now: number, hop: number): Promise<string | null> {
  const row = await db.prepare('SELECT to_key, to_path FROM page_redirects WHERE from_path = ?').bind(path).first<{ to_key: string | null; to_path: string | null }>();
  if (!row) return null;
  if (row.to_path !== null) return safeLocation(row.to_path);
  const t = await db
    .prepare('SELECT slug, published, scheduled_at FROM site_pages WHERE key = ? AND slug IS NOT NULL')
    .bind(row.to_key)
    .first<TargetRow>();
  if (!t?.slug) return null;
  if (isLive(t, now)) return safeLocation(`/${t.slug}`);
  const own = `/${t.slug}`;
  return hop === 0 && own !== path ? follow(db, own, now, 1) : null;
}

const upsert = (db: D1Database, from: string, to: RedirectTarget, source: 'move' | 'gone' | 'owner') =>
  db
    .prepare(
      `INSERT INTO page_redirects (from_path, to_key, to_path, source) VALUES (?, ?, ?, ?)
       ON CONFLICT (from_path) DO UPDATE SET to_key = excluded.to_key, to_path = excluded.to_path, source = excluded.source, created_at = CURRENT_TIMESTAMP`
    )
    .bind(from, 'key' in to ? to.key : null, 'path' in to ? to.path : null, source);

/**
 * A page moved from /oldSlug to /newSlug: the old address now sends visitors to the page. Only for a page
 * that has been on the site (published now, or has a published version): a page nobody could see has no
 * old links. A row under the new address is dropped, since the page lives there now. Never fails the move.
 */
export async function recordMove(db: D1Database, key: string, oldSlug: string, newSlug: string): Promise<boolean> {
  if (oldSlug === newSlug) return false;
  try {
    const seen = await db
      .prepare('SELECT 1 AS seen FROM site_pages WHERE key = ? AND (published IS NOT NULL OR EXISTS (SELECT 1 FROM site_page_versions WHERE page_key = ?))')
      .bind(key, key)
      .first();
    const stmts = [db.prepare('DELETE FROM page_redirects WHERE from_path = ?').bind(`/${newSlug}`)];
    if (seen) stmts.push(upsert(db, `/${oldSlug}`, { key }, 'move'));
    await db.batch(stmts);
    return !!seen;
  } catch (err) {
    if (!missingTable(err)) console.error('[redirects] move not recorded', (err as Error)?.name ?? 'error');
    return false;
  }
}

/**
 * A page is being deleted or unpublished. With a place chosen for its visitors, its address sends them
 * there; on delete, the old addresses that pointed at the page go there too (on unpublish they keep pointing
 * at the page, so publishing it again brings them back). With "nowhere" chosen (`to` null, `chosen` true),
 * a row left at its address by an earlier page is dropped too, so the address really shows "Page not found".
 * A delete without any choice (an older client) only drops the page's own old addresses. Runs before the
 * page itself changes; fails loudly when the owner chose a place (missingTable() tells a site not updated yet).
 */
export async function pageGone(db: D1Database, key: string, slug: string, kind: 'delete' | 'unpublish', to: RedirectTarget | null, chosen = true): Promise<void> {
  if (to && 'key' in to && to.key === key) throw new Error('A page cannot send its visitors to itself');
  if (!to) {
    const stmts = [
      ...(kind === 'delete' ? [db.prepare('DELETE FROM page_redirects WHERE to_key = ?').bind(key)] : []),
      ...(chosen ? [db.prepare('DELETE FROM page_redirects WHERE from_path = ?').bind(`/${slug}`)] : []),
    ];
    if (!stmts.length) return;
    try {
      await db.batch(stmts);
    } catch (err) {
      if (!missingTable(err)) throw err;
    }
    return;
  }
  const stmts = [upsert(db, `/${slug}`, to, 'gone')];
  if (kind === 'delete') {
    stmts.push(
      db
        .prepare("UPDATE page_redirects SET to_key = ?, to_path = ? WHERE to_key = ? AND from_path != ?")
        .bind('key' in to ? to.key : null, 'path' in to ? to.path : null, key, `/${slug}`)
    );
  }
  await db.batch(stmts);
}

/** The owner adds an old address by hand (Admin → Pages → Moved addresses). An existing row is replaced. */
export async function addRedirect(db: D1Database, fromInput: string, to: RedirectTarget, drop = false): Promise<{ ok: true; from: string } | { ok: false; error: string }> {
  const problem = fromProblem(fromInput, drop);
  if (problem) return { ok: false, error: problem };
  const from = normalizePath(fromInput) as string;
  const page = await db
    .prepare('SELECT key, title FROM site_pages WHERE slug IS NOT NULL AND ? = \'/\' || slug')
    .bind(from)
    .first<{ key: string; title: string | null }>();
  if (page) return { ok: false, error: `${from} is the address of your page “${page.title ?? ''}”. Move that page first, or pick another address.` };
  if ('key' in to) {
    const target = await db.prepare('SELECT slug FROM site_pages WHERE key = ? AND slug IS NOT NULL').bind(to.key).first<{ slug: string }>();
    if (!target) return { ok: false, error: 'That page is not there any more.' };
  }
  const count = await db.prepare("SELECT COUNT(*) AS n FROM page_redirects WHERE source = 'owner' AND from_path != ?").bind(from).first<{ n: number }>();
  if ((count?.n ?? 0) >= MAX_OWNER_REDIRECTS) return { ok: false, error: `You can add up to ${MAX_OWNER_REDIRECTS} addresses. Remove some you no longer need first.` };
  await upsert(db, from, to, 'owner').run();
  return { ok: true, from };
}

export async function removeRedirect(db: D1Database, fromInput: string): Promise<void> {
  const from = normalizePath(fromInput);
  if (from) await db.prepare('DELETE FROM page_redirects WHERE from_path = ?').bind(from).run();
}

export interface RedirectRow {
  from: string;
  source: 'move' | 'gone' | 'owner';
  createdAt: string;
  /** One of the owner's pages, or null for a built-in page (then `toPath`). */
  toKey: string | null;
  toPath: string | null;
  /** The owner's page it goes to: its name and address, and whether it is on the site now. */
  toTitle: string | null;
  toSlug: string | null;
  toLive: boolean;
  /** A page lives at this address now, so the row does nothing (the page wins). */
  shadowedBy: string | null;
}

/** Every moved address, newest first. `ready` is false while the site's database lacks the table. */
export async function listRedirects(db: D1Database, now = Date.now()): Promise<{ ready: boolean; rows: RedirectRow[] }> {
  try {
    const { results } = await db
      .prepare(
        `SELECT r.from_path, r.source, r.created_at, r.to_key, r.to_path, t.title AS to_title, t.slug AS to_slug, t.published AS to_published,
           t.scheduled_at AS to_scheduled_at,
           (SELECT p.title FROM site_pages p WHERE p.slug IS NOT NULL AND '/' || p.slug = r.from_path AND p.published IS NOT NULL) AS shadow
         FROM page_redirects r LEFT JOIN site_pages t ON t.key = r.to_key AND t.slug IS NOT NULL
         ORDER BY r.created_at DESC, r.from_path`
      )
      .all<{
        from_path: string;
        source: RedirectRow['source'];
        created_at: string;
        to_key: string | null;
        to_path: string | null;
        to_title: string | null;
        to_slug: string | null;
        to_published: string | null;
        to_scheduled_at: string | null;
        shadow: string | null;
      }>();
    return {
      ready: true,
      rows: (results ?? []).map((r) => ({
        from: r.from_path,
        source: r.source,
        createdAt: r.created_at,
        toKey: r.to_key,
        toPath: r.to_path,
        toTitle: r.to_title,
        toSlug: r.to_slug,
        toLive: isLive({ slug: r.to_slug, published: r.to_published, scheduled_at: r.to_scheduled_at }, now),
        shadowedBy: r.shadow,
      })),
    };
  } catch (err) {
    if (missingTable(err)) return { ready: false, rows: [] };
    // The list is shown beside the editor and Admin → Pages: a failed read leaves it empty, not the page broken.
    console.error('[redirects] list failed', (err as Error)?.name ?? 'error');
    return { ready: true, rows: [] };
  }
}

/**
 * Old addresses that send visitors to a live page now, as { from, to } paths: for the editor's Checks,
 * which offers to point links in a page straight at the new address.
 */
export function movedLinks(rows: RedirectRow[]): { from: string; to: string }[] {
  return rows.flatMap((r) => {
    if (r.shadowedBy) return [];
    const to = r.toPath ?? (r.toLive && r.toSlug ? `/${r.toSlug}` : null);
    return to && to !== r.from ? [{ from: r.from, to }] : [];
  });
}
