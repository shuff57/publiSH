import { getD1 } from '@/lib/db';
import { cloudflareCallbackCookie, CLOUDFLARE_DOMAIN_CALLBACK, domainOAuthCookie, isDomainOAuthNonce, stageDomainOAuthCallback } from '@/lib/shop-domain-cloudflare-oauth';
import { expired, headers, liveCloudflareBroker } from '../http';

/**
 * Every refused return moves here, so no authorization code stays in the address bar for someone to copy and send on.
 * The fragment of its own matters: a browser carries the old fragment across a redirect whose target has none.
 */
const ended = () => new Response(null, { status: 303, headers: { ...headers, location: `${CLOUDFLARE_DOMAIN_CALLBACK}?ended=1#ended` } });

export async function GET(req: Request) {
  const url = new URL(req.url);
  if (!liveCloudflareBroker(url)) return new Response(null, { status: 404, headers });
  if (url.search === '?ended=1') return expired();
  const state = url.searchParams.get('state');
  const code = url.searchParams.has('error') ? '' : url.searchParams.get('code');
  if (!isDomainOAuthNonce(state) || code === null || code.length > 4096) return ended();
  const cookie = cloudflareCallbackCookie(state);
  try {
    const shop = await stageDomainOAuthCallback(getD1(), state, code, domainOAuthCookie(req, cookie));
    return shop ? new Response(null, { status: 303, headers: { ...headers, location: shop.href,
      'set-cookie': `${cookie}=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Lax`,
    } }) : ended();
  } catch {
    return ended();
  }
}
