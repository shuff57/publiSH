import { readDomain, removeDomain, type CfConfig } from './custom-domains';
import { forgetRankingsDomain } from './marketing';
import { releaseSearch, searchHoldsDomain } from './search-console';

/** The board and the shop apply the same Search Console protections before disconnecting a domain. */
export async function releaseDomain(db: D1Database, site: string, cf: CfConfig, remove = () => removeDomain(db, cf, site)): Promise<string | null> {
  const domain = await readDomain(db, site);
  const hostname = domain?.hostname;
  if (hostname && await searchHoldsDomain(db, site, hostname)) return 'domain_search_owner';
  const error = await remove();
  if (error || !hostname) return error;
  await forgetRankingsDomain(db, site, hostname).catch((e) => console.error('[domains] rankings domain not cleared', (e as Error)?.name));
  const released = await releaseSearch(db, site, hostname).catch((e) => {
    console.error('[domains] Search Console cleanup failed', (e as Error)?.name);
    return false;
  });
  return released ? null : 'domain_search_left';
}
