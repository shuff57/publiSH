import { siteStatement } from './site-key-db';
// Google Search Console's numbers for the monthly report (SEO gaps item 4, part 3b; owner 2026-12-13): every site in
// Search Console (lib/search-console.ts, a row with added_at for its current property), not only SEO tracking's.
// publiSH's daily job (custom-worker.js, before the monthly email) reads last month from searchAnalytics.query and
// keeps it in site_search_month: the totals (clicks, times shown, average place), the top 5 searches and the top 5
// pages. Then Admin → Report (over lib/signed-search-report.ts) and the email show it.
//
// - Only the site's own host: a Domain property covers every subdomain (candles.example has www.candles.example and
//   shop.candles.example), so each request has a page filter for the host the site serves. With a page filter Google
//   counts by page (aggregationType auto: byProperty isn't allowed with one), which is what "this site" means.
// - Early, then final (owner): on the 1st to the 4th, the month is read with Google's fresh data (dataState "all"), so
//   the email on the 1st covers the whole month; from the 5th it is read again with dataState "final" and replaces
//   the early row, only if that read worked. The month before is read once, final, for the change.
// - Google is asked only here, at most PULL_LIMIT months a run (sites whose email goes out first, then other trials and
//   live sites; never a preview); nothing already kept is asked again. A row whose
//   property or host isn't the site's current one is never shown (a moved or released domain shows nothing old).
// Relative imports only: run from the cron.
import { searchAccount, GoogleError, type ServiceAccount } from './google-auth';
import { google, propertyFor, readSearch, scSite, WEBMASTERS, type SiteSearch } from './search-console';
import { readDomains, type SiteDomain } from './custom-domains';
import { localDay, monthSpan } from './monthly-report';
import { marketingSites } from './marketing';
import { site, siteTimeZone } from './site';
import { cleanPage, cleanQuery, SEARCH_TOP, type SearchMonth, type SearchTop, type SearchTotals } from './search-view';

/** From this day of the month, last month is read (again) as final. */
export const FINAL_FROM_DAY = 5;
/**
 * The most months read from Google in one run (3 requests each): at most 76 subrequests with the token, on the days it
 * reads at all (a month is read once early and once final, so most days ask nothing). The daily cron's other jobs stay
 * well under Cloudflare's per-run limit with it; the monthly email after it needs 1 request and 1 send per site, and one
 * that fails is tried again on the 2nd and 3rd (lib/monthly-report-send.ts).
 */
export const PULL_LIMIT = 25;
/** Months kept, the month just read included: Search Console itself keeps 16. */
export const KEEP_MONTHS = 18;

export const shiftMonth = (month: string, by: number) => {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};

export interface SearchTarget {
  /** The Search Console property (site_search.property). */
  property: string;
  /** The host the site serves, whose pages are counted: its own domain as it uses it (www. kept), else its lefthanddev.com address. */
  host: string;
}

/** Which property and host a site's numbers are for now; null for a site Google can't have (lib/search-console.ts propertyFor). */
export function searchTarget(siteUrl: string, own: { hostname: string; inUseAt: string | null } | null | undefined): SearchTarget | null {
  const at = propertyFor(siteUrl, own);
  return at ? { property: at.property, host: new URL(at.sitemap).hostname.toLowerCase() } : null;
}

/** RE2: the host's dots taken as dots, and nothing after it but a path. */
export const hostFilter = (host: string) => `^https?://${host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(/|$)`;

type GRow = { keys?: unknown; clicks?: unknown; impressions?: unknown; position?: unknown };
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);

async function ask(a: ServiceAccount, t: SearchTarget, month: string, dataState: 'all' | 'final', dimension: 'query' | 'page' | null, fetchImpl: typeof fetch): Promise<GRow[]> {
  const { from, to } = monthSpan(month);
  const body = {
    startDate: from,
    endDate: to,
    type: 'web',
    dataState,
    aggregationType: 'auto',
    ...(dimension ? { dimensions: [dimension] } : {}),
    dimensionFilterGroups: [{ groupType: 'and', filters: [{ dimension: 'page', operator: 'includingRegex', expression: hostFilter(t.host) }] }],
    // Pages twice over: http and https, or an address with a query, come back as two rows of one path, merged below.
    rowLimit: dimension === 'page' ? SEARCH_TOP * 2 : dimension ? SEARCH_TOP : 1,
  };
  const got = (await google(a, 'POST', `${WEBMASTERS}/${encodeURIComponent(scSite(t.property))}/searchAnalytics/query`, 'numbers', body, fetchImpl)) as { rows?: unknown } | null;
  return Array.isArray(got?.rows) ? (got.rows as GRow[]) : [];
}

type Read = SearchTotals & { queries: SearchTop[]; pages: SearchTop[] };

/** One month from Google: the totals, the top searches and the top pages, for the host only. Throws on a refusal. */
export async function readMonthFromGoogle(a: ServiceAccount, t: SearchTarget, month: string, dataState: 'all' | 'final', fetchImpl: typeof fetch = fetch): Promise<Read> {
  const [totals, queries, pages] = await Promise.all([ask(a, t, month, dataState, null, fetchImpl), ask(a, t, month, dataState, 'query', fetchImpl), ask(a, t, month, dataState, 'page', fetchImpl)]);
  const top = totals[0];
  const impressions = Math.round(num(top?.impressions));
  const position = num(top?.position);
  const key = (r: GRow) => (Array.isArray(r.keys) && typeof r.keys[0] === 'string' ? r.keys[0] : '');
  // One line per name (a path from http and https, or with a query string, is one page): summed, then the top 5 by clicks.
  const tops = (rows: GRow[], name: (k: string) => string | null): SearchTop[] => {
    const by = new Map<string, SearchTop>();
    for (const r of rows) {
      const n = name(key(r));
      if (!n) continue;
      const was = by.get(n) ?? { name: n, clicks: 0, impressions: 0 };
      by.set(n, { name: n, clicks: was.clicks + Math.round(num(r.clicks)), impressions: was.impressions + Math.round(num(r.impressions)) });
    }
    return [...by.values()].sort((x, y) => y.clicks - x.clicks || y.impressions - x.impressions).slice(0, SEARCH_TOP);
  };
  return {
    clicks: Math.round(num(top?.clicks)),
    impressions,
    position: impressions > 0 && position >= 1 ? Math.round(position * 10) / 10 : null,
    queries: tops(queries, (k) => cleanQuery(k) || null),
    pages: tops(pages, (k) => cleanPage(k, t.host)),
  };
}

type Row = { site: string; month: string; property: string; host: string; clicks: number; impressions: number; position: number | null; queries_json: string; pages_json: string; final: number; fetched_at: string };

async function keptRow(db: D1Database, key: string, month: string): Promise<Row | null> {
  return siteStatement(db, 'SELECT * FROM site_search_month WHERE site = ?site AND month = ?', key, month).first<Row>();
}

async function keep(db: D1Database, key: string, month: string, t: SearchTarget, r: Read, final: boolean, now: Date): Promise<void> {
  await siteStatement(
    db,
    `INSERT INTO site_search_month (site, month, property, host, clicks, impressions, position, queries_json, pages_json, final, fetched_at)
       VALUES (?site, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(site, month) DO UPDATE SET property = excluded.property, host = excluded.host, clicks = excluded.clicks,
         impressions = excluded.impressions, position = excluded.position, queries_json = excluded.queries_json,
         pages_json = excluded.pages_json, final = excluded.final, fetched_at = excluded.fetched_at`,
    key, month, t.property, t.host, r.clicks, r.impressions, r.position, JSON.stringify(r.queries), JSON.stringify(r.pages), final ? 1 : 0, now.toISOString(),
  )
    .run();
}

/** Whether a site is in Search Console for this property now (the steps went as far as sites.add). */
const listed = (row: SiteSearch | undefined, t: SearchTarget | null): t is SearchTarget => !!row?.addedAt && !!t && row.property === t.property;

export interface PullEnv {
  GOOGLE_SEARCH_KEY?: string;
}

/**
 * The daily read (publiSH's Worker only): last month for each site in Search Console, early on the 1st to the 4th and
 * final from the 5th, and the month before it once (final). Quiet without GOOGLE_SEARCH_KEY. A refusal is counted and
 * tried again the next day; it never changes what is kept.
 */
export async function pullSearchMonths(db: D1Database, env: PullEnv, now: Date = new Date(), fetchImpl: typeof fetch = fetch, limit = PULL_LIMIT): Promise<{ read: number; failed: number; reason?: string }> {
  if (!site().showcase) return { read: 0, failed: 0, reason: 'not publiSH' };
  const account = searchAccount(env as Record<string, unknown>);
  if (!account) return { read: 0, failed: 0, reason: 'GOOGLE_SEARCH_KEY not set' };
  const today = localDay(now, siteTimeZone());
  const month = today.previous;
  await db.prepare('DELETE FROM site_search_month WHERE month < ?').bind(shiftMonth(month, -(KEEP_MONTHS - 1))).run();
  const [search, domains, sites] = await Promise.all([readSearch(db), readDomains(db), marketingSites(db, now)]);
  let read = 0;
  let failed = 0;
  // Only sites open to search (a trial or live); the ones whose monthly email goes out first, so the limit never
  // leaves a live client's one email of the month without its numbers.
  const emailed = (x: (typeof sites)[number]) => (x.live && x.client.enabled ? 0 : 1);
  const order = sites.filter((x) => x.stage === 'trial' || x.stage === 'live').sort((x, y) => emailed(x) - emailed(y));
  for (const s of order) {
    const d = domains.get(s.key);
    const t = searchTarget(s.url, d ? { hostname: d.hostname, inUseAt: d.inUseAt } : null);
    if (!listed(search.get(s.key), t)) continue;
    const wants: [string, 'all' | 'final'][] = [
      [month, today.day < FINAL_FROM_DAY ? 'all' : 'final'],
      [shiftMonth(month, -1), 'final'],
    ];
    for (const [m, state] of wants) {
      if (endedBefore(m, d)) continue;
      const have = await keptRow(db, s.key, m);
      if (have && have.property === t.property && have.host === t.host && (have.final === 1 || state === 'all')) continue;
      if (read + failed >= limit) return { read, failed, reason: 'limit' };
      try {
        await keep(db, s.key, m, t, await readMonthFromGoogle(account, t, m, state, fetchImpl), state === 'final', now);
        read++;
      } catch (e) {
        failed++;
        console.error('[search] numbers failed', e instanceof GoogleError ? e.status : 'error');
      }
    }
  }
  return { read, failed };
}

/**
 * A month that ended before the site's own domain came into use: the domain's numbers then were someone else's (its
 * owner before, or another site), so they are never read or shown. A lefthanddev.com address is the site's own throughout.
 */
const endedBefore = (month: string, own: { inUseAt: string | null } | undefined) => !!own?.inUseAt && monthSpan(month).to < own.inUseAt.slice(0, 10);

const totalsOf = (r: Row): SearchTotals => ({ clicks: r.clicks, impressions: r.impressions, position: r.impressions > 0 ? r.position : null });
const tops = (json: string): SearchTop[] => {
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v) ? (v as SearchTop[]).slice(0, SEARCH_TOP) : [];
  } catch {
    return [];
  }
};

/**
 * A site's Search Console month, as the report shows it: `listed` when the site is in Search Console for its current
 * property; `month` only from a row kept for that same property and host (else null: not in yet). The maps can be
 * read once for many sites.
 */
export async function searchMonthFor(
  db: D1Database,
  s: { key: string; url: string },
  month: string,
  read?: { search: Map<string, SiteSearch>; domains: Map<string, SiteDomain> }
): Promise<{ listed: boolean; search: SearchMonth | null }> {
  const { search, domains } = read ?? { search: await readSearch(db), domains: await readDomains(db) };
  const d = domains.get(s.key);
  const t = searchTarget(s.url, d ? { hostname: d.hostname, inUseAt: d.inUseAt } : null);
  if (!listed(search.get(s.key), t)) return { listed: false, search: null };
  const same = (r: Row | null) => (r && r.property === t.property && r.host === t.host ? r : null);
  try {
    const own = t.property.endsWith('.lefthanddev.com') ? undefined : d;
    const r = endedBefore(month, own) ? null : same(await keptRow(db, s.key, month));
    if (!r) return { listed: true, search: null };
    const b = endedBefore(shiftMonth(month, -1), own) ? null : same(await keptRow(db, s.key, shiftMonth(month, -1)));
    return { listed: true, search: { month, ...totalsOf(r), queries: tops(r.queries_json), pages: tops(r.pages_json), final: r.final === 1, before: b ? totalsOf(b) : null } };
  } catch (err) {
    console.error('[search] month read failed', err instanceof Error ? err.name : 'error');
    return { listed: true, search: null };
  }
}
