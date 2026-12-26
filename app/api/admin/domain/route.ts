import { requireAdmin } from '@/lib/auth/guards';
import { readCapped } from '@/lib/body-size';
import { isSessionOrigin } from '@/lib/same-origin';
import { DOMAIN_BODY_LIMIT } from '@/lib/shop-domain-auth';
import { requestShopDomain, shopDomainAvailable } from '@/lib/shop-domain-client';
import { CLOUDFLARE_DOMAIN_COOKIE, CLOUDFLARE_DOMAIN_TTL, domainBrowserBinding, domainOAuthCookie, domainOAuthNonce, isDomainOAuthNonce } from '@/lib/shop-domain-cloudflare-oauth';
import type { DomainReply } from '@/lib/shop-domain-types';

const headers = { 'cache-control': 'private, no-store', 'content-type': 'application/json' };
const fail = (error: string, status: number) => Response.json({ error }, { status, headers });

export async function POST(req: Request) {
  const admin = await requireAdmin();
  if (!admin.ok) return admin.res;
  if (!shopDomainAvailable()) return fail('Domain settings are unavailable here.', 404);
  if (!isSessionOrigin(req)) return fail('Open Domain from your shop admin and try again.', 403);
  const body = await readCapped(req, DOMAIN_BODY_LIMIT);
  if (!body.ok) return fail('The domain request is too large or could not be read.', body.why === 'too_big' ? 413 : 400);
  let request: Record<string, unknown>;
  try {
    request = JSON.parse(body.text);
    if (!request || typeof request !== 'object' || Array.isArray(request)) throw new Error();
  } catch {
    return fail('Check the domain request and try again.', 400);
  }
  const { action, hostname, confirmed, state, cleanupId } = request;
  try {
    const cookie = domainOAuthCookie(req, CLOUDFLARE_DOMAIN_COOKIE);
    const nonce = action === 'cloudflare_start' ? domainOAuthNonce() : cookie;
    let input: object = { action, hostname, confirmed, cleanupId };
    if (action === 'cloudflare_start' || action === 'cloudflare_finish') {
      if (!isDomainOAuthNonce(nonce) || (action === 'cloudflare_finish' && !isDomainOAuthNonce(state))) {
        return fail('This Cloudflare sign-in expired. Try again or follow the steps on your Domain page.', 400);
      }
      const browserBinding = await domainBrowserBinding(nonce, admin.session.user.id);
      input = action === 'cloudflare_start' ? { action, browserBinding, origin: new URL(req.url).origin } : { action, browserBinding, state };
    }
    const upstream = await requestShopDomain(JSON.stringify(input));
    if (upstream.status === 401 || upstream.status === 403) return fail('This shop is not set up to manage its domain yet. Contact publiSH.', 503);
    if (upstream.status >= 500) return fail('The domain service is unavailable. Try again in a moment.', 503);
    const response = new Response(upstream.body, { status: upstream.status, headers });
    if (action === 'cloudflare_start' && upstream.ok && ((await response.clone().json()) as DomainReply).cloudflareAuthorization) {
      response.headers.set('set-cookie', `${CLOUDFLARE_DOMAIN_COOKIE}=${nonce}; Max-Age=${CLOUDFLARE_DOMAIN_TTL}; Path=/; Secure; HttpOnly; SameSite=Lax`);
    }
    return response;
  } catch {
    return fail('The domain service did not answer. Check the status before trying again.', 503);
  }
}
