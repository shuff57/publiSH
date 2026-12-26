import { getD1 } from '@/lib/db';
import { LoginFailed, clearStateCookie, finishLogin, publishLhdConfig, readLoginIntent } from '@/lib/publish-lhd';
import { isPlatformOwner, ownerSecret, ownerSessionCookie } from '@/lib/publish-owner';
import { askSitesByLhd, publishLoginEnv } from '@/lib/publish-login';
import { checkRateLimit, clientIp } from '@/lib/rate-limit';
import { site } from '@/lib/site';
import { choicesCookie, choicesFit } from '@/lib/publish-login-sites';

// The way back from LeftHandDev for publiSH's one login page (showcase Worker only). The browser's `state`
// must match its cookie, the code is traded, and the ID TOKEN IS VERIFIED (lib/publish-lhd.ts finishLogin)
// before any hosted site is asked whether that email is one of its admins (askSitesByLhd). A site that
// says yes gives a one-time pass, and the browser goes to that site's /login#handoff=<pass>; several
// sites come back to /login with their links in the #fragment (never sent to a server).
// Every answer is a redirect, and the state cookie is spent whatever happens. 10 tries per 15 minutes
// per visitor, like the password step. Never logs a token, a code or an email.
//
// A sign-in started from publiSH's own /admin (its state cookie says so: lib/publish-lhd.ts
// readLoginIntent) ends differently: no hosted site is asked; a verified member of the platform owner
// group gets the owner session (lib/publish-owner.ts) and goes to /admin, anyone else goes back to /admin
// refused, with no session.
export async function GET(req: Request) {
  if (!site().showcase) return new Response('Not found', { status: 404 });
  const origin = new URL(req.url).origin;
  const admin = readLoginIntent(req.headers.get('cookie')) === 'admin';
  const done = (location: string, session?: string, choices?: string) => {
    const headers = new Headers({ location, 'cache-control': 'no-store' });
    headers.append('set-cookie', clearStateCookie());
    if (session) headers.append('set-cookie', session);
    if (choices) headers.append('set-cookie', choices);
    return new Response(null, { status: 302, headers });
  };
  const back = (error: string) => done(`${origin}${admin ? '/admin' : '/login'}?error=${error}`);

  const ip = clientIp(req);
  if (!ip) return back('lhd_failed');
  if (!(await checkRateLimit(getD1(), 'publishLogin', ip)).allowed) return back('throttled');
  const env = publishLoginEnv();
  const cfg = publishLhdConfig(env);
  if (!cfg) return back('lhd_not_set_up');

  const q = new URL(req.url).searchParams;
  if (q.get('error')) return back('lhd_cancelled');
  let who;
  try {
    who = await finishLogin(cfg, { code: q.get('code'), state: q.get('state'), cookieHeader: req.headers.get('cookie') });
  } catch (e) {
    return back(e instanceof LoginFailed ? e.code : 'lhd_failed');
  }

  if (admin) {
    const secret = ownerSecret();
    if (!secret) return back('owner_not_set_up');
    if (!isPlatformOwner(who.groups)) return back('not_owner');
    return done(`${origin}/admin`, await ownerSessionCookie({ email: who.email, name: who.name }, secret));
  }

  const answer = await askSitesByLhd(who.email, who.groups, ip, { env });
  if (answer.ok) {
    if (answer.sites.length === 1) return done(answer.sites[0].url);
    // Several sites: the choices go to /login in a short HttpOnly cookie, and /login checks each one on the server
    // (lib/publish-login-sites.ts readChoices): no list of sites in the page, no choices from the address.
    const choices = choicesCookie(answer.sites.map(({ name, url }) => ({ name, url })));
    // Too many for one cookie (a browser would drop it without a word): say so instead of a page with no list.
    if (!choicesFit(choices)) return back('too_many_sites');
    return done(`${origin}/login?choose=1`, undefined, choices);
  }
  if (answer.throttled) return back('throttled');
  return back(answer.unavailable ? 'unavailable' : 'no_site');
}
