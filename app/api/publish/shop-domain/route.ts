import { readCapped } from '@/lib/body-size';
import { cfConfig } from '@/lib/custom-domains';
import { getD1 } from '@/lib/db';
import { releaseDomain } from '@/lib/domain-release';
import { siteHandoffSecret, usableMaster } from '@/lib/handoff-secret';
import { publishLoginEnv } from '@/lib/publish-login';
import { siteContactScope } from '@/lib/publish-login-sites';
import { ownerEnv } from '@/lib/publish-owner';
import { boardRows, stageFromBoard } from '@/lib/publish-owner-sites';
import { shopDomain, type DomainInput } from '@/lib/shop-domain-setup';
import { domainCredential, DOMAIN_BODY_LIMIT, verifyDomainRequest } from '@/lib/shop-domain-auth';
import { site } from '@/lib/site';
import { shopDomainAddress } from '@/lib/shop-domain-dns';
import { isDomainOAuthNonce } from '@/lib/shop-domain-cloudflare-oauth';
import { resolveSiteKey, SITES, type SiteKey } from '@/lib/sites';

const reply = (body: object, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'private, no-store' } });

function inputFrom(text: string, returnOrigin: string): DomainInput | null {
  try {
    const { action, hostname, confirmed, browserBinding, state, origin, cleanupId } = JSON.parse(text);
    switch (action) {
      case 'start': {
        if (typeof hostname !== 'string') return null;
        const value = shopDomainAddress(hostname);
        return value ? { action, ...value } : null;
      }
      case 'remove': return confirmed === true ? { action } : null;
      case 'cloudflare_start': return isDomainOAuthNonce(browserBinding) && origin === returnOrigin ? { action, browserBinding, returnOrigin } : null;
      case 'cloudflare_finish': return isDomainOAuthNonce(browserBinding) && isDomainOAuthNonce(state) ? { action, browserBinding, state } : null;
      case 'cloudflare_dismiss': return typeof cleanupId === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(cleanupId)
        ? { action, cleanupId } : null;
      case 'status': case 'check': case 'connect-options': case 'connect': return { action };
      default: return null;
    }
  } catch {
    return null;
  }
}

export async function POST(req: Request) {
  const login = publishLoginEnv();
  const env = ownerEnv();
  if (!site().showcase || env.SHOP_ENV === 'staging' || siteContactScope(login).active || new URL(req.url).search) return reply({}, 404);
  const credential = domainCredential(req);
  const master = login.PUBLISH_HANDOFF_SECRET;
  if (!credential || !usableMaster(master)) return reply({}, 401);
  const body = await readCapped(req, DOMAIN_BODY_LIMIT);
  if (!body.ok) return reply({ error: 'The domain request is too large or could not be read.' }, body.why === 'too_big' ? 413 : 400);
  const key = resolveSiteKey(credential.site);
  if (!await verifyDomainRequest(await siteHandoffSecret(master, key), credential, body.text)) return reply({}, 401);
  const db = getD1();
  const row = (await boardRows(db)).find((r) => r.key === key && !r.staging);
  const fixed = (SITES as Partial<Record<SiteKey, { publicDomain?: string }>>)[key as SiteKey]?.publicDomain;
  if (!row || fixed || !(row.provisioned || stageFromBoard(key))) return reply({}, 403);
  const input = inputFrom(body.text, new URL(row.url).origin);
  if (!input) return reply({ error: 'Check the domain name and try again, such as www.example.com.' }, 400);
  const now = Math.floor(Date.now() / 1000);
  await db.prepare('DELETE FROM shop_domain_requests WHERE seen_at < ?').bind(now - 3600).run();
  const claim = await db.prepare(`INSERT OR IGNORE INTO shop_domain_requests (nonce, site, seen_at)
    SELECT ?, ?, ? WHERE (SELECT count(*) FROM shop_domain_requests WHERE site = ?) < 180`).bind(credential.nonce, key, now, key).run();
  if (!claim.meta.changes) return reply({ error: 'Too many domain checks. Wait a little and try again.' }, 429);
  const cf = cfConfig(env);
  return reply(await shopDomain({ db, env, master, site: key, release: (remove) => releaseDomain(db, key, cf!, remove) }, input));
}
