/**
 * Writes the publish-domains forwarder's deploy config (workers/publish-domains, docs/custom-domains-design.md) OUTSIDE
 * the repo: its wrangler.toml plus one service binding per client site whose stage is the board's, so a client's own
 * domain can reach that site's Worker. Client sites stay out of the platform's files; this reads them at deploy time.
 *
 *   npx tsx scripts/forwarder-config.ts /tmp/publish-domains.toml [provisioned-site-key ...]
 *   npx wrangler deploy -c /tmp/publish-domains.toml
 *
 * Built-in sites come from lib/sites.ts (`stageFromBoard`), each with the Worker name its wrangler env gives. Sites made
 * without a build (scripts/provision-site.ts) aren't in lib/sites.ts: name them on the command line (Worker <key>-staging).
 * The config never has routes: the zone's catch-all route is set by API, and wrangler deploy would replace it.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SITES } from '../lib/sites';
import { isSafeSiteKey } from '../lib/site-config';
import { bindingName } from '../workers/publish-domains/index.js';

const ROOT = resolve(__dirname, '..');

/** The keys of the built-in sites whose stage is the board's. */
export const boardSiteKeys = (): string[] => Object.entries(SITES).filter(([, s]) => (s as { stageFromBoard?: true }).stageFromBoard).map(([k]) => k);

/** The Worker a site's wrangler env deploys as (`[env.<key>-staging]` then its `name = "…"`), or <key>-staging. */
export function workerName(rootToml: string, key: string): string {
  const env = `${key}-staging`;
  const at = rootToml.indexOf(`\n[env.${env}]\n`);
  const name = at >= 0 ? /^name = "([^"]+)"/m.exec(rootToml.slice(at + env.length + 8))?.[1] : undefined;
  return name ?? env;
}

/** The forwarder's config: its own wrangler.toml with `main` made absolute, then one [[services]] per site. */
export function forwarderConfig(baseToml: string, rootToml: string, main: string, keys: string[]): string {
  if (/^\s*routes?\s*=/m.test(baseToml) || /^\s*\[\[routes\]\]/m.test(baseToml)) throw new Error('the forwarder config must not have routes');
  const unique = [...new Set(keys)];
  for (const k of unique) if (!isSafeSiteKey(k)) throw new Error(`not a site key: ${k}`);
  const services = unique.map((k) => `\n[[services]]\nbinding = "${bindingName(k)}"\nservice = "${workerName(rootToml, k)}"\n`).join('');
  return `${baseToml.replace(/^main = ".*"$/m, `main = ${JSON.stringify(main)}`).trimEnd()}\n${services}`;
}

if (process.argv[1] && /forwarder-config\.ts$/.test(process.argv[1])) {
  const [out, ...extra] = process.argv.slice(2);
  if (!out || out.startsWith(ROOT)) {
    console.error('Usage: npx tsx scripts/forwarder-config.ts <output path outside the repo> [provisioned-site-key ...]');
    process.exit(1);
  }
  const base = readFileSync(resolve(ROOT, 'workers/publish-domains/wrangler.toml'), 'utf8');
  const root = readFileSync(resolve(ROOT, 'wrangler.toml'), 'utf8');
  writeFileSync(out, forwarderConfig(base, root, resolve(ROOT, 'workers/publish-domains/index.js'), [...boardSiteKeys(), ...extra]));
  console.log(`Wrote ${out}. Deploy with: npx wrangler deploy -c ${out}`);
}
