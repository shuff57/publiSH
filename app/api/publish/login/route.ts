import { NextResponse } from 'next/server';
import { getD1 } from '@/lib/db';
import { askSites, publishLoginEnv } from '@/lib/publish-login';
import { checkRateLimit, clientIp } from '@/lib/rate-limit';
import { site } from '@/lib/site';
import { PASSWORD_LOGIN_ENDED, passwordLoginAllowed } from '@/lib/auth/grace';
import { choiceAllowed, loginSiteOrigins, readProvisioned } from '@/lib/publish-login-sites';

// publiSH's one login page, the PASSWORD step (showcase Worker only; "Log in with LeftHandDev" is
// ./start and ./callback): POST { email, password } → the sites those details sign in to, each with the
// link that finishes signing in (lib/publish-login.ts). The same answer for an unknown email and a wrong
// password. 10 tries per 15 minutes per visitor. Never logs the body. Ends with the grace period (403,
// lib/auth/grace.ts).
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'cache-control': 'no-store' } });
const WRONG = 'That email and password don’t match a site we host. Check them and try again.';

export async function POST(req: Request) {
  if (!site().showcase) return json({ success: false, error: 'Not found' }, 404);
  if (!passwordLoginAllowed()) return json({ success: false, error: PASSWORD_LOGIN_ENDED }, 403);
  const origin = req.headers.get('origin');
  if (!origin || new URL(origin).host !== new URL(req.url).host) return json({ success: false, error: 'Not allowed' }, 403);
  let body: { email?: unknown; password?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ success: false, error: WRONG }, 400);
  }
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (!email || email.length > 254 || !password || password.length > 128) return json({ success: false, error: WRONG }, 400);
  const ip = clientIp(req);
  if (!ip) return json({ success: false, error: 'We couldn’t sign you in. Try again.' }, 400);
  if (!(await checkRateLimit(getD1(), 'publishLogin', ip)).allowed) {
    return json({ success: false, error: 'Too many tries. Wait 15 minutes and try again.' }, 429);
  }
  const answer = await askSites(email, password, ip);
  // Only links to the sites publiSH hands off to (lib/publish-login-sites.ts choiceAllowed), checked here.
  if (answer.ok) {
    const origins = loginSiteOrigins(publishLoginEnv(), await readProvisioned(getD1()));
    const sites = answer.sites.map(({ name, url }) => ({ name, url })).filter((c) => choiceAllowed(c.url, origins));
    if (sites.length) return json({ success: true, data: { sites } });
    return json({ success: false, error: 'Signing in from here isn’t working right now. Sign in on your own site’s address instead.' }, 503);
  }
  if (answer.throttled) return json({ success: false, error: 'Too many tries. Wait 15 minutes and try again.' }, 429);
  if (answer.unavailable) return json({ success: false, error: 'Signing in from here isn’t working right now. Sign in on your own site’s address instead.' }, 503);
  return json({ success: false, error: WRONG }, 401);
}
