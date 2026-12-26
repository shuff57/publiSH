import { bufferToHex, constantTimeEqual } from './auth/hex';
import { isClientHostname } from './custom-domains';
import { siteHandoffSecret } from './handoff-secret';
import { hmac } from './signed-report';
import type { SiteDomainInfo } from './site-domain';

export const SHOP_DOMAIN_PROBE_PATH = '/.well-known/publish-domain-ready';
const HEADER = 'x-publish-domain-ready';
const message = (host: string, nonce: string) => `publiSH public shop route\n${host}\n${nonce}`;

/** Only a shop already authorized to serve this host can attest that the request reached it. */
export async function answerDomainProbe(request: Request, info: SiteDomainInfo, key: unknown): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== SHOP_DOMAIN_PROBE_PATH) return null;
  const nonce = url.searchParams.get('nonce') ?? '';
  const authorized = url.host === info.serving || (info.serveWaiting && url.host === (info.domain ?? info.waiting));
  if (request.method !== 'GET' || url.protocol !== 'https:' || !authorized ||
      typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key) || !/^[a-f0-9]{32}$/.test(nonce)) {
    return new Response(null, { status: 404, headers: { 'cache-control': 'no-store' } });
  }
  return new Response(null, { status: 204, headers: {
    [HEADER]: await hmac(key, message(url.host, nonce)), 'cache-control': 'no-store',
  } });
}

/** From publish-demo, through the public HTTPS address and the existing SaaS forwarder. */
export async function publicShopRouteWorks(host: string, site: string, master: string, fetcher: typeof fetch): Promise<boolean> {
  if (!isClientHostname(host)) return false;
  const nonce = bufferToHex(crypto.getRandomValues(new Uint8Array(16)));
  try {
    // The public-fetch-only Worker flag applies. Send no credentials, and never follow an external redirect.
    const res = await fetcher(`https://${host}${SHOP_DOMAIN_PROBE_PATH}?nonce=${nonce}`, { redirect: 'manual', signal: AbortSignal.timeout(5000) });
    return res.status === 204 && constantTimeEqual(
      res.headers.get(HEADER) ?? '', await hmac(await siteHandoffSecret(master, site), message(host, nonce)),
    );
  } catch {
    return false;
  }
}
