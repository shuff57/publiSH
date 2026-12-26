import { releaseDomain } from '@/lib/domain-release';
import { withDomainLock } from '@/lib/shop-domain-lock';
import { siteStatement } from '@/lib/site-key-db';
import { resolveSiteKey } from '@/lib/sites';
import { currentOwner, ownerEnv, sameOrigin } from '@/lib/publish-owner';
import { boardRows, stageFromBoard } from '@/lib/publish-owner-sites';
import { addDomain, cfConfig, checkDomain, markInUse, type DomainError } from '@/lib/custom-domains';
import { readLedger, stageFor } from '@/lib/trials';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { readDomainInput } from '@/lib/site-domain';
import { publishLoginEnv } from '@/lib/publish-login';
import { siteContactScope } from '@/lib/publish-login-sites';

// The "Own domain" fold on publiSH's own /admin (showcase Worker only): form POST { site, action, hostname }. Needs the
// owner session. add: makes the Cloudflare custom hostname and keeps the records it returns; check: asks Cloudflare
// again; remove: takes it off Cloudflare, then off the board (lib/custom-domains.ts). Only a site whose stage comes
// from the board can have one: only those sites serve a client domain (docs/custom-domains-design.md).
const ACTIONS = ['add', 'check', 'remove'] as const;
type Action = (typeof ACTIONS)[number];
const back = (origin: string, query: string) => new Response(null, { status: 303, headers: { location: `${origin}/admin${query}`, 'cache-control': 'no-store' } });
// The site and the button come back with every answer, so the card says what happened and opens its Own domain.
const at = (key: string, action: Action) => `&site=${encodeURIComponent(key)}&did=domain_${action}#site-${encodeURIComponent(key)}`;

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
  if (!row || !(row.provisioned || stageFromBoard(key))) return back(origin, '?error=domain_failed');
  if (siteContactScope(publishLoginEnv()).active) return back(origin, `?error=domain_scoped${at(key, action)}`);
  const cf = cfConfig(ownerEnv());
  if (!cf) return back(origin, `?error=domain_off${at(key, action)}`);
  let err: string | null;
  try {
    const result = await withDomainLock(db, key, async () => {
      let error: DomainError | string | null;
      if (action === 'add') {
        const pending = await siteStatement(db, 'SELECT site FROM shop_domain_setup WHERE site = ?site', key).first();
        if (pending) return { error: 'domain_has' };
        const read = readDomainInput(form?.get('hostname'));
        error = 'host' in read ? await addDomain(db, cf, key, read.host) : read.refused;
      } else if (action === 'check') {
        error = await checkDomain(db, cf, key);
      } else {
        error = await releaseDomain(db, key, cf);
        if (!error || error === 'domain_search_left') await siteStatement(db, 'DELETE FROM shop_domain_setup WHERE site = ?site', key).run();
      }
      if (!error && action !== 'remove') await markInUse(db, key, stageFor((await readLedger(db)).get(key)));
      return { error };
    });
    err = result ? result.error : 'domain_failed';
  } catch (e) {
    console.error('[domains] failed', action, (e as { name?: string })?.name ?? 'error');
    err = 'domain_failed';
  }
  return back(origin, err ? `?error=${err}${at(key, action)}` : `?saved=${encodeURIComponent(key)}${at(key, action)}`);
}
