import { resolveSiteKey } from '@/lib/sites';
import { askSitesByLhd, loginSites, publishLoginEnv } from '@/lib/publish-login';
import { platformOwnerGroup } from '@/lib/auth/lefthanddev';
import { currentOwner, ownerEnv, sameOrigin } from '@/lib/publish-owner';
import { checkRateLimit, clientIp } from '@/lib/rate-limit';
import { getD1 } from '@/lib/db';
import { site } from '@/lib/site';
import { readProvisioned } from '@/lib/publish-login-sites';

// "Open admin" on publiSH's own /admin (showcase Worker only): form POST { site }. Needs the owner session
// (lib/publish-owner.ts), which only a verified member of the platform owner group gets. Asks that one
// hosted site, server to server with the shared secret, for a one-time pass for the owner (the same
// handoff the login page uses: lib/publish-login.ts, the site's app/api/auth/handoff), then sends the
// browser to it. Never logs an email.
const back = (origin: string, error: string) => new Response(null, { status: 303, headers: { location: `${origin}/admin?error=${error}`, 'cache-control': 'no-store' } });

export async function POST(req: Request) {
  if (!site().showcase) return new Response('Not found', { status: 404 });
  if (!sameOrigin(req)) return new Response('Not allowed', { status: 403 });
  const origin = new URL(req.url).origin;
  const owner = await currentOwner(req.headers.get('cookie'));
  if (!owner) return back(origin, 'signed_out');
  const ip = clientIp(req);
  if (!ip) return back(origin, 'open_failed');
  if (!(await checkRateLimit(getD1(), 'publishLogin', ip)).allowed) return back(origin, 'throttled');
  const key = resolveSiteKey(String((await req.formData().catch(() => null))?.get('site') ?? ''));
  const env = publishLoginEnv();
  // The built-in sites with publishLogin and the provisioned ones (lib/publish-login-sites.ts readProvisioned).
  const provisioned = await readProvisioned(getD1());
  if (!loginSites(env, provisioned).some((s) => s.key === key)) return back(origin, 'open_failed');
  const groups = [platformOwnerGroup({ PUBLISH_OWNER_GROUP: (ownerEnv().PUBLISH_OWNER_GROUP as string | undefined) || undefined })];
  const answer = await askSitesByLhd(owner.email, groups, ip, { env, only: key, provisioned });
  if (answer.ok && answer.sites.length === 1) return new Response(null, { status: 303, headers: { location: answer.sites[0].url, 'cache-control': 'no-store' } });
  return back(origin, answer.ok ? 'open_failed' : answer.throttled ? 'throttled' : answer.unavailable ? 'unavailable' : 'refused');
}
