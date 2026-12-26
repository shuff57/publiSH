// Visit counts (migrations 0064 and 0074), on every site but publiSH's own: how many times each public page
// was loaded a day, and where visits came from: the other website's name (its host only, e.g.
// "instagram.com", never the page or its query) and the campaign words in the link (utm_source, utm_medium,
// utm_campaign). Nothing about who: no cookie is set or read, and no address, browser string or device is
// kept, so there is no one to ask for consent or to delete. Counted by the Worker (custom-worker.js) after
// the page is sent, never blocking it. Kept 90 days. The privacy page says so (app/privacy/page.tsx).
//
// Anyone can make up a link or a Referer header, so what is stored is cleaned and capped: host names and
// campaign words only from a small set of characters, and at most MAX_SOURCES_PER_DAY different sources a
// day; the rest are counted together as "other".

/** How long a day's counts are kept. */
export const VIEWS_KEEP_DAYS = 90;

export const BOT = /bot|crawl|spider|slurp|preview|monitor|uptime|curl|wget|headless|lighthouse|facebookexternalhit/i;
/**
 * Never counted: the editor, the API and the files a page loads; and the private links whose path carries a token (a
 * cart reminder's link back and stop link, review and stop links, the contact form's stop link), so no token ever lands
 * in the owner's page stats.
 */
const SKIP = /^\/(admin|api|_next|builder|login|signup|forgot-password|reset-password|offline|favicon\.ico|icon\.svg|robots\.txt|sitemap\.xml|cart\/(?:resume|stop)|review|contact\/stop|gift-cards\/(?:thanks|manage))(\/|$)/;

/**
 * The page address a browser is opening with this request, or null: GET, a page address (not the editor or a file),
 * not a crawler or a link checker, not a prefetch. The request half of viewPath; try-it tests (lib/try-tests.ts) pick
 * a version only for these.
 */
export function countableRequest(request: Request): string | null {
  if (request.method !== 'GET') return null;
  if (BOT.test(request.headers.get('user-agent') ?? '')) return null;
  // Prefetches and range requests are not a visit.
  if (request.headers.get('purpose') === 'prefetch' || request.headers.get('sec-purpose')?.includes('prefetch') || request.headers.has('range')) return null;
  // Only a page opened as a page: a browser says so (sec-fetch-dest: document). A picture, font or script that
  // asks for a page address (an <img src>, a CSS url()) is not a visit, and can't write its own numbers in. A
  // client that sends no such header (an older browser) counts only when it asks for a page (Accept: text/html);
  // an older browser fetching a picture asks for images.
  const dest = request.headers.get('sec-fetch-dest');
  if (dest !== null && dest !== 'document') return null;
  if (dest === null && !/text\/html/i.test(request.headers.get('accept') ?? '')) return null;
  const path = new URL(request.url).pathname.replace(/\/+$/, '') || '/';
  if (SKIP.test(path) || path.length > 120) return null;
  return path;
}

/**
 * The path to count for this request and response, or null. Only a successful page load by a browser:
 * countableRequest, answered with 200 and HTML.
 */
export function viewPath(request: Request, response: Response): string | null {
  if (response.status !== 200) return null;
  if (!(response.headers.get('content-type') ?? '').toLowerCase().startsWith('text/html')) return null;
  return countableRequest(request);
}

type Db = { prepare: (sql: string) => { bind: (...v: unknown[]) => { run: () => Promise<unknown>; all: <T>() => Promise<{ results: T[] }> } } };

export const dayOf = (d: Date) => d.toISOString().slice(0, 10);

export async function recordView(db: Db, path: string, now: Date = new Date()): Promise<void> {
  await db
    .prepare('INSERT INTO page_views (day, path, views) VALUES (?, ?, 1) ON CONFLICT(day, path) DO UPDATE SET views = views + 1')
    .bind(dayOf(now), path)
    .run();
}

export interface ViewSummary {
  days: number;
  total: number;
  /** Most visited first. */
  pages: { path: string; views: number }[];
  /** Oldest day first, one entry per day in the window (zero filled). */
  perDay: { day: string; views: number }[];
}

/** The last `days` days (today included). A table that is not there yet reads as no visits. */
export async function readViews(db: Db, days = 30, now: Date = new Date()): Promise<ViewSummary> {
  const since = dayOf(new Date(now.getTime() - (days - 1) * 86_400_000));
  let rows: { day: string; path: string; views: number }[] = [];
  try {
    rows = (await db.prepare('SELECT day, path, views FROM page_views WHERE day >= ?').bind(since).all<{ day: string; path: string; views: number }>()).results ?? [];
  } catch {}
  const byDay = new Map<string, number>();
  const byPath = new Map<string, number>();
  for (const r of rows) {
    byDay.set(r.day, (byDay.get(r.day) ?? 0) + r.views);
    byPath.set(r.path, (byPath.get(r.path) ?? 0) + r.views);
  }
  const perDay = Array.from({ length: days }, (_, i) => {
    const day = dayOf(new Date(now.getTime() - (days - 1 - i) * 86_400_000));
    return { day, views: byDay.get(day) ?? 0 };
  });
  return {
    days,
    total: rows.reduce((n, r) => n + r.views, 0),
    pages: [...byPath].map(([path, views]) => ({ path, views })).sort((a, b) => b.views - a.views || a.path.localeCompare(b.path)).slice(0, 8),
    perDay,
  };
}

/** Page loads from `from` to `to` (days, both included): the total and the top `limit` pages. */
export async function readViewsBetween(db: Db, from: string, to: string, limit = 8): Promise<{ total: number; pages: { path: string; views: number }[] }> {
  let rows: { path: string; views: number }[] = [];
  try {
    rows = (await db.prepare('SELECT path, SUM(views) AS views FROM page_views WHERE day >= ? AND day <= ? GROUP BY path').bind(from, to).all<{ path: string; views: number }>()).results ?? [];
  } catch {}
  return {
    total: rows.reduce((n, r) => n + Number(r.views), 0),
    pages: rows.map((r) => ({ path: r.path, views: Number(r.views) })).sort((a, b) => b.views - a.views || a.path.localeCompare(b.path)).slice(0, limit),
  };
}

export async function purgeViews(db: Db, now: Date = new Date()): Promise<void> {
  const before = dayOf(new Date(now.getTime() - VIEWS_KEEP_DAYS * 86_400_000));
  await db.prepare('DELETE FROM page_views WHERE day < ?').bind(before).run();
  // Before migration 0074 the sources table is not there yet: the page counts are still purged.
  await db.prepare('DELETE FROM visit_sources WHERE day < ?').bind(before).run().catch(() => {});
}

// ── Where visits came from ───────────────────────────────────────────────────────────────────

/** Different sources kept a day; any more are counted as OTHER. */
export const MAX_SOURCES_PER_DAY = 200;
/** The row that holds a day's sources past the cap. */
export const OTHER = 'other';
const HOSTNAME = /^(?=.{1,100}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export interface VisitSource {
  /** The other website's host name without "www.", or ''. */
  referrer: string;
  source: string;
  medium: string;
  campaign: string;
}

/** A campaign word as stored: lower case, letters, digits, dot, dash and underscore only, at most 60. */
export function cleanTag(v: string | null): string {
  return (v ?? '')
    .toLowerCase()
    .trim()
    .replace(/[\s+]+/g, '-')
    .replace(/[^a-z0-9._-]/g, '')
    .slice(0, 60);
}

/** The host name of the page a visit came from, or '' (none, this site itself, an app, or not a web address). */
export function referrerHost(referer: string | null, ownHost: string): string {
  if (!referer) return '';
  let u: URL;
  try {
    u = new URL(referer);
  } catch {
    return '';
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  if (!HOSTNAME.test(host) || host === ownHost.toLowerCase().replace(/^www\./, '')) return '';
  return host;
}

/** Where this page load came from, or null when it came from nowhere in particular (typed, a bookmark, this site). */
export function visitSource(request: Request): VisitSource | null {
  const url = new URL(request.url);
  const src: VisitSource = {
    referrer: referrerHost(request.headers.get('referer'), url.hostname),
    source: cleanTag(url.searchParams.get('utm_source')),
    medium: cleanTag(url.searchParams.get('utm_medium')),
    campaign: cleanTag(url.searchParams.get('utm_campaign')),
  };
  return src.referrer || src.source || src.medium || src.campaign ? src : null;
}

type RunDb = { prepare: (sql: string) => { bind: (...v: unknown[]) => { run: () => Promise<unknown> } } };
const changed = (r: unknown) => Number((r as { meta?: { changes?: number } })?.meta?.changes ?? 0) > 0;

/** Counts one visit from `src`: its own row while the day has room, else the day's "other" row. */
export async function recordSource(db: RunDb, src: VisitSource, now: Date = new Date()): Promise<void> {
  const day = dayOf(now);
  const key = [src.referrer, src.source, src.medium, src.campaign];
  const match = 'day = ? AND referrer = ? AND utm_source = ? AND utm_medium = ? AND utm_campaign = ?';
  if (changed(await db.prepare(`UPDATE visit_sources SET visits = visits + 1 WHERE ${match}`).bind(day, ...key).run())) return;
  const added = await db
    .prepare(
      `INSERT INTO visit_sources (day, referrer, utm_source, utm_medium, utm_campaign, visits)
       SELECT ?, ?, ?, ?, ?, 1 WHERE (SELECT COUNT(*) FROM visit_sources WHERE day = ?) < ?
       ON CONFLICT(day, referrer, utm_source, utm_medium, utm_campaign) DO UPDATE SET visits = visits + 1`
    )
    .bind(day, ...key, day, MAX_SOURCES_PER_DAY)
    .run();
  if (changed(added)) return;
  await db
    .prepare(
      `INSERT INTO visit_sources (day, referrer, utm_source, utm_medium, utm_campaign, visits) VALUES (?, ?, '', '', '', 1)
       ON CONFLICT(day, referrer, utm_source, utm_medium, utm_campaign) DO UPDATE SET visits = visits + 1`
    )
    .bind(day, OTHER)
    .run();
}

export interface SourceSummary {
  /** Visits that came from another website, by its name, most first. */
  sites: { name: string; visits: number }[];
  /** Visits from campaign links, by source / medium / campaign, most first. */
  campaigns: { source: string; medium: string; campaign: string; visits: number }[];
}

/** Sources from `from` to `to` (days, both included), the top `limit` of each. A missing table reads as none. */
export async function readSources(db: Db, from: string, to: string, limit = 8): Promise<SourceSummary> {
  let rows: { referrer: string; utm_source: string; utm_medium: string; utm_campaign: string; visits: number }[] = [];
  try {
    rows =
      (
        await db
          .prepare('SELECT referrer, utm_source, utm_medium, utm_campaign, visits FROM visit_sources WHERE day >= ? AND day <= ?')
          .bind(from, to)
          .all<{ referrer: string; utm_source: string; utm_medium: string; utm_campaign: string; visits: number }>()
      ).results ?? [];
  } catch {}
  const sites = new Map<string, number>();
  const campaigns = new Map<string, { source: string; medium: string; campaign: string; visits: number }>();
  for (const r of rows) {
    if (r.referrer) sites.set(r.referrer, (sites.get(r.referrer) ?? 0) + r.visits);
    if (r.utm_source || r.utm_medium || r.utm_campaign) {
      const k = `${r.utm_source}\n${r.utm_medium}\n${r.utm_campaign}`;
      const c = campaigns.get(k) ?? { source: r.utm_source, medium: r.utm_medium, campaign: r.utm_campaign, visits: 0 };
      c.visits += r.visits;
      campaigns.set(k, c);
    }
  }
  const byCount = <T extends { visits: number }>(a: T, b: T) => b.visits - a.visits;
  return {
    sites: [...sites].map(([name, visits]) => ({ name, visits })).sort((a, b) => byCount(a, b) || a.name.localeCompare(b.name)).slice(0, limit),
    campaigns: [...campaigns.values()].sort(byCount).slice(0, limit),
  };
}
