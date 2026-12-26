import { resolveSiteKey } from '@/lib/sites';
import { currentOwner, ownerEnv, sameOrigin } from '@/lib/publish-owner';
import { boardRows, stageFromBoard } from '@/lib/publish-owner-sites';
import { readDomains } from '@/lib/custom-domains';
import { readLedger } from '@/lib/trials';
import { searchAccount } from '@/lib/google-auth';
import { advanceSearch, forgetSearchOwner, recheckSearchOwner, releaseSearchAnyway, setSearchOwner, startSearch, type SearchError } from '@/lib/search-console';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { publishLoginEnv } from '@/lib/publish-login';
import { siteContactScope } from '@/lib/publish-login-sites';

// The Google Search Console block in the "Own domain" fold on publiSH's own /admin (showcase Worker only): form POST
// { site, action }. Needs the owner session. start: ask Google for the site's TXT record (lib/search-console.ts step 1);
// check: look the TXT up in DNS and take the steps that are left (verify, add the property, submit the sitemap);
// owner: the client's Google address added to the verified domain's owners ("" takes it out), so they see it in theirs;
// recheck: "Check again" for an address whose change at Google couldn't be confirmed; forget: "Forget (we no longer
// verify this)", the client addresses dropped from the board once our verification lapsed; release: "Release anyway",
// the row dropped with the owner's confirm when Google can't be asked for us at all (lib/search-console.ts).
// Only for a site whose stage is the board's, like its domain and mailbox. In the showcase gate's OWNER_POSTS.
const ACTIONS = ['start', 'check', 'owner', 'recheck', 'forget', 'release'] as const;
type Action = (typeof ACTIONS)[number];
const back = (origin: string, query: string) => new Response(null, { status: 303, headers: { location: `${origin}/admin${query}`, 'cache-control': 'no-store' } });
const at = (key: string, action: Action) => `&site=${encodeURIComponent(key)}&did=search_${action}#site-${encodeURIComponent(key)}`;

export async function POST(req: Request) {
  if (!site().showcase) return new Response('Not found', { status: 404 });
  if (!sameOrigin(req)) return new Response('Not allowed', { status: 403 });
  const origin = new URL(req.url).origin;
  const owner = await currentOwner(req.headers.get('cookie'));
  if (!owner) return back(origin, '?error=signed_out');
  const form = await req.formData().catch(() => null);
  const key = resolveSiteKey(String(form?.get('site') ?? ''));
  const action = String(form?.get('action') ?? '') as Action;
  const db = getD1();
  const row = form && ACTIONS.includes(action) ? (await boardRows(db).catch(() => [])).find((r) => r.key === key && !r.staging) : undefined;
  if (!row || !(row.provisioned || stageFromBoard(key))) return back(origin, '?error=search_failed');
  if (siteContactScope(publishLoginEnv()).active) return back(origin, `?error=search_scoped${at(key, action)}`);
  let err: SearchError | null;
  try {
    const [ledger, domains] = await Promise.all([readLedger(db), readDomains(db)]);
    const d = domains.get(key);
    const s = { key, url: row.url, own: d ? { hostname: d.hostname, inUseAt: d.inUseAt } : null, status: ledger.get(key)?.status ?? 'preview' };
    const account = searchAccount(ownerEnv());
    err =
      action === 'start'
        ? await startSearch(db, account, s)
        : action === 'check'
          ? await advanceSearch(db, account, s)
          : action === 'owner'
            ? await setSearchOwner(db, account, s, String(form?.get('google') ?? '').slice(0, 320))
            : action === 'recheck'
              ? // Check again: Google's list read again, and the recorded address settled from it (always asks Google).
                await recheckSearchOwner(db, account, s)
              : action === 'forget'
                ? await forgetSearchOwner(db, account, s)
                : await releaseSearchAnyway(db, account, s, form?.get('confirm') === 'yes');
  } catch (e) {
    console.error('[search] failed', action, (e as { name?: string })?.name ?? 'error');
    err = 'search_failed';
  }
  return back(origin, err ? `?error=${err}${at(key, action)}` : `?saved=${encodeURIComponent(key)}${at(key, action)}`);
}
