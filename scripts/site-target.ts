// `--site <key>` for the admin scripts: that site's staging database on workers.dev, named by
// scripts/new-site.mjs (<key>-staging, wrangler env <key>-staging). 3D4U keeps --staging/--remote.
export function siteTarget(argv: string[]): string[] | null {
  const i = argv.indexOf('--site');
  if (i === -1) return null;
  const key = argv[i + 1];
  if (key === '3d4u') return ['3d4u-staging', '--remote', '--env', 'staging'];
  if (!key || !/^[a-z][a-z0-9-]{1,30}[a-z0-9]$/.test(key)) throw new Error('--site needs a site key, e.g. --site example');
  return [`${key}-staging`, '--remote', '--env', `${key}-staging`];
}
