import { resolveSiteKey } from './sites';
import { siteStatement } from './site-key-db';
// A client site's own domain (docs/custom-domains-design.md), on publiSH's owner board only (the showcase Worker).
// The client points their domain at us and nothing is deployed: Cloudflare for SaaS on the lefthanddev.com zone holds
// it as a "custom hostname", the zone's */* route sends its traffic to the publish-domains forwarder, and the forwarder
// hands it to the site's Worker. This file is the board's half: which domains it accepts, the three Cloudflare calls
// (add, check, remove) and the table that remembers them (migration 0080_site_domains).
//
// Cloudflare is asked with its own token, scoped to custom hostnames on that one zone (secret
// CF_CUSTOM_HOSTNAMES_TOKEN on publiSH's Worker) and the zone's id (var CF_ZONE_ID). Without both the board
// says it is not set up and nothing is sent. The token is never logged, stored or put in an address.
import type { Db } from './trials';

/** Where every client domain points: a proxied record on the lefthanddev.com zone (the zone's fallback origin). */
export const FALLBACK_ORIGIN = 'sites.lefthanddev.com';

/** Addresses that are ours or a platform's, never a client's own domain. */
const NOT_A_CLIENT_DOMAIN = ['lefthanddev.com', 'workers.dev', 'pages.dev', 'localhost'];

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export type HostnameRefusal = 'domain_bad' | 'domain_own';

/**
 * What the owner typed, read as a hostname: "https://WWW.Example.com/shop", "www.example.com." and
 * " www.example.com:443 " all read as www.example.com. A name in another script is turned into its xn-- form.
 * Refused: anything that isn't a plain hostname (a wildcard, an IP address, a single word, an email), and our own
 * and the platforms' addresses (`domain_own`).
 */
export function readHostname(raw: string): { host: string } | { refused: HostnameRefusal } {
  let s = String(raw ?? '').trim().toLowerCase();
  if (!s || s.length > 300 || /[\s@*\\]/.test(s)) return { refused: 'domain_bad' };
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').split(/[/?#]/)[0].replace(/:\d{1,5}$/, '').replace(/\.$/, '');
  let host: string;
  try {
    host = new URL(`https://${s}`).hostname;
  } catch {
    return { refused: 'domain_bad' };
  }
  const labels = host.split('.');
  if (host.length > 253 || labels.length < 2 || !labels.every((l) => LABEL.test(l)) || /^\d+$/.test(labels[labels.length - 1])) return { refused: 'domain_bad' };
  if (NOT_A_CLIENT_DOMAIN.some((d) => host === d || host.endsWith(`.${d}`))) return { refused: 'domain_own' };
  return { host };
}

/** The same check, yes or no: for anything that receives a hostname from elsewhere (the sites, the forwarder). */
export function isClientHostname(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const read = readHostname(raw);
  return 'host' in read && read.host === raw;
}

/** example.com rather than www.example.com: two labels. A guess (example.co.uk reads as not bare), only used for a hint. */
export const looksBare = (host: string) => host.split('.').length === 2;

export interface DnsRecord {
  type: 'CNAME' | 'TXT';
  name: string;
  value: string;
}

export type DomainStatus = 'pending' | 'verified';

export interface SiteDomain {
  site: string;
  hostname: string;
  cfId: string;
  shopRouteReady?: boolean;
  status: DomainStatus;
  records: DnsRecord[];
  /** What Cloudflare said is wrong, in its words, or ''. */
  problem: string;
  verifiedAt: string | null;
  inUseAt: string | null;
  checkedAt: string | null;
  withdrawnAt?: string;
}

// --- Cloudflare -------------------------------------------------------------------------------------

export interface CfConfig {
  zoneId: string;
  token: string;
}

/** The zone and token from the Worker's env, or null (then the board says it is not set up). */
export function cfConfig(env: Record<string, unknown>): CfConfig | null {
  const zoneId = typeof env.CF_ZONE_ID === 'string' ? env.CF_ZONE_ID.trim() : '';
  const token = typeof env.CF_CUSTOM_HOSTNAMES_TOKEN === 'string' ? env.CF_CUSTOM_HOSTNAMES_TOKEN.trim() : '';
  return /^[a-f0-9]{32}$/.test(zoneId) && token ? { zoneId, token } : null;
}

/** The parts of Cloudflare's custom hostname this reads. */
export interface CfHostname {
  id?: unknown;
  hostname?: unknown;
  status?: unknown;
  verification_errors?: unknown;
  ownership_verification?: { type?: unknown; name?: unknown; value?: unknown };
  ssl?: { status?: unknown; validation_records?: unknown; validation_errors?: unknown };
}

type CfAnswer<T> = { ok: true; result: T | null } | { ok: false; status: number; codes: number[] };

/** Cloudflare's "this hostname is already on the zone" (left there by hand, or by another account's zone). */
const CF_DUPLICATE = 1406;

export async function cfCall<T = CfHostname>(cf: CfConfig, method: 'POST' | 'GET' | 'PATCH' | 'DELETE', id: string, body: unknown, fetchImpl: typeof fetch, timeoutMs = 8000, query?: URLSearchParams): Promise<CfAnswer<T>> {
  const url = `https://api.cloudflare.com/client/v4/zones/${cf.zoneId}/custom_hostnames${id ? `/${encodeURIComponent(id)}` : ''}${query ? `?${query}` : ''}`;
  try {
    const res = await fetchImpl(url, {
      method,
      headers: { authorization: `Bearer ${cf.token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const json = (await res.json().catch(() => null)) as { success?: boolean; result?: T; errors?: { code?: unknown }[] } | null;
    if (res.ok && json?.success !== false) return { ok: true, result: json?.result ?? null };
    const codes = (json?.errors ?? []).map((e) => Number(e?.code)).filter(Number.isFinite);
    // Never the token or the request: the status and Cloudflare's error codes only.
    console.error('[domains] Cloudflare refused', method, res.status, codes.join(','));
    return { ok: false, status: res.status, codes };
  } catch (err) {
    console.error('[domains] Cloudflare not reached', method, (err as { name?: string })?.name ?? 'error');
    return { ok: false, status: 0, codes: [] };
  }
}

const clean = (v: unknown, max = 512) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max) : '');

/**
 * The records the client adds, from Cloudflare's answer: the CNAME to our fallback origin (the one record every client
 * domain needs), then every TXT record Cloudflare asked for, as it gave them. None is made up; an answer without
 * them (Cloudflare fills them in a moment after the add) has only the CNAME until the next check.
 */
export function recordsFrom(host: string, r: CfHostname | null): DnsRecord[] {
  const out: DnsRecord[] = [{ type: 'CNAME', name: host, value: FALLBACK_ORIGIN }];
  const add = (name: unknown, value: unknown) => {
    const n = clean(name, 253);
    const v = clean(value);
    if (n && v && !out.some((x) => x.type === 'TXT' && x.name === n && x.value === v)) out.push({ type: 'TXT', name: n, value: v });
  };
  if (r?.ownership_verification && r.ownership_verification.type === 'txt') add(r.ownership_verification.name, r.ownership_verification.value);
  for (const v of Array.isArray(r?.ssl?.validation_records) ? (r.ssl.validation_records as { txt_name?: unknown; txt_value?: unknown }[]) : []) add(v?.txt_name, v?.txt_value);
  return out;
}

/** Verified only when Cloudflare says both the hostname and its certificate are active. */
export function statusFrom(r: CfHostname | null): { status: DomainStatus; problem: string } {
  const verified = r?.status === 'active' && r?.ssl?.status === 'active';
  const errs = [
    ...(Array.isArray(r?.verification_errors) ? r.verification_errors : []),
    ...(Array.isArray(r?.ssl?.validation_errors) ? (r.ssl.validation_errors as { message?: unknown }[]).map((e) => e?.message) : []),
  ]
    .map((e) => clean(e, 200))
    .filter(Boolean);
  return { status: verified ? 'verified' : 'pending', problem: verified ? '' : [...new Set(errs)].join(' ').slice(0, 400) };
}

// --- D1 ---------------------------------------------------------------------------------------------

interface Row {
  site: string;
  hostname: string;
  cf_id: string;
  shop_route_ready?: number | null;
  status: DomainStatus;
  records_json: string;
  problem: string;
  verified_at: string | null;
  in_use_at: string | null;
  checked_at: string | null;
  withdrawn_at?: string | null;
}

function parseRecords(json: string): DnsRecord[] {
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v) ? v.filter((r): r is DnsRecord => !!r && (r.type === 'CNAME' || r.type === 'TXT') && typeof r.name === 'string' && typeof r.value === 'string') : [];
  } catch {
    return [];
  }
}

const fromRow = (r: Row): SiteDomain => ({
  site: resolveSiteKey(r.site),
  hostname: r.hostname,
  cfId: r.cf_id,
  ...(r.shop_route_ready == null ? {} : { shopRouteReady: r.shop_route_ready === 1 }),
  status: r.status === 'verified' ? 'verified' : 'pending',
  records: parseRecords(r.records_json),
  problem: r.problem ?? '',
  verifiedAt: r.verified_at,
  inUseAt: r.in_use_at,
  checkedAt: r.checked_at,
  ...(r.withdrawn_at ? { withdrawnAt: r.withdrawn_at } : {}),
});

/** Every site's domain, by site key. No table yet (migration 0080 not applied) reads as none. */
export async function readDomains(db: Db): Promise<Map<string, SiteDomain>> {
  try {
    const { results } = await db.prepare('SELECT * FROM site_domains').bind().all<Row>();
    return new Map(results.map((r) => [resolveSiteKey(r.site), fromRow(r)]));
  } catch {
    return new Map();
  }
}

export async function readDomain(db: Db, site: string): Promise<SiteDomain | null> {
  const row = await siteStatement(db, 'SELECT * FROM site_domains WHERE site = ?site', site).first<Row>();
  return row ? fromRow(row) : null;
}

async function store(db: Db, site: string, host: string, id: string, r: CfHostname | null, now: Date) {
  const { status, problem } = statusFrom(r);
  const at = now.toISOString();
  await siteStatement(
    db,
    `UPDATE site_domains SET status = ?, problem = ?, records_json = ?, checked_at = ?,
         verified_at = CASE WHEN ? = 'verified' THEN COALESCE(verified_at, ?) ELSE verified_at END
       WHERE site = ?site AND cf_id = ? AND withdrawn_at IS NULL`,
    status, problem, JSON.stringify(recordsFrom(host, r)), at, status, at, site, id,
  )
    .run();
}

// --- what the board's buttons do ---------------------------------------------------------------------

/** How Cloudflare validates a name and issues its certificate: over HTTP, once the CNAME is in place. */
const VALIDATION = { method: 'http', type: 'dv' };

/** A row whose hostname Cloudflare no longer holds: nothing added at the client's DNS can bring it back. */
export const CLOUDFLARE_GONE = 'Cloudflare no longer has this domain. Remove it here and add it again.';

/**
 * Has Cloudflare validate the name again from the start. A pending one is checked less and less often, turns Moved after
 * 7 days and is deleted 7 days after that; this restarts the schedule and brings a Moved one back to pending.
 */
export async function revalidateDomain(cf: CfConfig, id: string, fetchImpl: typeof fetch, timeoutMs = 8000) {
  return cfCall(cf, 'PATCH', id, { ssl: VALIDATION }, fetchImpl, timeoutMs);
}

export type DomainError = HostnameRefusal | 'domain_taken' | 'domain_has' | 'domain_cloudflare' | 'domain_refused' | 'domain_key' | 'domain_failed' | 'domain_none' | 'domain_removing';

/** Cloudflare's "not authorised" codes (an API token without the permission, or a bad token). */
const CF_AUTH = [10000, 9109];

/**
 * What a Cloudflare refusal means for the owner. No answer at all (status 0) or Cloudflare's own trouble (5xx) is
 * "didn't answer, try again"; the board's key lacking the permission (401/403 or an auth code) is "the key can't do
 * this"; the hostname already held elsewhere is "taken on Cloudflare"; any other 4xx (400 1411 for a reserved name
 * like example.com) is "Cloudflare won't accept this address".
 */
export function cfError(a: { status: number; codes: number[] }): DomainError {
  if (a.status === 0 || a.status >= 500) return 'domain_failed';
  if (a.status === 401 || a.status === 403 || a.codes.some((c) => CF_AUTH.includes(c))) return 'domain_key';
  if (a.codes.includes(CF_DUPLICATE)) return 'domain_cloudflare';
  return 'domain_refused';
}

/**
 * Add: the owner typed a domain for a site. The hostname is reserved here first (one site per hostname, one
 * hostname per site), then Cloudflare is asked to make the custom hostname; if it refuses, the reservation goes.
 */
export async function addDomain(db: Db, cf: CfConfig, site: string, raw: string, fetchImpl: typeof fetch = fetch, now = new Date(), fromShop = false): Promise<DomainError | null> {
  const read = readHostname(raw);
  if ('refused' in read) return read.refused;
  const host = read.host;
  if (await readDomain(db, site)) return 'domain_has';
  const holder = await db.prepare('SELECT site FROM site_domains WHERE hostname = ?').bind(host).first<{ site: string }>();
  if (holder) return 'domain_taken';
  try {
    const sql = fromShop
      ? 'INSERT INTO site_domains (site, hostname, checked_at, shop_route_ready) VALUES (?site, ?, ?, 0)'
      : 'INSERT INTO site_domains (site, hostname, checked_at) VALUES (?site, ?, ?)';
    await siteStatement(db, sql, site, host, now.toISOString()).run();
  } catch {
    // The same hostname or site, a moment ago in another tab.
    return 'domain_taken';
  }
  // HTTP validation: once the client's CNAME is in place Cloudflare checks the hostname and issues its certificate
  // over it (the 2026-12-09 spike: active about 3 minutes after the record was added).
  const made = await cfCall(cf, 'POST', '', { hostname: host, ssl: VALIDATION }, fetchImpl);
  if (!made.ok || typeof made.result?.id !== 'string') {
    await siteStatement(db, 'DELETE FROM site_domains WHERE site = ?site AND cf_id = ?', site, '').run();
    return made.ok ? 'domain_failed' : cfError(made);
  }
  await siteStatement(db, 'UPDATE site_domains SET cf_id = ? WHERE site = ?site', made.result.id, site).run();
  await store(db, site, host, made.result.id, made.result, now);
  return null;
}

/**
 * Check: asks Cloudflare again and keeps what it says (status, records, its error if any). A hostname whose validation
 * has stopped is restarted, one that was live only when `restartLive` says so; a restart that fails is an error.
 */
export async function checkDomain(db: Db, cf: CfConfig, site: string, fetchImpl: typeof fetch = fetch, now = new Date(), timeoutMs = 8000, restartLive = false): Promise<DomainError | null> {
  const d = await readDomain(db, site);
  if (!d) return 'domain_none';
  if (d.withdrawnAt) return 'domain_removing';
  if (!d.cfId) return 'domain_failed';
  const got = await cfCall(cf, 'GET', d.cfId, null, fetchImpl, timeoutMs);
  const markGone = async () => {
    await siteStatement(db, "UPDATE site_domains SET status = 'pending', problem = ?, checked_at = ? WHERE site = ?site AND cf_id = ? AND withdrawn_at IS NULL", CLOUDFLARE_GONE, now.toISOString(), site, d.cfId)
      .run();
    return null;
  };
  if (!got.ok) return got.status === 404 ? markGone() : cfError(got);
  let result = got.result;
  let failed: DomainError | null = null;
  // A name that ran out of validation time is started again rather than left to be deleted.
  if ((restartLive || !d.inUseAt) && (result?.status === 'moved' || result?.status === 'deleted')) {
    const again = await revalidateDomain(cf, d.cfId, fetchImpl, timeoutMs);
    if (!again.ok && again.status === 404) return markGone();
    if (!again.ok) failed = cfError(again);
    else result = again.result ?? result;
  }
  await store(db, site, d.hostname, d.cfId, result, now);
  return failed;
}

// Outlast the 60-second edge cache plus the shop's 45-second redirect expiry.
export const DOMAIN_DRAIN_MS = 120_000;

/** Withdraw the shop redirect before deleting the hostname. Keep the withdrawal durable across retries. */
export async function removeDomain(db: Db, cf: CfConfig, site: string, fetchImpl: typeof fetch = fetch, now = new Date()): Promise<DomainError | null> {
  const d = await readDomain(db, site);
  if (!d) return null;
  const at = now.toISOString();
  const withdrawn = await siteStatement(db, `UPDATE site_domains SET withdrawn_at = COALESCE(withdrawn_at, ?), checked_at = ?
    WHERE site = ?site AND hostname = ? RETURNING withdrawn_at, in_use_at`, at, at, site, d.hostname)
    .first<{ withdrawn_at: string; in_use_at: string | null }>();
  if (!withdrawn) return 'domain_none';
  if (withdrawn.in_use_at && +now - Date.parse(withdrawn.withdrawn_at) < DOMAIN_DRAIN_MS) return 'domain_removing';
  if (d.cfId) {
    const gone = await cfCall(cf, 'DELETE', d.cfId, null, fetchImpl);
    if (!gone.ok && gone.status !== 404) return cfError(gone);
  }
  await siteStatement(db, 'DELETE FROM site_domains WHERE site = ?site', site).run();
  return null;
}

/** How often a pending domain is asked about on its own (each board load). */
export const RECHECK_MS = 60_000;
/** How often a verified domain is asked about again: a client's DNS can break later (the owner's choice, 2026-12-10). */
export const RECHECK_VERIFIED_MS = 24 * 60 * 60_000;

/** The domains due a check: pending ones not asked in the last minute, verified ones not asked in the last day. */
export function dueForCheck(domains: Iterable<SiteDomain>, now: Date): SiteDomain[] {
  const age = (d: SiteDomain) => (d.checkedAt ? now.getTime() - Date.parse(d.checkedAt) : Infinity);
  return [...domains].filter((d) => d.cfId && !d.withdrawnAt && age(d) >= (d.status === 'pending' ? RECHECK_MS : RECHECK_VERIFIED_MS));
}

/**
 * On each board load, and once a day from publiSH's cron: the domains due a check are asked about again, so Pending
 * turns to Verified without a press, and a verified domain whose records stopped working turns back to Pending (the
 * site then goes back to its lefthanddev address until they are fixed). A few at a time, each on a short timeout; any
 * failure leaves the stored answer as it was.
 */
export async function refreshDomains(db: Db, cf: CfConfig | null, domains: Map<string, SiteDomain>, fetchImpl: typeof fetch = fetch, now = new Date(), limit = 5): Promise<number> {
  if (!cf) return 0;
  const due = dueForCheck(domains.values(), now).slice(0, limit);
  await Promise.all(due.map((d) => checkDomain(db, cf, d.site, fetchImpl, now, 2500).catch(() => null)));
  return due.length;
}

/**
 * The owner's decision 2 (2026-12-09): a verified domain becomes the site's address the first time the site is live.
 * Marked once; from then on it stays the address in every stage until the domain is removed (decision 3).
 */
export async function markInUse(db: Db, site: string, stage: 'preview' | 'trial' | 'live' | null, now = new Date()): Promise<void> {
  if (stage !== 'live') return;
  try {
    await siteStatement(db, "UPDATE site_domains SET in_use_at = ? WHERE site = ?site AND in_use_at IS NULL AND status = 'verified'", now.toISOString(), site).run();
  } catch {
    // No table yet: nothing to mark.
  }
}
