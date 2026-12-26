import { resolveSiteKey } from './sites';
// When a site is taken down, its client loses the Google Search Console access we gave them (owner decision
// 2026-12-13, "Both, with a clean-up"; the terms say so): the Clear runs for it (lib/search-console.ts setSearchOwner
// with no address), taking off their address and every owner added since our first add. Not on a pause or a lapse,
// which can come back. Run from the board's Take down (app/api/publish/owner/trial) for that site, and from publiSH's
// daily job for every taken-down site whose owners still hold the property, so a site the billing lapse took down, or
// a Clear that failed, is tried again each night. A failure stays on the site's card (owner_error, and the warning for
// a site that isn't open to search). publiSH's Worker only. Relative imports only: run from the cron.
import { searchAccount } from './google-auth';
import { ownersHeld, purgeSearchReleased, readSearch, setSearchOwner, type SearchError } from './search-console';
import { site } from './site';

export interface TakedownEnv {
  GOOGLE_SEARCH_KEY?: string;
}

/** The Clear for taken-down sites (`only`: just that one). Quiet without the key. */
export async function clearTakenDown(db: D1Database, env: TakedownEnv, only?: string, fetchImpl: typeof fetch = fetch, now = new Date()): Promise<{ cleared: number; failed: number; reason?: string }> {
  if (!site().showcase) return { cleared: 0, failed: 0, reason: 'not publiSH' };
  const account = searchAccount(env as Record<string, unknown>);
  if (!account) return { cleared: 0, failed: 0, reason: 'GOOGLE_SEARCH_KEY not set' };
  const { results } = await db.prepare("SELECT site_key FROM hosted_sites WHERE status = 'taken_down'").all<{ site_key: string }>();
  const down = new Set((results ?? []).map((r) => resolveSiteKey(r.site_key)));
  const search = await readSearch(db);
  let cleared = 0;
  let failed = 0;
  for (const [key, row] of search) {
    // Held, or with owners Google kept before (tried again each night until they go or the owner removes them by hand).
    // (A row whose verification lapsed (Forget) can't be cleared through Google: skipped, never failing each night.)
    if (!down.has(key) || (only && key !== only) || !row.verifiedAt || (!ownersHeld(row) && !row.ownerStuck)) continue;
    // Clearing needs no address or domain: it works on the property the row is for.
    let err: SearchError | null;
    try {
      err = await setSearchOwner(db, account, { key, url: '', own: null, status: 'taken_down' }, '', fetchImpl, now);
    } catch {
      err = 'search_failed';
    }
    if (err) failed++;
    else cleared++;
  }
  return { cleared, failed };
}

/** publiSH's daily job: the Clear for taken-down sites, and old "Release anyway" records. */
export async function dailySearchCleanup(db: D1Database, env: TakedownEnv): Promise<{ cleared: number; failed: number; purged: number; reason?: string }> {
  const purged = await purgeSearchReleased(db).catch(() => 0);
  return { ...(await clearTakenDown(db, env)), purged };
}
