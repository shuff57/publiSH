import { resolveSiteKey } from './sites';
import { siteStatement } from './site-key-db';
// The SEO tracking add-on on publiSH's board (owner, 2026-12-12; docs/research/seo-gaps-spec.md section 5):
// - the one competitor watched, as the owner types it on the board (cleanCompetitor);
// - a month's results as the job on our own server sends them (app/api/publish/seo-results, signed:
//   lib/signed-seo-results.ts; scripts/send-seo-results.ts), checked here (readSeoPush) and stored cleaned
//   (storeSeoResults; migration 0101).
// Payload v1 (agreed 2026-12-12 with the marketing thread and 0667b160; owner: phone searches only, depth 40, no
// Lighthouse). Aggregates only: phrases with positions, the audit's counts on the site's own pages, and totals. No
// visitor data exists in any of it, and nothing free-form is kept beyond the phrases themselves.
import { readHostname } from './custom-domains';
import { MONTH } from './signed-report';
import { typedLine } from './text-chars';

export const SEO_PAYLOAD_VERSION = 1;
/** The most phrases checked a month (the add-on's 10; lib/site-profile.ts PHRASES_MAX_SEO) and audit findings kept. */
export const RESULT_PHRASES_MAX = 10;
/** Finding entries read (one per page and type, so a real site has many); the 16 KB body cap bounds them too. */
export const FINDINGS_MAX = 200;
/** How deep Google's results are read (owner: 40); beyond that a phrase counts as not found (null). */
export const DEPTH_MAX = 100;
const PHRASE_MAX = 80;
const PATH_MAX = 200;
const COUNT_MAX = 1_000_000;

export type Severity = 'critical' | 'warning' | 'info';

/**
 * openSEO's audit issue types and how serious each is: its src/shared/audit-issues.ts, AUDIT_ISSUE_TYPES (on our own
 * server, ~/apps/open-seo at 4fa42c8, read 2026-12-12). Kebab-case, as the job sends them. A type not listed here is
 * kept as "other" (never a reason to refuse a month), so a newer openSEO doesn't stop the report.
 */
export const AUDIT_ISSUE_TYPES: Readonly<Record<string, Severity>> = {
  'server-error': 'critical',
  'broken-internal-link': 'critical',
  'missing-title': 'critical',
  'broken-page': 'warning',
  'duplicate-title': 'warning',
  'duplicate-meta-description': 'warning',
  'duplicate-content': 'warning',
  'missing-meta-description': 'warning',
  'missing-h1': 'warning',
  'multiple-h1': 'warning',
  'redirect-chain': 'warning',
  'redirect-loop': 'warning',
  'canonical-conflict': 'warning',
  'thin-content': 'warning',
  'images-missing-alt': 'warning',
  'orphan-page': 'warning',
  'no-outgoing-links': 'warning',
  'title-too-long': 'info',
  'title-too-short': 'info',
  'meta-description-too-long': 'info',
  'meta-description-too-short': 'info',
  'heading-order-skip': 'info',
  'slow-response': 'info',
  'noindex-page': 'info',
  'canonicalized-page': 'info',
  'deep-page': 'info',
};

/**
 * Not findings: the month's check stopped early or couldn't read some pages (openSEO's CRAWL_STOP_ISSUE_TYPES, plus
 * rate-limited and blocked pages and a site that seems to need JavaScript to show its words). Kept apart as
 * `audit.incomplete`, so the report can say the check was incomplete rather than list them as problems.
 */
export const AUDIT_INCOMPLETE: ReadonlySet<string> = new Set([
  'crawl-rate-limited',
  'crawl-time-limit',
  'crawl-credits-exhausted',
  'crawl-page-limit',
  'rate-limited-page',
  'blocked-page',
  'javascript-rendering-suspected',
]);

/**
 * Dropped from a month, so the report never says what the client already sees in publiSH
 * (components/site-sections/checks.ts and Page settings):
 * - missing-meta-description: Checks' "Add a search description";
 * - meta-description-too-long: Checks' description over DESCRIPTION_MAX (160);
 * - images-missing-alt: Checks' photo descriptions (and gallery photos);
 * - missing-h1: Checks' "Nothing on the page has a heading" (a page with one always gets its H1: render.tsx);
 * - noindex-page: the client's own "Hide this page from search" (Page settings; Checks' tip on Home).
 * Kept although listed as candidates: multiple-h1 (Checks doesn't flag it, and publiSH draws one H1, so it would be a
 * real fault) and canonicalized-page (not a Checks item; it is info, which the report only counts).
 */
export const CHECKS_ALREADY_SHOW: ReadonlySet<string> = new Set(['missing-meta-description', 'meta-description-too-long', 'images-missing-alt', 'missing-h1', 'noindex-page']);

export interface PhraseResult {
  /** The phrase as searched. */
  q: string;
  /** Where the client's site ranks, 1 to `depth`; null: not in the first `depth`. */
  pos: number | null;
  /** Places moved since last month (up is positive); null: no earlier month to compare, or not found either month. */
  chg: number | null;
  /** Where the competitor ranks for the same phrase; null: not found, or no competitor watched. */
  comp: number | null;
}

export interface AuditFinding {
  /** openSEO's issue type (AUDIT_ISSUE_TYPES), or "other" for one this list doesn't know. */
  type: string;
  severity: Severity | 'other';
  /** The site's own page path where it was found ("/menu"), with no query. */
  page: string;
  count: number;
}

export interface SeoTotals {
  phrases: number;
  top3: number;
  top10: number;
  notFound: number;
  improved: number;
  declined: number;
  competitorAhead: number;
  auditFindings: number;
}

export interface SeoMonth {
  v: 1;
  month: string;
  /** When the job checked ("2026-12-01T04:00:00Z"). */
  checkedAt: string;
  /** The domain checked: the site's own, or the board's rankings domain if set (lib/seo-targets.ts seoDomain). */
  domain: string;
  /** The competitor checked, or null for none. */
  competitor: string | null;
  device: 'mobile';
  depth: number;
  phrases: PhraseResult[];
  /** `incomplete`: the reasons the check stopped early or skipped pages (AUDIT_INCOMPLETE), or none. */
  audit: { pages: number; findings: AuditFinding[]; incomplete: string[] } | null;
  totals: SeoTotals;
}

const int = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const nullOr = (v: unknown, min: number, max: number) => v === null || int(v, min, max);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const phraseText = (v: unknown): string | null => {
  if (typeof v !== 'string') return null;
  const t = typedLine(v);
  return t && t.length <= PHRASE_MAX ? t : null;
};
/**
 * A host name as the job writes it: lower case, two labels or more, no scheme, port or path, not an IP address. Its
 * shape only: whether it is THIS site's domain is the route's check (lib/seo-targets.ts seoDomain), and our own
 * lefthanddev.com addresses are real sites here.
 */
const HOST = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const host = (v: unknown): string | null => (typeof v === 'string' && HOST.test(v) ? v : null);
const TOTAL_KEYS = ['phrases', 'top3', 'top10', 'notFound', 'improved', 'declined', 'competitorAhead', 'auditFindings'] as const;

/**
 * A month as the job sent it (payload v1), checked: every part has the right shape and stays within its limits, or the
 * whole month is refused (null), so a half-read month never replaces a good one. `now`: a month after this one, or a
 * check time in the future, is refused. The route checks `site` and `domain` against the signed site. Audit findings:
 * types publiSH's Checks already show are dropped (CHECKS_ALREADY_SHOW), the check's own stops go to `incomplete`
 * (AUDIT_INCOMPLETE), and a type openSEO adds later is kept as "other", never refused.
 *
 *   { v: 1, site, month: "2026-12", checkedAt: "…Z", domain, competitor: "rival.example" | null, device: "mobile",
 *     depth: 40,
 *     phrases: [{ q, pos: 1..depth | null, chg: -(depth-1)..depth-1 | null, comp: 1..depth | null }],   up to 10
 *     audit?: { pages, findings: [{ type: "broken-internal-link", page: "/menu", count }] } | null,    up to 200
 *     totals: { phrases, top3, top10, notFound, improved, declined, competitorAhead, auditFindings } }
 */
export function readSeoPush(raw: unknown, now = new Date()): SeoMonth | null {
  const o = obj(raw);
  if (!o || o.v !== SEO_PAYLOAD_VERSION) return null;
  if (typeof o.month !== 'string' || !MONTH.test(o.month) || o.month > now.toISOString().slice(0, 7)) return null;
  if (typeof o.checkedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(o.checkedAt)) return null;
  const checked = Date.parse(o.checkedAt);
  if (!Number.isFinite(checked) || checked > now.getTime() + 5 * 60_000) return null;
  const domain = host(o.domain);
  if (!domain) return null;
  const competitor = o.competitor === null || o.competitor === undefined || o.competitor === '' ? null : host(o.competitor);
  if (competitor === null && o.competitor !== null && o.competitor !== undefined && o.competitor !== '') return null;
  if (o.device !== 'mobile' || !int(o.depth, 1, DEPTH_MAX)) return null;
  const depth = o.depth;

  if (!Array.isArray(o.phrases) || o.phrases.length > RESULT_PHRASES_MAX) return null;
  const phrases: PhraseResult[] = [];
  for (const x of o.phrases) {
    const p = obj(x);
    const q = phraseText(p?.q);
    if (!p || !q || !nullOr(p.pos, 1, depth) || !nullOr(p.chg, -(depth - 1), depth - 1) || !nullOr(p.comp, 1, depth)) return null;
    if (phrases.some((r) => r.q.toLowerCase() === q.toLowerCase())) return null;
    phrases.push({ q, pos: p.pos as number | null, chg: p.chg as number | null, comp: competitor ? (p.comp as number | null) : null });
  }

  let audit: SeoMonth['audit'] = null;
  if (o.audit !== undefined && o.audit !== null) {
    const a = obj(o.audit);
    if (!a || !int(a.pages, 0, COUNT_MAX) || !Array.isArray(a.findings) || a.findings.length > FINDINGS_MAX) return null;
    const findings: AuditFinding[] = [];
    // Stops the job listed as findings, or (as a stored month keeps them) in `incomplete`.
    const incomplete: string[] = Array.isArray(a.incomplete) ? [...new Set(a.incomplete.filter((t): t is string => typeof t === 'string' && AUDIT_INCOMPLETE.has(t)))] : [];
    for (const x of a.findings) {
      const f = obj(x);
      if (!f || !int(f.count, 0, COUNT_MAX)) return null;
      const type = typeof f.type === 'string' ? f.type : '';
      if (AUDIT_INCOMPLETE.has(type)) {
        if (!incomplete.includes(type)) incomplete.push(type);
        continue;
      }
      // The site's own page paths only: "/" then the path, no query or fragment (they could carry anything).
      if (typeof f.page !== 'string' || f.page.length > PATH_MAX || !/^\/(?!\/)[A-Za-z0-9\-._~/%]*$/.test(f.page)) return null;
      if (CHECKS_ALREADY_SHOW.has(type)) continue;
      const severity = Object.hasOwn(AUDIT_ISSUE_TYPES, type) ? AUDIT_ISSUE_TYPES[type] : null;
      findings.push({ type: severity ? type : 'other', severity: severity ?? 'other', page: f.page, count: f.count });
    }
    audit = { pages: a.pages, findings, incomplete };
  }

  // The job's totals must be well formed and count the phrases sent; what is kept is worked out here from the phrases
  // and the findings kept (after the drop), so a total can never say more than the month holds.
  const t = obj(o.totals);
  if (!t || !TOTAL_KEYS.every((k) => int(t[k], 0, COUNT_MAX)) || t.phrases !== phrases.length) return null;
  for (const k of ['top3', 'top10', 'notFound', 'improved', 'declined', 'competitorAhead'] as const) if ((t[k] as number) > phrases.length) return null;
  const totals: SeoTotals = {
    phrases: phrases.length,
    top3: phrases.filter((p) => p.pos !== null && p.pos <= 3).length,
    top10: phrases.filter((p) => p.pos !== null && p.pos <= 10).length,
    notFound: phrases.filter((p) => p.pos === null).length,
    improved: phrases.filter((p) => p.chg !== null && p.chg > 0).length,
    declined: phrases.filter((p) => p.chg !== null && p.chg < 0).length,
    competitorAhead: phrases.filter((p) => p.comp !== null && (p.pos === null || p.comp < p.pos)).length,
    auditFindings: (audit?.findings ?? []).reduce((n, f) => n + f.count, 0),
  };

  return { v: 1, month: o.month, checkedAt: o.checkedAt, domain, competitor, device: 'mobile', depth, phrases, audit, totals };
}

/** The competitor's address as typed on the board: a host name ("example.com"), or "" for none. Null: not one. */
export function cleanCompetitor(raw: unknown): string | null {
  const t = String(raw ?? '').trim();
  if (!t) return '';
  const r = readHostname(t);
  return 'host' in r ? r.host : null;
}

/** Keeps a client's month, replacing the same month sent before. */
export async function storeSeoResults(db: D1Database, key: string, m: SeoMonth): Promise<void> {
  await siteStatement(
    db,
    `INSERT INTO seo_results (site_key, month, results_json, received_at) VALUES (?site, ?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(site_key, month) DO UPDATE SET results_json = excluded.results_json, received_at = CURRENT_TIMESTAMP`,
    key, m.month, JSON.stringify(m),
  )
    .run();
}

/** Each client's latest month received, for the board's card: the month and how many phrases it checked. */
export async function latestSeoMonths(db: D1Database): Promise<Map<string, { month: string; phrases: number }>> {
  const out = new Map<string, { month: string; phrases: number }>();
  try {
    const { results } = await db
      .prepare('SELECT site_key, month, results_json FROM seo_results r WHERE month = (SELECT MAX(month) FROM seo_results WHERE site_key = r.site_key)')
      .all<{ site_key: string; month: string; results_json: string }>();
    for (const r of results ?? []) {
      const m = readSeoPush(JSON.parse(r.results_json), new Date('9999-12-31'));
      if (m) out.set(resolveSiteKey(r.site_key), { month: r.month, phrases: m.phrases.length });
    }
  } catch (err) {
    // Before migration 0101: nothing received yet.
    console.error('[seo] results read failed', err instanceof Error ? err.name : 'error');
  }
  return out;
}

/** A client's month as stored, read back (null: none received for it, or before migration 0101). */
export async function seoMonthOf(db: D1Database, key: string, month: string): Promise<SeoMonth | null> {
  try {
    const r = await siteStatement(db, 'SELECT results_json FROM seo_results WHERE site_key = ?site AND month = ?', key, month).first<{ results_json: string }>();
    return r ? readSeoPush(JSON.parse(r.results_json), new Date('9999-12-31')) : null;
  } catch (err) {
    console.error('[seo] month read failed', err instanceof Error ? err.name : 'error');
    return null;
  }
}
