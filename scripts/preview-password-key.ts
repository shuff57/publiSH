/**
 * Gives a client site its own key for the owner board's "New password" (lib/preview-password.ts): the secret
 * PREVIEW_PASSWORD_KEY is derived from the board's preview password signing master. The master is read
 * from a file handed over at run time (never typed on a command line), and nothing secret is printed:
 * without --apply only a short fingerprint shows; with --apply the key goes straight into
 * `wrangler secret put PREVIEW_PASSWORD_KEY --env <key>-staging` on its standard input.
 *
 *   npx tsx scripts/preview-password-key.ts <site key> --master-file <path> [--provisioned-config <path>] [--apply]
 *
 * Only for a site whose stage is the board's (SiteConfig.stageFromBoard), never 4U3D.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { sitePasswordKey } from '../lib/preview-password';
import { isSafeSiteKey } from '../lib/site-config';
import { SITES } from '../lib/sites';
import { seedPreviewOwnerSql } from './preview-owner';
import { servingEnv } from './forwarder-config';

/** A short, safe way to show which key was made (the first 8 hex of its SHA-256), so two runs can be compared. */
export const fingerprint = (key: string) => createHash('sha256').update(key).digest('hex').slice(0, 8);

/** The checked arguments, or a reason to stop. */
export function readArgs(argv: string[]): { site: string; masterFile: string; apply: boolean; provisionedConfig?: string } | { error: string } {
  const site = argv[0] ?? '';
  const at = argv.indexOf('--master-file');
  const masterFile = at >= 0 ? (argv[at + 1] ?? '') : '';
  const configAt = argv.indexOf('--provisioned-config');
  const provisionedConfig = configAt >= 0 ? argv[configAt + 1] : undefined;
  if (!site || site.startsWith('--')) return { error: 'Name the site, e.g. bakery.' };
  if (configAt >= 0 && (!provisionedConfig || provisionedConfig.startsWith('--') || !isSafeSiteKey(site) || Object.hasOwn(SITES, site))) {
    return { error: '--provisioned-config needs the generated Wrangler config for a provisioned site.' };
  }
  if (!provisionedConfig && (site === '4u3d' || site === '3d4u' || !(SITES as Record<string, { stageFromBoard?: true }>)[site]?.stageFromBoard)) {
    return { error: `${site} does not take its stage from the board, so it has no preview password key.` };
  }
  if (!masterFile || masterFile.startsWith('--')) return { error: 'Give --master-file: a file holding the board’s preview password signing master.' };
  return { site, masterFile, apply: argv.includes('--apply'), ...(provisionedConfig ? { provisionedConfig } : {}) };
}

type Put = (site: string, key: string, provisionedConfig?: string) => void;

/** The wrangler env the key goes to: the one that serves the site (a site with its own production Worker has [env.<key>]). */
const keyEnv = (site: string) => servingEnv(readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8'), site);

/** Sets the secret on the site's Worker: the key goes in on standard input, never on a command line. */
const wranglerPut: Put = (site, key, provisionedConfig) => {
  const name = provisionedConfig ? `${site}-staging` : keyEnv(site);
  const env = { ...process.env, CLOUDFLARE_ACCOUNT_ID: 'YOUR_CLOUDFLARE_ACCOUNT_ID' };
  const target = provisionedConfig ? ['--config', provisionedConfig] : ['--env', name];
  if (provisionedConfig) {
    // A retrofit targets the existing Worker and database. It does not deploy site code or change other secrets.
    execFileSync('npx', ['wrangler', 'deployments', 'list', '--name', name, ...target], { stdio: 'ignore', env });
    execFileSync('npx', ['wrangler', 'd1', 'execute', name, '--remote', '--command', seedPreviewOwnerSql(site), ...target], { stdio: 'ignore', env });
  }
  execFileSync('npx', ['wrangler', 'secret', 'put', 'PREVIEW_PASSWORD_KEY', ...target], { input: key, stdio: ['pipe', 'ignore', 'inherit'], env });
};

/** The whole run, given the arguments: what it says (never the key or the shared secret), and its exit code. */
export async function run(argv: string[], put: Put = wranglerPut, read = (f: string) => readFileSync(f, 'utf8')): Promise<{ out: string; code: number }> {
  const args = readArgs(argv);
  if ('error' in args) return { out: `${args.error}\nUsage: npx tsx scripts/preview-password-key.ts <site key> --master-file <path> [--provisioned-config <path>] [--apply]`, code: 1 };
  if (args.provisionedConfig) {
    const config = read(args.provisionedConfig);
    const name = `${args.site}-staging`;
    const required = [`name = "${name}"`, `database_name = "${name}"`, `SITE = "${args.site}"`, 'STAGE_FROM = "publish"'];
    const lines = config.split(/\r?\n/).map((line) => line.trim());
    if (!required.every((line) => lines.includes(line)) || lines.some((line) => line.startsWith('[env.'))) {
      return { out: 'The provisioned config does not match this site’s Worker and database.', code: 1 };
    }
  }
  const master = read(args.masterFile).trim();
  if (master.length < 32) return { out: 'That file does not hold a shared secret of at least 32 characters.', code: 1 };
  const key = await sitePasswordKey(master, args.site);
  if (!args.apply) return { out: `Key for ${args.site}: fingerprint ${fingerprint(key)}. Run again with --apply to set it on ${args.provisionedConfig ? `${args.site}-staging` : keyEnv(args.site)}.`, code: 0 };
  if (args.provisionedConfig) put(args.site, key, args.provisionedConfig);
  else put(args.site, key);
  return { out: `Set PREVIEW_PASSWORD_KEY on ${args.provisionedConfig ? `${args.site}-staging` : keyEnv(args.site)} (fingerprint ${fingerprint(key)}).`, code: 0 };
}

async function main() {
  const { out, code } = await run(process.argv.slice(2));
  (code ? console.error : console.log)(out);
  process.exit(code);
}

if (process.argv[1]?.endsWith('preview-password-key.ts')) {
  main().catch((err: unknown) => {
    console.error('Stopped:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
