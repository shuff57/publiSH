// The signed request a site sends publiSH when its owner switches selling on or off (app/api/publish/selling). Signed
// with the site's own handoff value, like the domain requests (lib/shop-domain-auth.ts).
import { bufferToHex, constantTimeEqual } from './auth/hex';
import { H, hmac, SKEW_SEC } from './signed-report';
import { stableSiteKey } from './sites';

export const SELLING_PATH = '/api/publish/selling';
export const SELLING_BODY_LIMIT = 1024;
const SITE_HEADER = 'x-publish-site';

const message = (site: string, ts: string, nonce: string, body: string) => ['publiSH selling', 'POST', SELLING_PATH, site, ts, nonce, body].join('\n');

export async function signSellingRequest(key: string, site: string, body: string, now = Date.now()) {
  const id = stableSiteKey(site);
  const ts = String(Math.floor(now / 1000));
  const nonce = bufferToHex(crypto.getRandomValues(new Uint8Array(16)));
  return { [SITE_HEADER]: id, [H.ts]: ts, [H.nonce]: nonce, [H.sig]: await hmac(key, message(id, ts, nonce, body)) };
}

export function sellingCredential(req: Request, now = Date.now()) {
  const site = req.headers.get(SITE_HEADER) ?? '';
  const ts = req.headers.get(H.ts) ?? '';
  const nonce = req.headers.get(H.nonce) ?? '';
  const sig = req.headers.get(H.sig) ?? '';
  if (!/^[a-z0-9-]{1,63}$/.test(site) || site !== stableSiteKey(site) || !/^\d{9,12}$/.test(ts) || Math.abs(Math.floor(now / 1000) - Number(ts)) > SKEW_SEC ||
      !/^[a-f0-9]{32}$/.test(nonce) || !/^[a-f0-9]{64}$/.test(sig)) return null;
  return { site, ts, nonce, sig };
}

export async function verifySellingRequest(key: string, c: NonNullable<ReturnType<typeof sellingCredential>>, body: string) {
  return constantTimeEqual(c.sig, await hmac(key, message(c.site, c.ts, c.nonce, body)));
}
