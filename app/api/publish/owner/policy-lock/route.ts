import { reportRuntimeEnv } from '@/lib/report-runtime';
import { resolveSiteKey } from '@/lib/sites';
import { currentOwner, sameOrigin } from '@/lib/publish-owner';
import { ownerSiteRows } from '@/lib/publish-owner-sites';
import { askSite, ASK_WHY } from '@/lib/policy-lock';
import { reportMaster } from '@/lib/report-client';
import { isBusinessKind } from '@/lib/privacy-kinds';
import { site } from '@/lib/site';
import { publishLoginEnv } from '@/lib/publish-login';
import { siteContactScope } from '@/lib/publish-login-sites';

// The owner board's Policies tab (publiSH's /admin/policies, components/owner/PolicyLocksBoard.tsx): form POST
// { site, kind } where kind is a pack, or empty to lift the lock. Needs the owner session. publiSH asks the site
// itself over a signed call (lib/policy-lock.ts); the site is the one that stores the lock.
const back = (origin: string, key: string, query: string) =>
  new Response(null, { status: 303, headers: { location: `${origin}/admin/policies?site=${encodeURIComponent(key)}&${query}#pl-${encodeURIComponent(key)}`, 'cache-control': 'no-store' } });

export async function POST(req: Request) {
  if (!site().showcase) return new Response('Not found', { status: 404 });
  if (!sameOrigin(req)) return new Response('Not allowed', { status: 403 });
  const origin = new URL(req.url).origin;
  const owner = await currentOwner(req.headers.get('cookie'));
  if (!owner) return new Response(null, { status: 303, headers: { location: `${origin}/admin?error=signed_out` } });
  const form = await req.formData().catch(() => null);
  const key = resolveSiteKey(String(form?.get('site') ?? ''));
  const raw = String(form?.get('kind') ?? '');
  const row = ownerSiteRows().find((r) => r.key === key && !r.staging);
  if (!form || !row || (raw !== '' && !isBusinessKind(raw))) return new Response(null, { status: 303, headers: { location: `${origin}/admin/policies?error=failed` } });
  const base = siteContactScope(publishLoginEnv()).base(key, row.url);
  if (!base) return back(origin, key, `error=${encodeURIComponent('This site is outside the configured test scope.')}`);
  const got = await askSite(base, key, { op: 'lock', kind: raw === '' ? null : (raw as never) }, reportMaster(reportRuntimeEnv(process.env as Record<string, unknown>)));
  if (!got.ok) return back(origin, key, `error=${encodeURIComponent((got.error ?? ASK_WHY[got.why]).slice(0, 300))}`);
  return back(origin, key, `did=${raw === '' ? 'unlocked' : got.changed === false ? 'same' : 'locked'}`);
}
