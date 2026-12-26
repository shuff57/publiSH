import { getCloudflareContext } from '@opennextjs/cloudflare';
import { siteContactScope } from '@/lib/publish-login-sites';

/** Read the test marker at request time, not in the shared client build. */
export function testScopeActive(): boolean {
  let env: { PUBLISH_LOGIN_SITES?: unknown } = {};
  try { env = getCloudflareContext().env as unknown as typeof env; } catch {}
  return siteContactScope(env, process.env).active;
}
