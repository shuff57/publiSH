import { currentOwner, ownerEnv, sameOrigin } from '@/lib/publish-owner';
import { boardRows, stageFromBoard } from '@/lib/publish-owner-sites';
import { addDomain, cfConfig, checkDomain, markInUse, removeDomain, type DomainError } from '@/lib/custom-domains';
import { readLedger, stageFor } from '@/lib/trials';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';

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
  const key = String(form?.get('site') ?? '');
  const action = String(form?.get('action') ?? '') as Action;
  const db = getD1();
  const row = form && ACTIONS.includes(action) ? (await boardRows(db).catch(() => [])).find((r) => r.key === key && !r.staging) : undefined;
  if (!row || !(row.provisioned || stageFromBoard(key))) return back(origin, '?error=domain_failed');
  const cf = cfConfig(ownerEnv());
  if (!cf) return back(origin, `?error=domain_off${at(key, action)}`);
  let err: DomainError | null;
  try {
    if (action === 'add') err = await addDomain(db, cf, key, String(form?.get('hostname') ?? ''));
    else if (action === 'check') err = await checkDomain(db, cf, key);
    else err = await removeDomain(db, cf, key);
    // A site that is live already takes a domain that just verified at once (the owner's decision 2).
    if (!err && action !== 'remove') await markInUse(db, key, stageFor((await readLedger(db)).get(key)));
  } catch (e) {
    console.error('[domains] failed', action, (e as { name?: string })?.name ?? 'error');
    err = 'domain_failed';
  }
  return back(origin, err ? `?error=${err}${at(key, action)}` : `?saved=${encodeURIComponent(key)}${at(key, action)}`);
}
