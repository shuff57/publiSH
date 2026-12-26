import { readCapped } from '@/lib/body-size';
import { getD1 } from '@/lib/db';
import { cloudflareCallbackCookie, CLOUDFLARE_DOMAIN_TTL, domainOAuthReturn, isDomainOAuthNonce, launchDomainOAuth } from '@/lib/shop-domain-cloudflare-oauth';
import { attribute, expired, headers, liveCloudflareBroker, page } from '../http';

/** The shop's Domain page posts here. There is deliberately no GET: a link would let anyone else do the approving. */
export async function POST(req: Request) {
  const config = liveCloudflareBroker(new URL(req.url));
  if (!config) return new Response(null, { status: 404, headers });
  const origin = req.headers.get('origin');
  const body = await readCapped(req, 256);
  const ticket = body.ok ? new URLSearchParams(body.text).get('ticket') : null;
  if (!isDomainOAuthNonce(ticket)) return expired();
  try {
    const launch = origin ? await launchDomainOAuth(getD1(), config, ticket, origin) : null;
    if (!launch) return expired(await domainOAuthReturn(getD1(), ticket));
    // A page, not a redirect: browsers apply the shop page's form-action to every redirect that follows its form post,
    // and only this origin is listed there. The refresh is a new navigation.
    const next = attribute(launch.url.href);
    return page('Continuing to Cloudflare', `<meta http-equiv="refresh" content="0;url=${next}">`, `<p><a href="${next}">Continue to Cloudflare</a></p>`, 200,
      { 'set-cookie': `${cloudflareCallbackCookie(launch.state)}=${launch.nonce}; Max-Age=${CLOUDFLARE_DOMAIN_TTL}; Path=/; Secure; HttpOnly; SameSite=Lax` });
  } catch {
    return expired();
  }
}
