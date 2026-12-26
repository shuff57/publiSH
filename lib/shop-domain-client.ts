import { usableMaster } from './handoff-secret';
import { siteContactScope } from './publish-login-sites';
import { publishLoginEnv } from './publish-login';
import { isRuntimeSite, site } from './site';
import { SHOP_DOMAIN_PATH, signDomainRequest } from './shop-domain-auth';

export function shopDomainAvailable(env = publishLoginEnv()) {
  const s = site();
  return !s.showcase && !s.publicDomain && !siteContactScope(env).active && (isRuntimeSite() || Boolean(s.stageFromBoard));
}

export async function requestShopDomain(body: string, env = publishLoginEnv()) {
  const key = env.PUBLISH_HANDOFF_SECRET;
  if (!usableMaster(key) || !/^[a-f0-9]{64}$/.test(key)) {
    return Response.json({ view: { enabled: false } });
  }
  // Workers has no redirect: 'error'. A redirect is refused here instead of being passed to the browser.
  const res = await fetch(`https://publish.lefthanddev.com${SHOP_DOMAIN_PATH}`, {
    method: 'POST', body, redirect: 'manual', cache: 'no-store',
    headers: { 'content-type': 'application/json', ...await signDomainRequest(key, site().key, body) },
    signal: AbortSignal.timeout(25_000),
  });
  if (res.status >= 300 && res.status < 400) throw new Error('Unexpected redirect');
  return res;
}
