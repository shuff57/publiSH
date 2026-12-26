// `--site <key>` for the admin scripts: that site's staging database on workers.dev, named by
// scripts/new-site.mjs (<key>-staging, wrangler env <key>-staging). 4U3D keeps --staging/--remote.

/**
 * 4U3D's D1 databases keep their Cloudflare names: the site key became 4u3d on 2026-12-21, but a D1 database can't be
 * renamed in place. Stage 2 of the rename makes new ones and changes these two names (and only these).
 */
export const D1_PROD_NAME = '3d4u';
export const D1_STAGING_NAME = '3d4u-staging';

/** 4U3D under its current key or its old one (lib/sites.ts previousKeys). */
export const is4u3d = (key: string | undefined) => key === '4u3d' || key === '3d4u';

export function siteTarget(argv: string[]): string[] | null {
  const i = argv.indexOf('--site');
  if (i === -1) return null;
  const key = argv[i + 1];
  if (is4u3d(key)) return [D1_STAGING_NAME, '--remote', '--env', 'staging'];
  if (!key || !/^[a-z][a-z0-9-]{1,30}[a-z0-9]$/.test(key)) throw new Error('--site needs a site key, e.g. --site example');
  return [`${key}-staging`, '--remote', '--env', `${key}-staging`];
}
