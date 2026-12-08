// The rows on publiSH's own /admin (lib/publish-owner.ts): every hosted site in lib/sites.ts, live and
// staging. A live site with `publishLogin` opens its admin through the owner handoff (the platform owner
// group, app/api/publish/owner/open); a staging copy has no handoff secret, so its row is a plain link to
// its /admin, where its own LeftHandDev sign-in takes over. Kept out of lib/sites.ts on purpose.
import { SITES, type SiteKey } from '@/lib/sites';

export interface OwnerSiteRow {
  key: string;
  name: string;
  url: string;
  /** 'handoff': "Open admin" posts to /api/publish/owner/open. 'link': a plain link to url + /admin. */
  open: 'handoff' | 'link';
  staging: boolean;
}

/** The wrangler env and workers.dev address of a site's staging copy (scripts/deploy-staging.sh). */
export const stagingEnv = (key: string) => (key === '3d4u' ? 'staging' : `${key}-staging`);
export const stagingUrl = (key: string) => `https://${key === '3d4u' ? '4u3d-staging' : `${key}-staging`}.your-account.workers.dev`;

export function ownerSiteRows(): OwnerSiteRow[] {
  const rows: OwnerSiteRow[] = [];
  for (const key of Object.keys(SITES) as SiteKey[]) {
    const s = SITES[key] as (typeof SITES)[SiteKey] & { showcase?: boolean; publishLogin?: boolean };
    if (s.showcase) continue;
    const live = s.legal.siteUrl.replace(/\/$/, '');
    const staging = stagingUrl(key);
    // A site still on its staging address (its siteUrl is the workers.dev one) has one row.
    if (live !== staging) rows.push({ key, name: s.name, url: live, open: s.publishLogin ? 'handoff' : 'link', staging: false });
    rows.push({ key, name: `${s.name} staging`, url: staging, open: 'link', staging: true });
  }
  return rows;
}

export type Reach = 'up' | 'down' | 'unknown';

/**
 * A cheap look at whether each row answers (its home page, 2.5 seconds). A Worker fetching another
 * workers.dev Worker can fail for platform reasons, so anything but an answer is 'unknown', never 'down'
 * unless the site itself answered with a server error.
 */
export async function reachability(rows: OwnerSiteRow[], fetchImpl: typeof fetch = fetch): Promise<Reach[]> {
  const out = await Promise.allSettled(
    rows.map((r) => fetchImpl(`${r.url}/`, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(2500) }))
  );
  return out.map((o) => (o.status === 'fulfilled' ? (o.value.status >= 500 ? 'down' : 'up') : 'unknown'));
}
