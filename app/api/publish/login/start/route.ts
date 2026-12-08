import { beginLogin, publishLhdConfig } from '@/lib/publish-lhd';
import { publishLoginEnv } from '@/lib/publish-login';
import { limitByIp } from '@/lib/rate-limit';
import { site } from '@/lib/site';

// "Log in with LeftHandDev" on publiSH's one login page (showcase Worker only): remembers state, nonce and
// the PKCE verifier in a short `__Host-` cookie and sends the browser to LeftHandDev. The way back is
// ./callback (lib/publish-lhd.ts). Nothing here reads a body or a password. `?for=admin` (the button on
// publiSH's own /admin, lib/publish-owner.ts) marks the sign-in in that cookie, so the way back goes to
// /admin, which still lets only the platform owner group in.
const to = (location: string, cookie?: string) => {
  const headers = new Headers({ location, 'cache-control': 'no-store' });
  if (cookie) headers.append('set-cookie', cookie);
  return new Response(null, { status: 302, headers });
};

export async function GET(req: Request) {
  if (!site().showcase) return new Response('Not found', { status: 404 });
  const url0 = new URL(req.url);
  const admin = url0.searchParams.get('for') === 'admin';
  const page = `${url0.origin}${admin ? '/admin' : '/login'}`;
  const limited = await limitByIp(req, 'authRoutes', 'plain');
  if (limited) return to(`${page}?error=throttled`);
  const cfg = publishLhdConfig(publishLoginEnv());
  if (!cfg) return to(`${page}?error=lhd_not_set_up`);
  try {
    const { url, cookie } = await beginLogin(cfg, fetch, admin ? 'admin' : null);
    return to(url, cookie);
  } catch (e) {
    console.error('[publish-login] could not start LeftHandDev sign-in', (e as Error)?.message);
    return to(`${page}?error=lhd_failed`);
  }
}
