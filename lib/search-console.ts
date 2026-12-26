import { resolveSiteKey } from './sites';
import { siteStatement } from './site-key-db';
// Google Search Console for client sites (SEO gaps item 4, owner 2026-12-12), on publiSH's board:
//   1. Google gives a TXT value for the site's host (Site Verification API getToken, INET_DOMAIN / DNS_TXT);
//   2. the TXT goes into the host's DNS: the client adds it (shown on the board's Own domain fold), or for a
//      lefthanddev.com address we add it in our own zone. It stays there for good: Google checks it again now and then,
//      and taking it out would unverify our account;
//   3. once DNS shows it, Google verifies the host for our service account (webResource.insert);
//   4. the host is added to Search Console as a Domain property, sc-domain:<property> (sites.add);
//   5. the site's sitemap is submitted (sitemaps.submit).
// The client gets it in their own Search Console in two steps (0667b160's lab, 2026-12-12: the TXT alone lets no one
// else in, so a stranger who adds the domain is NOT verified; owner go 2026-12-13):
//   a. the owner types the client's Google address on the board, and our service account adds it to the verified
//      property's owners (Site Verification webResource, this one property's resource only; setSearchOwner). The board
//      reads Google's own list before every change and after any error, and never takes our account off;
//   b. the client adds a Domain property for it in Search Console: it is verified at once. Nothing shows for them, and
//      Google sends no email, until they do. Clearing the address takes them out of the owners again.
// Taking the TXT out unverifies our account, and every owner it added with it.
//
// Each step runs only when the stored state needs it, and only when the owner asks (the board's buttons): a board load
// never calls Google. Only for a site open to search (a free trial, or a paying customer): a preview's sitemap is shut.
// The key: lib/google-auth.ts (GOOGLE_SEARCH_KEY, publiSH's Worker only).
import { GoogleError, searchToken, type ServiceAccount } from './google-auth';
import { askTxt, orgDomain } from './site-mail';
import { isSharedSuffix } from './shared-suffixes';

const VERIFY = 'https://www.googleapis.com/siteVerification/v1';
export const WEBMASTERS = 'https://www.googleapis.com/webmasters/v3/sites';

export type SearchError = 'search_off' | 'search_closed' | 'search_no_domain' | 'search_taken' | 'search_owner_first' | 'search_no_record' | 'search_not_verified' | 'search_bad_google' | 'search_owners_unread' | 'search_not_saved' | 'search_changed' | 'search_owner_busy' | 'search_not_ours' | 'search_still_verified' | 'search_forget_not_now' | 'search_release_confirm' | 'search_release_not_now' | 'search_no_txt' | 'search_dns' | 'search_sitemap' | 'search_refused' | 'search_failed';

export interface SiteSearch {
  site: string;
  /** The host verified, without a scheme: "example.com", or "candles.lefthanddev.com". */
  property: string;
  /** The TXT value to keep in DNS ("google-site-verification=..."), or "" before step 1. */
  token: string;
  tokenAt: string | null;
  txtSeenAt: string | null;
  verifiedAt: string | null;
  addedAt: string | null;
  sitemapAt: string | null;
  /** The last step's refusal, or "". */
  error: SearchError | '';
  checkedAt: string | null;
  /** Google's id for the verified domain ("dns://example.com"), or "" before step 3. */
  resourceId: string;
  /** The client's Google address now among the owners, or "". */
  clientGoogle: string;
  /** When it was added, or null while none is. */
  ownerAt: string | null;
  /** The address was already an owner before we added it: clearing it here leaves it. */
  clientWasOwner: boolean;
  /**
   * An address of ours whose state at Google couldn't be confirmed (a PUT failed and the GET after it too). It counts as
   * ours wherever Google lists it; the next owners action settles it. "" when nothing is unsure.
   */
  ownerUnsure: string;
  /** Goes up with every owners save: a save is kept only on the version its action read (a second line behind the lease). */
  ownerVersion: number;
  /** Addresses our account added to this property's owners, once Google had them (space-separated): always ours. */
  ownerHistory: string;
  /** The last owners action's refusal, kept apart from the steps' `error`, or "". */
  ownerError: SearchError | '';
  /** When our last owners PUT was sent, and when Google's list was last read and recorded (both null before any). */
  ownerPutAt: string | null;
  ownerReadAt: string | null;
  /**
   * Google's owners of the property (lower case) as read just before we first added a client address, or null before
   * that. Clear takes off every owner that isn't us and isn't in it: a client we add can add owners of their own.
   */
  ownerBaseline: string[] | null;
  /**
   * Owners outside the baseline that Google wouldn't let us take off (it refused, or kept them): they may have verified
   * the property on their own. Shown on the card to remove by hand; they don't hold the property.
   */
  ownerStuck: string;
}

/** Search Console's name for a Domain property. */
export const scSite = (property: string) => `sc-domain:${property}`;

/** Hosts that are never a client's own property: ours, shared hosts, and localhost. */
const NOT_A_CLIENT_PROPERTY = ['lefthanddev.com', 'workers.dev', 'pages.dev', 'localhost'];

/**
 * The host a site's own domain is verified as: exactly the host, except that www.<registrable domain> is the registrable
 * domain itself (www.candles.example and candles.example are one property). www.shop.school.org stays as it is (a
 * deeper www is kept exact), and www.<public suffix> (www.com, www.co.uk) is never a property. Null: not one.
 */
export function ownProperty(hostname: string): string | null {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (!host.startsWith('www.')) return host;
  const rest = host.slice(4);
  if (!rest.includes('.') || isSharedSuffix(rest)) return null;
  return orgDomain(rest) === rest ? rest : host;
}

/**
 * Which host a site is verified as, and its sitemap: its own domain once that is in use, exactly as the site uses it
 * (ownProperty: boosters.school.org is boosters.school.org, NEVER school.org, so our account never verifies a domain
 * above the site), else the lefthanddev.com address it runs at (the TXT goes in our own zone). Null for a site at a
 * workers.dev address only: no DNS of ours or theirs can verify it, so it waits for its own domain.
 */
export function propertyFor(siteUrl: string, own: { hostname: string; inUseAt: string | null } | null | undefined): { property: string; sitemap: string } | null {
  if (own?.inUseAt) {
    // A client's own domain is never ours or a shared host's (the domain intake refuses them too, lib/custom-domains.ts):
    // checked again here. Our own addresses are verified only as a site's own <key>.lefthanddev.com, never the apex.
    const property = ownProperty(own.hostname);
    if (!property || NOT_A_CLIENT_PROPERTY.some((d) => property === d || property.endsWith(`.${d}`))) return null;
    return { property, sitemap: `https://${own.hostname}/sitemap.xml` };
  }
  const host = new URL(siteUrl).hostname.toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.lefthanddev\.com$/.test(host)) return null;
  return { property: host, sitemap: `https://${host}/sitemap.xml` };
}

/** Open to search, as the board knows it: a running free trial (open on purpose) or a paying customer. */
export const searchOpen = (status: string) => status === 'trial' || status === 'customer';

type Row = { site: string; property: string; token: string; token_at: string | null; txt_seen_at: string | null; verified_at: string | null; added_at: string | null; sitemap_at: string | null; error: string; checked_at: string | null; resource_id?: string; client_google?: string; owner_at?: string | null; client_was_owner?: number; owner_unsure?: string; owner_version?: number; owner_history?: string; owner_error?: string; owner_put_at?: string | null; owner_read_at?: string | null; owner_baseline?: string | null; owner_stuck?: string };
const fromRow = (r: Row): SiteSearch => ({
  site: resolveSiteKey(r.site),
  property: r.property,
  token: r.token,
  tokenAt: r.token_at,
  txtSeenAt: r.txt_seen_at,
  verifiedAt: r.verified_at,
  addedAt: r.added_at,
  sitemapAt: r.sitemap_at,
  error: (r.error || '') as SearchError | '',
  checkedAt: r.checked_at,
  resourceId: r.resource_id ?? '',
  clientGoogle: r.client_google ?? '',
  ownerAt: r.owner_at ?? null,
  clientWasOwner: !!r.client_was_owner,
  ownerUnsure: r.owner_unsure ?? '',
  ownerVersion: Number(r.owner_version ?? 0),
  ownerHistory: r.owner_history ?? '',
  ownerError: (r.owner_error || '') as SearchError | '',
  ownerPutAt: r.owner_put_at ?? null,
  ownerReadAt: r.owner_read_at ?? null,
  ownerBaseline: readBaseline(r.owner_baseline),
  ownerStuck: r.owner_stuck ?? '',
});
function readBaseline(raw: string | null | undefined): string[] | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as unknown;
    return Array.isArray(v) && v.every((o) => typeof o === 'string') ? (v as string[]) : null;
  } catch {
    return null;
  }
}

/**
 * Whether a site's owners hold its property: a client address set or unsure, or addresses we added whose list Google
 * hasn't been read for since our last PUT (it could still land: the owner presses Check again first). Then the property
 * doesn't move, its domain isn't removed and its row isn't released.
 */
export const ownersHeld = (r: Pick<SiteSearch, 'clientGoogle' | 'ownerUnsure' | 'ownerHistory' | 'ownerPutAt' | 'ownerReadAt'>) =>
  !!r.clientGoogle || !!r.ownerUnsure || (!!r.ownerHistory && !!r.ownerPutAt && (!r.ownerReadAt || r.ownerReadAt < r.ownerPutAt));
/** The same in SQL: true for a row nothing of ours holds. */
const NOT_HELD = `client_google = '' AND owner_unsure = '' AND (owner_history = '' OR owner_put_at IS NULL OR (owner_read_at IS NOT NULL AND owner_read_at >= owner_put_at))`;

/** Every site's Search Console row. Before migration 0108: none. */
export async function readSearch(db: D1Database): Promise<Map<string, SiteSearch>> {
  const out = new Map<string, SiteSearch>();
  try {
    const { results } = await db.prepare('SELECT * FROM site_search').all<Row>();
    for (const r of results ?? []) out.set(resolveSiteKey(r.site), fromRow(r));
  } catch (err) {
    console.error('[search] read failed', err instanceof Error ? err.name : 'error');
  }
  return out;
}

/** SQLite's (and D1's) error for a unique index, here only site_search's property. */
const isUniqueError = (err: unknown) => /UNIQUE constraint failed/i.test(err instanceof Error ? err.message : String(err));
const changes = (res: unknown) => Number((res as { meta?: { changes?: number } })?.meta?.changes ?? 0);

/** Steps 2 to 5's columns only, for the same site and property (never the owners'). */
async function saveSteps(db: D1Database, s: SiteSearch, readVerifiedAt: string | null): Promise<void> {
  // Only if verified_at is still what Check now read: a Forget meanwhile (our verification lapsed) isn't undone.
  await siteStatement(
    db,
    `UPDATE site_search SET txt_seen_at = ?, verified_at = ?, added_at = ?, sitemap_at = ?, resource_id = ?, error = ?, checked_at = ?
       WHERE site = ?site AND property = ? AND verified_at IS ?`,
    s.txtSeenAt, s.verifiedAt, s.addedAt, s.sitemapAt, s.resourceId, s.error, s.checkedAt, s.site, s.property, readVerifiedAt,
  )
    .run();
}

/**
 * The owners step's columns only, for the same site and property, and only on the owners version the action read (it
 * goes up by one): another owner action that saved meanwhile wins, and this one changes no row. How many rows it changed.
 */
async function saveOwner(
  db: D1Database,
  s: Pick<SiteSearch, 'site' | 'property' | 'resourceId' | 'clientGoogle' | 'ownerAt' | 'clientWasOwner' | 'ownerUnsure' | 'ownerHistory' | 'ownerError' | 'ownerPutAt' | 'ownerReadAt' | 'ownerBaseline' | 'ownerStuck' | 'checkedAt'>,
  version: number
): Promise<number> {
  const res = await siteStatement(
    db,
    `UPDATE site_search SET resource_id = ?, client_google = ?, owner_at = ?, client_was_owner = ?, owner_unsure = ?, owner_history = ?, owner_error = ?,
         owner_put_at = ?, owner_read_at = ?, owner_baseline = ?, owner_stuck = ?, checked_at = ?, owner_version = owner_version + 1
       WHERE site = ?site AND property = ? AND owner_version = ?`,
    s.resourceId, s.clientGoogle, s.ownerAt, s.clientWasOwner ? 1 : 0, s.ownerUnsure, s.ownerHistory, s.ownerError, s.ownerPutAt, s.ownerReadAt, s.ownerBaseline ? JSON.stringify(s.ownerBaseline) : null, s.ownerStuck, s.checkedAt, s.site, s.property, version,
  )
    .run();
  return Number((res as { meta?: { changes?: number } })?.meta?.changes ?? 0);
}

/**
 * Forgets the client addresses on a row, without asking Google: only once our own verification of the property has
 * lapsed (the TXT is gone from DNS), which ends every owner added through us with it. The property is no longer
 * verified for us either. The history and baseline stay on the row for the record, but nothing holds the property after
 * this: it can be released, and if our verification came back later, Google could list those owners again (RUNBOOK
 * §16: check Search Console's owners and users before giving the address to anyone else). On the owners version read.
 */
async function forgetOwners(db: D1Database, r: SiteSearch, now: Date): Promise<number> {
  const res = await siteStatement(
    db,
    `UPDATE site_search SET client_google = '', owner_at = NULL, client_was_owner = 0, owner_unsure = '', verified_at = NULL, txt_seen_at = NULL,
         owner_error = '', owner_read_at = ?, checked_at = ?, owner_version = owner_version + 1
       WHERE site = ?site AND property = ? AND owner_version = ?`,
    now.toISOString(), now.toISOString(), r.site, r.property, r.ownerVersion,
  )
    .run();
  return Number((res as { meta?: { changes?: number } })?.meta?.changes ?? 0);
}

/**
 * The statements that release a site's row for `property` only while nothing of ours holds it, writing any owners
 * Google wouldn't let us take off (owner_stuck), and the addresses our account added (owner_history), to
 * site_search_released first, in one batch: they are never lost, and are never "before" for a later site on that
 * property (whose first add takes them off if Google still lists them). `[record, release]`: the release's changes say if it went.
 */
function releaseRow(db: D1Database, site: string, property: string, nowIso: string, release: string, ...binds: unknown[]) {
  return [
    siteStatement(
      db,
      `INSERT INTO site_search_released (site, property, left_behind, owners_read, released_at)
         SELECT site, property, TRIM(owner_stuck || ' ' || owner_history), 1, ? FROM site_search
         WHERE site = ?site AND property = ? AND (owner_stuck <> '' OR owner_history <> '') AND ${NOT_HELD}`,
      nowIso, site, property,
    ),
    siteStatement(db, release, ...binds),
  ];
}

/**
 * Whether a client is, or may be, an owner of the property a site has for `hostname` (its own domain): a client address
 * is set, or one is still pending. The board then refuses to remove the domain until the owner clears it.
 */
export async function searchHoldsDomain(db: D1Database, site: string, hostname: string): Promise<boolean> {
  const property = ownProperty(hostname);
  const row = (await readSearch(db)).get(site);
  return !!row && !!property && row.property === property && ownersHeld(row);
}

/**
 * Releases a site's property once its own domain is off the board (after Cloudflare took it off), so another site can
 * have it later. Never while a client address is set or pending (false). Nothing to release: true.
 */
export async function releaseSearch(db: D1Database, site: string, hostname: string): Promise<boolean> {
  const property = ownProperty(hostname);
  const row = (await readSearch(db)).get(site);
  if (!row || !property || row.property !== property) return true;
  if (ownersHeld(row)) return false;
  const done = await db.batch(releaseRow(db, site, property, new Date().toISOString(), `DELETE FROM site_search WHERE site = ?site AND property = ? AND ${NOT_HELD}`, site, property));
  if (changes(done[1]) === 1) return true;
  // Nothing went: a client address landed meanwhile (the row stays, and the board says so), or the row went already.
  const now_ = (await readSearch(db)).get(site);
  return !(now_ && now_.property === property && ownersHeld(now_));
}

/**
 * The retry for releaseSearch: on each board load, a site's row for an own domain it no longer has (its domain row is
 * gone, or is now another domain) goes, so a release that failed after Cloudflare took the domain off never holds the
 * property for good. A row for a site's lefthanddev.com address, or for the own domain it still has (in use or not), stays,
 * and so does one with a client address set or unsure (it shows on the card until the owner clears it). A failed read of
 * the domains releases nothing (it throws).
 */
export async function releaseOrphans(db: D1Database): Promise<number> {
  // Its own strict read of the domains, never readDomains (which reads a failure as no domains at all): if this read
  // fails it throws, and nothing is released.
  const { results } = await db.prepare('SELECT site, hostname FROM site_domains').all<{ site: string; hostname: string }>();
  const domains = new Map((results ?? []).map((d) => [resolveSiteKey(d.site), d]));
  let gone = 0;
  for (const r of (await readSearch(db)).values()) {
    if (r.property.endsWith('.lefthanddev.com')) continue;
    const own = domains.get(r.site);
    if (own && ownProperty(own.hostname) === r.property) continue;
    if (ownersHeld(r)) continue;
    gone += changes((await db.batch(releaseRow(db, r.site, r.property, new Date().toISOString(), `DELETE FROM site_search WHERE site = ?site AND property = ? AND ${NOT_HELD}`, r.site, r.property)))[1]);
  }
  return gone;
}

/** The one resource a site's owners may be changed on: its own verified property. */
export const resourceFor = (property: string) => `dns://${property}`;

export async function google(a: ServiceAccount, method: 'GET' | 'POST' | 'PUT', url: string, step: string, body: unknown, fetchImpl: typeof fetch): Promise<unknown> {
  const token = await searchToken(a, fetchImpl);
  const res = await fetchImpl(url, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new GoogleError(res.status, step);
  return res.status === 204 ? null : res.json().catch(() => null);
}

/** A Google refusal as the board says it: 4xx is Google saying no (a key without the API, a domain it won't take), else (5xx, 429 too many) a hiccup. */
const asError = (e: unknown): SearchError => (e instanceof GoogleError && e.status >= 400 && e.status < 500 && e.status !== 429 ? 'search_refused' : 'search_failed');

export interface SearchSite {
  key: string;
  /** The site's lefthanddev.com address ("https://candles.lefthanddev.com"). */
  url: string;
  /** Its own domain, if any (lib/custom-domains.ts). */
  own: { hostname: string; inUseAt: string | null } | null | undefined;
  /** The board's status for it (lib/trials.ts). */
  status: string;
}

/**
 * Step 1, the owner's "Get the record": Google's TXT value for the site's host, stored. A site whose address changed
 * (its own domain came into use) starts again for the new one, but only once no client address is set or unsure on the
 * old one (the owner clears it first, so it isn't left an owner there); asking again for the same host keeps what is done. A
 * property another site already has is refused: two sites never share one (and the table's unique index says so too).
 */
export async function startSearch(db: D1Database, account: ServiceAccount | null, s: SearchSite, fetchImpl: typeof fetch = fetch, now = new Date()): Promise<SearchError | null> {
  if (!account) return 'search_off';
  if (!searchOpen(s.status)) return 'search_closed';
  const at = propertyFor(s.url, s.own);
  if (!at) return 'search_no_domain';
  const { property } = at;
  const all = await readSearch(db);
  if ([...all.values()].some((r) => r.site !== s.key && r.property === property)) return 'search_taken';
  const before = all.get(s.key);
  let token = before && before.property === property ? before.token : '';
  try {
    if (!before) {
      if (changes(await siteStatement(db, 'INSERT INTO site_search (site, property) VALUES (?site, ?) ON CONFLICT(site) DO NOTHING', s.key, property).run()) !== 1) return 'search_failed';
    } else if (before.property !== property) {
      // A new address starts again, only while no client address (set or unsure) is on the old one, in one statement on
      // the row as it was read: an owners save that lands meanwhile makes it change nothing.
      if (ownersHeld(before)) return 'search_owner_first';
      // Owners Google wouldn't let us take off on the old address are recorded first (releaseRow), in the same batch.
      const [, moved] = await db.batch(
        releaseRow(
          db,
          s.key,
          before.property,
          now.toISOString(),
          `UPDATE site_search SET property = ?, token = '', token_at = NULL, txt_seen_at = NULL, verified_at = NULL, added_at = NULL, sitemap_at = NULL,
             error = '', checked_at = NULL, resource_id = '', client_google = '', owner_at = NULL, client_was_owner = 0, owner_unsure = '',
             owner_history = '', owner_error = '', owner_put_at = NULL, owner_read_at = NULL, owner_baseline = NULL, owner_stuck = '', owner_version = owner_version + 1
           WHERE site = ?site AND property = ? AND ${NOT_HELD}`,
          property,
          s.key,
          before.property
        )
      );
      if (changes(moved) !== 1) {
        const now_ = (await readSearch(db)).get(s.key);
        return now_ && now_.property === before.property && ownersHeld(now_) ? 'search_owner_first' : 'search_failed';
      }
      token = '';
    }
  } catch (err) {
    // The unique index: another site took this property in the meantime. Anything else is a plain failure.
    console.error('[search] start failed', err instanceof Error ? err.name : 'error');
    return isUniqueError(err) ? 'search_taken' : 'search_failed';
  }
  if (token) return null;
  const saveToken = (value: string, error: SearchError | '') =>
    siteStatement(db, 'UPDATE site_search SET token = ?, token_at = ?, error = ?, checked_at = ? WHERE site = ?site AND property = ?', value, value ? now.toISOString() : null, error, now.toISOString(), s.key, property).run();
  try {
    const got = (await google(account, 'POST', `${VERIFY}/token`, 'token', { site: { type: 'INET_DOMAIN', identifier: property }, verificationMethod: 'DNS_TXT' }, fetchImpl)) as { token?: unknown } | null;
    const value = typeof got?.token === 'string' ? got.token.trim() : '';
    if (!/^google-site-verification=[A-Za-z0-9_-]{10,200}$/.test(value)) {
      await saveToken('', 'search_failed');
      return 'search_failed';
    }
    await saveToken(value, '');
    return null;
  } catch (e) {
    const err = asError(e);
    console.error('[search] token failed', e instanceof GoogleError ? e.status : 'error');
    await saveToken('', err);
    return err;
  }
}

/**
 * The owner's "Check now": steps 2 to 5, each only if it hasn't gone through yet. Stops at the first that can't go on
 * (the TXT not in DNS yet, the sitemap not answering, Google saying no) and says which.
 */
export async function advanceSearch(db: D1Database, account: ServiceAccount | null, s: SearchSite, fetchImpl: typeof fetch = fetch, now = new Date()): Promise<SearchError | null> {
  if (!account) return 'search_off';
  if (!searchOpen(s.status)) return 'search_closed';
  const at = propertyFor(s.url, s.own);
  if (!at) return 'search_no_domain';
  const { property, sitemap } = at;
  const found = (await readSearch(db)).get(s.key);
  if (!found || found.property !== property || !found.token) return 'search_no_record';
  let row: SiteSearch = { ...found, checkedAt: now.toISOString() };
  const stop = async (error: SearchError) => {
    await saveSteps(db, { ...row, error }, found.verifiedAt);
    return error;
  };
  // 2. The TXT in DNS (asked every time: Google checks it again too, and the card says whether it is still there).
  const txt = await askTxt(property, fetchImpl, 4000);
  if (txt === null) return stop('search_dns');
  if (!txt.some((v) => v.trim() === row.token)) {
    row = { ...row, txtSeenAt: null };
    return stop('search_no_txt');
  }
  row = { ...row, txtSeenAt: now.toISOString() };
  try {
    // 3. Verified for our service account.
    if (!row.verifiedAt) {
      await google(account, 'POST', `${VERIFY}/webResource?verificationMethod=DNS_TXT`, 'verify', { site: { type: 'INET_DOMAIN', identifier: property } }, fetchImpl);
      row = { ...row, verifiedAt: now.toISOString() };
    }
    // Google names a Domain resource "dns://<property>"; the owners step only ever changes this one.
    if (!row.resourceId) row = { ...row, resourceId: resourceFor(property) };
    // 4. A Domain property in Search Console.
    if (!row.addedAt) {
      await google(account, 'PUT', `${WEBMASTERS}/${encodeURIComponent(scSite(property))}`, 'add', undefined, fetchImpl);
      row = { ...row, addedAt: now.toISOString() };
    }
    // 5. The sitemap, once it answers (a closed site's is shut).
    if (!row.sitemapAt) {
      const status = await fetchImpl(sitemap, { method: 'GET', redirect: 'follow', signal: AbortSignal.timeout(8000) })
        .then((r) => r.status)
        .catch(() => 0);
      if (status !== 200) return stop('search_sitemap');
      await google(account, 'PUT', `${WEBMASTERS}/${encodeURIComponent(scSite(property))}/sitemaps/${encodeURIComponent(sitemap)}`, 'sitemap', undefined, fetchImpl);
      row = { ...row, sitemapAt: now.toISOString() };
    }
  } catch (e) {
    console.error('[search] step failed', e instanceof GoogleError ? `${e.step} ${e.status}` : 'error');
    return stop(asError(e));
  }
  await saveSteps(db, { ...row, error: '' }, found.verifiedAt);
  return null;
}

const GOOGLE_ADDRESS = /^[^\s@]{1,64}@[a-z0-9.-]{1,253}\.[a-z]{2,63}$/;

/**
 * How long one owners action may hold a site's owners: up to five Google calls (a token, the owners read, the change, a
 * fallback change, a read after) of 10 seconds each, about 48 seconds at worst, plus a DNS lookup.
 */
export const OWNER_LEASE_MS = 90_000;
/** The most addresses kept in a property's owner history. */
const HISTORY_MAX = 100;

/**
 * The per-site owner lease: every owners action (save, clear, check again, forget) claims it before reading Google and
 * holds it to its last save, so two never run at once (one waiting on Google while the other changes the list). Taken
 * over only once it has run out. The lease value is the time it runs out plus a random tag, so only its holder frees it.
 */
async function claimOwners(db: D1Database, r: SiteSearch, now: Date): Promise<string | null> {
  const tag = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const lease = `${new Date(now.getTime() + OWNER_LEASE_MS).toISOString()}#${tag}`;
  const res = await siteStatement(db, 'UPDATE site_search SET owner_busy_until = ? WHERE site = ?site AND property = ? AND (owner_busy_until IS NULL OR owner_busy_until < ?)', lease, r.site, r.property, now.toISOString())
    .run();
  return changes(res) === 1 ? lease : null;
}
async function releaseOwners(db: D1Database, site: string, lease: string): Promise<void> {
  await siteStatement(db, 'UPDATE site_search SET owner_busy_until = NULL WHERE site = ?site AND owner_busy_until = ?', site, lease).run().catch(() => null);
}
/** Runs `work` holding the site's owner lease; another action holding it: "search_owner_busy", with nothing done. */
async function withOwners(db: D1Database, r: SiteSearch, now: Date, work: (fresh: SiteSearch) => Promise<SearchError | null>): Promise<SearchError | null> {
  const lease = await claimOwners(db, r, now);
  if (!lease) {
    // Not claimed: another action holds it, or the row moved or went (then say that).
    const now_ = (await readSearch(db)).get(r.site);
    return now_ && now_.property === r.property ? 'search_owner_busy' : 'search_changed';
  }
  try {
    // Read again under the lease: what the action decides from is what is stored now.
    const fresh = (await readSearch(db)).get(r.site);
    if (!fresh || fresh.property !== r.property) return 'search_changed';
    return await work(fresh);
  } finally {
    await releaseOwners(db, r.site, lease);
  }
}

/** Google's owners list as Google sent it, or why it can't be used: not a list of addresses, or one without our account. */
type OwnersRead = { ok: true; list: string[] } | { ok: false; why: 'unreadable' } | { ok: false; why: 'without_us'; list: string[] };
async function readOwners(account: ServiceAccount, url: string, fetchImpl: typeof fetch): Promise<OwnersRead> {
  const got = (await google(account, 'GET', url, 'owners', undefined, fetchImpl)) as { owners?: unknown } | null;
  if (!Array.isArray(got?.owners) || !got.owners.every((o) => typeof o === 'string')) return { ok: false, why: 'unreadable' };
  const list = got.owners as string[];
  return list.some((o) => o.toLowerCase() === account.clientEmail.toLowerCase()) ? { ok: true, list } : { ok: false, why: 'without_us', list };
}
const lower = (list: string[]) => list.map((o) => o.toLowerCase());
const words = (v: string) => v.split(' ').filter(Boolean);

/** The addresses kept as unsure (space-separated in the column). */
export const unsureOf = (r: Pick<SiteSearch, 'ownerUnsure'>) => words(r.ownerUnsure);


/**
 * The owner's "Their Google address" and "Clear": settles the site's owners at Google towards `typed` (the client's
 * Google address, or "" for none). Being an owner covers Search Console and Google's other tools for the site's
 * property (its host, with every subdomain under it), and nothing above it. Only on this site's own resource
 * (dns://<its property>). "Check again" is recheckSearchOwner.
 *
 * The board records the address the owner asked for (client_google), whether it was an owner before we added it
 * (client_was_owner), when Google confirmed it (owner_at; null: not confirmed), any address of ours the owner no
 * longer wants that may still be at Google (owner_unsure), and every address our account added (owner_history).
 * Every action holds the site's owner lease from its first read to its last save (withOwners), and decides from
 * Google's own list:
 *   1. GET the owners (readable, with our service account, else nothing changes);
 *   2. ours = the unsure addresses and the recorded client address unless it was an owner before;
 *   3. want = Google's list as Google wrote it, without ours other than the address asked for, with that address
 *      (addresses compared without letter case);
 *   4. PUT only if that differs, after saving the intent (the asked-for address unconfirmed, ours not wanted unsure,
 *      history with any address we add); if the PUT fails, GET again and record what Google has; if that fails too,
 *      the intent stands, and the card shows Check again and Clear. Nothing of ours is ever forgotten.
 * An address in our history is never "an owner before we added it". Saves are also kept only on the owners version
 * read (a second line behind the lease). Our verification lapsed: a Clear that Google refuses (403, 404) or answers
 * without our account forgets the record, but only when DNS shows our TXT gone too (a key or scope refusal is not a
 * lapse); otherwise the card says so ("search_not_ours") and offers Forget (forgetSearchOwner).
 * Adding needs the site's current, verified address and a site open to search; taking out works on the address it was
 * added to, whatever the site's address is now. Our own service account is never the client's address, and every PUT
 * keeps it.
 */
export async function setSearchOwner(db: D1Database, account: ServiceAccount | null, s: SearchSite, typed: string, fetchImpl: typeof fetch = fetch, now = new Date()): Promise<SearchError | null> {
  return settleOwners(db, account, s, typed.trim().toLowerCase(), false, fetchImpl, now);
}

/** The owner's "Check again": reads Google's list and records where the recorded address stands, always asking Google. */
export async function recheckSearchOwner(db: D1Database, account: ServiceAccount | null, s: SearchSite, fetchImpl: typeof fetch = fetch, now = new Date()): Promise<SearchError | null> {
  return settleOwners(db, account, s, null, true, fetchImpl, now);
}

async function settleOwners(db: D1Database, account: ServiceAccount | null, s: SearchSite, typed: string | null, recheck: boolean, fetchImpl: typeof fetch, now: Date): Promise<SearchError | null> {
  if (!account) return 'search_off';
  const me = account.clientEmail.toLowerCase();
  const first = (await readSearch(db)).get(s.key);
  const asked = typed ?? first?.clientGoogle ?? '';
  if (asked && !searchOpen(s.status)) return 'search_closed';
  if (asked) {
    // Adding: only on the site's current address, verified.
    const at = propertyFor(s.url, s.own);
    if (!at) return 'search_no_domain';
    if (!first || first.property !== at.property || !first.verifiedAt) return 'search_not_verified';
    if (!GOOGLE_ADDRESS.test(asked) || asked === me) return 'search_bad_google';
  } else if (!first || !first.verifiedAt) return 'search_not_verified';
  // Nothing to do only when the address is the one recorded, Google confirmed it, nothing is unsure, and this isn't
  // Check again (which always asks Google).
  // (A Clear with nothing recorded still asks Google while our history has addresses: one may be there after a lost save.)
  if (!recheck && asked === first.clientGoogle && (asked ? !!first.ownerAt : !first.ownerHistory && !first.ownerStuck) && !unsureOf(first).length) return null;

  return withOwners(db, first, now, async (found) => {
    const startedMs = Date.now();
    const google_ = typed ?? found.clientGoogle;
    // The checks again, on the row as it is under the lease (another tab may have changed it since the first read).
    if (google_) {
      if (!searchOpen(s.status)) return 'search_closed';
      const at = propertyFor(s.url, s.own);
      if (!at || found.property !== at.property || !found.verifiedAt) return 'search_not_verified';
    } else if (!found.verifiedAt) return 'search_not_verified';
    const unsure = unsureOf(found);
    const history = words(found.ownerHistory);
    const version = found.ownerVersion;
    const id = resourceFor(found.property);
    const url = `${VERIFY}/webResource/${encodeURIComponent(id)}`;
    const checked = now.toISOString();
    const record = (ownerError: SearchError | '', fields: Pick<SiteSearch, 'clientGoogle' | 'clientWasOwner' | 'ownerAt' | 'ownerUnsure' | 'ownerHistory' | 'ownerPutAt' | 'ownerReadAt'> & Partial<Pick<SiteSearch, 'ownerStuck'>>): SiteSearch => ({ ...found, resourceId: id, ownerError, checkedAt: checked, ownerBaseline: baseline, ...fields });
    // Google's owners before our first add, saved once from this read (set below once the read worked).
    // On a lefthanddev.com address we own the zone: nobody else was an owner before us, ever (a key used again must not
    // keep a former client). Elsewhere, Google's list before our first add (see below).
    let baseline = found.property.endsWith('.lefthanddev.com') ? [me] : found.ownerBaseline;
    // A refusal said on the card: the owners error only, never the owners columns, and only on the version read.
    const saveError = (error: SearchError) =>
      siteStatement(db, 'UPDATE site_search SET owner_error = ?, checked_at = ? WHERE site = ?site AND property = ? AND owner_version = ?', error, checked, found.site, found.property, version).run().catch(() => null);
    // Clearing, Google no longer has us, and our TXT is gone from DNS: our verification lapsed, and every owner added
    // through us with it. The board forgets them. With the TXT there or DNS unreadable: said, with Forget offered.
    const notOurs = async (): Promise<SearchError | null> => {
      if (!google_) {
        const txt = await askTxt(found.property, fetchImpl, 4000);
        if (txt !== null && !txt.some((v) => v.trim() === found.token)) return (await forgetOwners(db, found, now)) === 1 ? null : 'search_changed';
      }
      await saveError('search_not_ours');
      return 'search_not_ours';
    };

    let read: OwnersRead;
    try {
      read = await readOwners(account, url, fetchImpl);
    } catch (e) {
      console.error('[search] owners read failed', e instanceof GoogleError ? e.status : 'error');
      if (e instanceof GoogleError && (e.status === 403 || e.status === 404)) return notOurs();
      await saveError(asError(e));
      return asError(e);
    }
    if (!read.ok) {
      if (read.why === 'without_us') return notOurs();
      await saveError('search_owners_unread');
      return 'search_owners_unread';
    }
    const listed = read.list;
    const listedLow = lower(listed);
    // Taken once: before the first add on a row with no client address and no history (an older row without one has none,
    // so nothing on it counts as "an owner before"). Addresses left behind by an earlier "Release anyway" on this
    // property are never "before".
    // Taken now: the first add also takes off every listed owner outside it (a former client, a released address).
    // After a release that couldn't read Google's owners, nobody but us counts as "before" on that property.
    let freshBaseline = false;
    if (!found.ownerBaseline && google_ && !found.clientGoogle && !found.ownerHistory) {
      freshBaseline = true;
      if (!baseline) {
        const left = await releasedFrom(db, found.property);
        baseline = left.blind ? [me] : listedLow.filter((o) => !left.addresses.includes(o));
      }
    }

    // Ours: the unsure addresses, the recorded client address unless it was an owner before, and every address our account
    // added (so one whose save was lost, or whose PUT landed late, is still taken off). Clearing (and Check again with no
    // address): also every owner that isn't us and wasn't in the baseline, so owners the client added go with them.
    const stuck = words(found.ownerStuck);
    // Clearing (and Check again with no address), or a baseline just taken: every owner outside the baseline is ours to
    // take off, owners Google kept before included (they are tried again each time; a definitive refusal falls back to a
    // change without them, below).
    const added = (!google_ || freshBaseline) && baseline ? listedLow.filter((o) => !baseline!.includes(o)) : [];
    // Owners the client added themselves (not ours on record): if Google won't let us take one off, it is reported, not held.
    const extras = new Set(added.filter((o) => !unsure.includes(o) && !history.includes(o) && o !== found.clientGoogle && o !== google_));
    const ours = new Set([...unsure, ...(found.clientGoogle && !found.clientWasOwner ? [found.clientGoogle] : []), ...history, ...added].filter((o) => o !== me));
    // Was it an owner before we added it? Only if it was in the baseline (Google's list before our first add, taken on a
    // row with no history, so never an address our account added).
    const wasOwner = !!google_ && !!baseline?.includes(google_);
    const remove = [...ours].filter((o) => o !== google_);
    // Google's own strings back, ours taken out, the one asked for added.
    const want = [...listed.filter((o) => !remove.includes(o.toLowerCase())), ...(google_ && !listedLow.includes(google_) ? [google_] : [])];
    const changed = want.length !== listed.length || want.some((o, i) => o !== listed[i]);
    const confirmedAt = google_ === found.clientGoogle && found.ownerAt ? found.ownerAt : checked;
    // Our last PUT, sent within the lease's time, may still land (and an older one too: owner_put_at is the latest):
    // every address one of them may add (a never-confirmed client address, and those already unsure) stays unsure until a
    // read after that time, so Check again stays offered. Only an address Google already lists has landed.
    const pending = !!found.ownerPutAt && now.getTime() - Date.parse(found.ownerPutAt) < OWNER_LEASE_MS;
    const mayLand = new Set(pending ? [...unsure, ...(found.clientGoogle && !found.ownerAt ? [found.clientGoogle] : [])].filter((o) => o !== me && !listedLow.includes(o)) : []);
    /**
     * The address as Google stored it: the asked-for one, or the one new address in its list that is the same Gmail
     * account written another way (dots, googlemail.com), so history and Clear match what Google keeps.
     */
    const storedAs = (actualLow: string[]) =>
      !google_ || actualLow.includes(google_) ? google_ : (actualLow.find((o) => !listedLow.includes(o) && o !== me && sameAccount(o, google_)) ?? google_);
    /** History with the address Google added for us, once it has it and it is ours. */
    const historyWith = (actualLow: string[]) => {
      const kept = storedAs(actualLow);
      return kept && !wasOwner && actualLow.includes(kept) && !history.includes(kept) ? [...history, kept].slice(-HISTORY_MAX).join(' ') : found.ownerHistory;
    };
    /**
     * The record once Google's actual list (lower case) is known, read at `readAt` (never before the PUT it follows).
     * `final`: Google answered our change for sure (a 2xx, or a refusal then a read): an owner the client added that is
     * still listed is reported as stuck, not held.
     */
    const settled = (actualLow: string[], error: SearchError | '', putAt: string | null, readAt = checked, final = false) => {
      const kept = storedAs(actualLow);
      const stays = (o: string) => actualLow.includes(o) || mayLand.has(o);
      return record(error, {
        clientGoogle: kept,
        clientWasOwner: wasOwner,
        ownerAt: kept && actualLow.includes(kept) ? confirmedAt : null,
        ownerUnsure: remove.filter((o) => stays(o) && !(final && extras.has(o))).join(' '),
        ownerHistory: historyWith(actualLow),
        ownerPutAt: putAt,
        ownerReadAt: readAt,
        ownerStuck: [...new Set([...stuck, ...(final ? remove.filter((o) => extras.has(o)) : [])])].filter((o) => actualLow.includes(o)).join(' '),
      });
    };
    /** Now, on the action's clock: after the PUT, so a read then counts as after it. */
    const later = () => new Date(now.getTime() + (Date.now() - startedMs)).toISOString();

    if (!changed) {
      // Google already has it: only the board's record changes, on the version read.
      try {
        return (await saveOwner(db, settled(listedLow, '', found.ownerPutAt), version)) === 1 ? null : 'search_changed';
      } catch (err) {
        console.error('[search] owners not saved', err instanceof Error ? err.name : 'error');
        return 'search_failed';
      }
    }
    if (!lower(want).includes(me)) return 'search_failed';
    // The intent first, on the version read: the asked-for address unconfirmed, every address of ours not wanted
    // unsure, and history with the one we add. So if Google takes the change and the board's save after it fails,
    // Check again or Clear still knows what is ours. Not saved: nothing is sent to Google.
    // The history isn't added to before Google takes it; the PUT's time is recorded, so a release waits for a read after it.
    // The PUT's time is when it goes out (the reads before it took a while), not when the action began.
    const sentAt = later();
    const intent = record('', {
      clientGoogle: google_,
      clientWasOwner: wasOwner,
      ownerAt: google_ === found.clientGoogle ? found.ownerAt : null,
      ownerUnsure: remove.join(' '),
      ownerHistory: found.ownerHistory,
      ownerPutAt: sentAt,
      ownerReadAt: found.ownerReadAt,
    });
    try {
      if ((await saveOwner(db, intent, version)) !== 1) return 'search_changed';
    } catch (err) {
      console.error('[search] owners intent not saved', err instanceof Error ? err.name : 'error');
      return 'search_failed';
    }
    let next: SiteSearch;
    let result: SearchError | null = null;
    try {
      const put = (owners: string[]) => google(account, 'PUT', url, 'owners', { site: { type: 'INET_DOMAIN', identifier: found.property }, owners }, fetchImpl) as Promise<{ owners?: unknown } | null>;
      // Without the owners the client added, for when Google definitively refuses to drop one of them (a 400).
      const wantOurs = [...listed.filter((o) => !remove.includes(o.toLowerCase()) || extras.has(o.toLowerCase())), ...(google_ && !listedLow.includes(google_) ? [google_] : [])];
      let reply: { owners?: unknown } | null;
      let sent = want;
      try {
        reply = await put(want);
      } catch (e) {
        if (!(e instanceof GoogleError && e.status === 400) || wantOurs.length === want.length) throw e;
        console.error('[search] owners change refused; trying again without the owners the client added');
        reply = await put(wantOurs);
        sent = wantOurs;
      }
      // What Google says it has now, if its answer lists the owners (with us); else what we sent.
      const told = Array.isArray(reply?.owners) && reply.owners.every((o) => typeof o === 'string') && lower(reply.owners as string[]).includes(me) ? lower(reply.owners as string[]) : lower(sent);
      next = settled(told, '', sentAt, later(), true);
    } catch (e) {
      result = asError(e);
      console.error('[search] owners change failed', e instanceof GoogleError ? e.status : 'error');
      // The PUT may still have reached Google (a timeout, a 5xx): ask again what it has, and record that.
      let actual: OwnersRead | null = null;
      try {
        actual = await readOwners(account, url, fetchImpl);
      } catch {
        actual = null;
      }
      next = actual?.ok
        ? // Read after the PUT: what Google has is recorded. If the PUT still lands later, what it adds is the asked-for
          // address (unconfirmed, so held) and what it removes is ours already (unsure while Google lists it).
          // Never final here: if even the change without the owners the client added was refused, they weren't the
          // cause, so they stay ours (unsure, held) and are tried again. (A fallback that went through is final above.)
          settled(lower(actual.list), result, sentAt, later(), false)
        : // Can't tell: the intent stands (the asked-for address unconfirmed, ours not wanted unsure).
          { ...intent, ownerAt: null, ownerError: result };
    }
    // Saved on the intent's version.
    let lost = false;
    for (let i = 0; i < 2; i++) {
      try {
        if ((await saveOwner(db, next, version + 1)) === 1) return result;
        lost = true;
        break;
      } catch (err) {
        console.error('[search] owners known at Google, not saved here', err instanceof Error ? err.name : 'error');
      }
    }
    // The intent stands on the card with Check again. A refused PUT says so; a row changed since says that.
    return result ?? (lost ? 'search_changed' : 'search_not_saved');
  });
}

/**
 * The owner's "Forget": the client addresses dropped from the board without changing Google's owners, for when our
 * verification has lapsed. Only after an owners action was refused (search_not_ours), and under the lease it asks
 * Google once more: refused if Google still shows us its owners (use Clear), or answers anything but 403, 404 or a list
 * without us; then only once DNS shows our TXT gone (refused while it is there, or while DNS can't be asked). On the
 * owners version read; the history and baseline stay.
 */
export async function forgetSearchOwner(db: D1Database, account: ServiceAccount | null, s: SearchSite, fetchImpl: typeof fetch = fetch, now = new Date()): Promise<SearchError | null> {
  if (!account) return 'search_off';
  const first = (await readSearch(db)).get(s.key);
  if (!first) return 'search_no_record';
  if (!first.clientGoogle && !first.ownerUnsure) return null;
  return withOwners(db, first, now, async (found) => {
    if (found.ownerError !== 'search_not_ours') return 'search_forget_not_now';
    try {
      const read = await readOwners(account, `${VERIFY}/webResource/${encodeURIComponent(resourceFor(found.property))}`, fetchImpl);
      if (read.ok) return 'search_still_verified';
      if (read.why !== 'without_us') return 'search_owners_unread';
    } catch (e) {
      if (!(e instanceof GoogleError && (e.status === 403 || e.status === 404))) return asError(e);
    }
    const txt = await askTxt(found.property, fetchImpl, 4000);
    if (txt === null) return 'search_dns';
    if (txt.some((v) => v.trim() === found.token)) return 'search_still_verified';
    return (await forgetOwners(db, found, now)) === 1 ? null : 'search_changed';
  });
}

/**
 * The owner's "Release anyway", the way out when Google can't be asked for us at all (publiSH's key unset, or now another
 * service account's, while our TXT is still in DNS): the site's Search Console row goes, holding or not, so its domain
 * can be removed. Needs the owner's explicit confirm; what is left behind at Google (the client addresses, the owners
 * we added, and any users added in Search Console) is written to site_search_released. Holds the owner lease.
 */
export async function releaseSearchAnyway(db: D1Database, account: ServiceAccount | null, s: SearchSite, confirmed: boolean, fetchImpl: typeof fetch = fetch, now = new Date()): Promise<SearchError | null> {
  if (!confirmed) return 'search_release_confirm';
  const first = (await readSearch(db)).get(s.key);
  if (!first) return null;
  return withOwners(db, first, now, async (found) => {
    // Only when Google can't be asked for us: no key, or (with one) an owners action was refused and Google still won't
    // show us its owners. Otherwise Clear is the way, and nothing is released.
    let listed: string[] = [];
    let readOk = false;
    // Without a key (or a broken one), never for a site still open to search: that is for a gone or taken-down site.
    if (!account && searchOpen(s.status)) return 'search_release_not_now';
    if (account) {
      if (found.ownerError !== 'search_not_ours') return 'search_release_not_now';
      try {
        const read = await readOwners(account, `${VERIFY}/webResource/${encodeURIComponent(resourceFor(found.property))}`, fetchImpl);
        if (read.ok) return 'search_still_verified';
        if (read.why === 'unreadable') return 'search_owners_unread';
        listed = lower(read.list);
        readOk = true;
      } catch (e) {
        if (!(e instanceof GoogleError && (e.status === 403 || e.status === 404))) return asError(e);
      }
    }
    const me = account?.clientEmail.toLowerCase() ?? '';
    const base = found.property.endsWith('.lefthanddev.com') ? [me] : (found.ownerBaseline ?? []);
    // Left behind: our client addresses and history, and every owner Google listed that wasn't there before us.
    const left = [...new Set([...(found.clientGoogle ? [found.clientGoogle] : []), ...unsureOf(found), ...words(found.ownerHistory), ...words(found.ownerStuck), ...listed.filter((o) => o !== me && !base.includes(o))])];
    // One batch: the record and the release together, so a retry never writes it twice.
    await db.batch([
      siteStatement(db, 'INSERT INTO site_search_released (site, property, left_behind, owners_read, released_at) VALUES (?site, ?, ?, ?, ?)', found.site, found.property, left.join(' '), readOk ? 1 : 0, now.toISOString()),
      siteStatement(db, 'DELETE FROM site_search WHERE site = ?site AND property = ?', found.site, found.property),
    ]);
    console.log('[search] released anyway', found.site);
    return null;
  });
}

/**
 * Addresses left behind at Google by an earlier release on this property (never "an owner before" again), and whether
 * any release there couldn't read Google's owners (`blind`: then nobody but us is "before" on it).
 */
async function releasedFrom(db: D1Database, property: string): Promise<{ addresses: string[]; blind: boolean }> {
  const { results } = await db.prepare('SELECT left_behind, owners_read FROM site_search_released WHERE property = ?').bind(property).all<{ left_behind: string; owners_read: number }>();
  return { addresses: [...new Set((results ?? []).flatMap((r) => words(r.left_behind)))], blind: (results ?? []).some((r) => !r.owners_read) };
}

/** How long a "Release anyway" record is kept (it names Google addresses): two years. */
export const RELEASED_KEEP_DAYS = 730;
/** publiSH's daily job: release records older than RELEASED_KEEP_DAYS go. */
export async function purgeSearchReleased(db: D1Database, now = new Date()): Promise<number> {
  const before = new Date(now.getTime() - RELEASED_KEEP_DAYS * 86_400_000).toISOString();
  return changes(await db.prepare('DELETE FROM site_search_released WHERE released_at < ?').bind(before).run());
}

/** The same Gmail account written another way: dots in the name and googlemail.com don't matter to Google. */
function sameAccount(a: string, b: string): boolean {
  const canon = (x: string) => {
    const [name, domain] = x.toLowerCase().split('@');
    const gmail = domain === 'gmail.com' || domain === 'googlemail.com';
    return gmail ? `${name.replace(/\./g, '')}@gmail.com` : x.toLowerCase();
  };
  return canon(a) === canon(b);
}
