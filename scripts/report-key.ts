/**
 * Gives a client site its own key for the signed monthly report (lib/signed-report.ts): the secret
 * REPORT_KEY = HMAC(PUBLISH_REPORT_SECRET, "report:" + key). PUBLISH_REPORT_SECRET is publiSH's own (set on
 * publish-demo with `wrangler secret put PUBLISH_REPORT_SECRET --env showcase`); it is read from a file handed
 * over at run time (never typed on a command line), and nothing secret is printed: without --apply only a short
 * fingerprint shows; with --apply the key goes straight into `wrangler secret put REPORT_KEY --env <env>` on
 * its standard input. Name the wrangler env the site's Worker runs as (e.g. a client's "<key>-staging", 4U3D's
 * production with --env production). 4U3D's key is derived from its stable key, 3d4u (lib/sites.ts stableKey), so
 * `4u3d` and `3d4u` give the same REPORT_KEY as before the rename.
 *
 *   npx tsx scripts/report-key.ts <site key> --env <wrangler env> --master-file <path> [--apply]
 *   npx tsx scripts/report-key.ts <site key> --provisioned-config <path> --master-file <path> [--apply]
 *   npx tsx scripts/report-key.ts 4u3d --env staging --master-file <path> --isolated --apply
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { siteReportKey } from '../lib/signed-report';
import { isSafeSiteKey } from '../lib/site-config';
import { resolveSiteKey, SITES } from '../lib/sites';

export const fingerprint = (key: string) => createHash('sha256').update(key).digest('hex').slice(0, 8);

export function readArgs(argv: string[]): { site: string; env: string; masterFile: string; apply: boolean; provisionedConfig?: string; isolated?: true } | { error: string } {
  const site = argv[0] ?? '';
  const values = new Set(['--env', '--master-file', '--provisioned-config']);
  const flags = new Set(['--apply', '--isolated']);
  const seen = new Set<string>();
  for (let i = 1; i < argv.length; i++) {
    const option = argv[i];
    if ((!values.has(option) && !flags.has(option)) || seen.has(option)) return { error: 'Unknown or duplicate option.' };
    seen.add(option);
    if (values.has(option) && (!argv[++i] || argv[i].startsWith('--'))) return { error: `Missing value for ${option}.` };
  }
  const opt = (name: string) => {
    const at = argv.indexOf(name);
    return at >= 0 ? (argv[at + 1] ?? '') : '';
  };
  if (!site || site.startsWith('--')) return { error: 'Name the site, e.g. 4u3d.' };
  // An old key (3d4u) names its site; siteReportKey derives from the stable key either way, so 4U3D's REPORT_KEY is unchanged.
  const cfg = (SITES as Record<string, { showcase?: boolean }>)[resolveSiteKey(site)];
  const provisionedConfig = opt('--provisioned-config');
  if (argv.includes('--provisioned-config') && (!provisionedConfig || provisionedConfig.startsWith('--') || cfg || !isSafeSiteKey(site) || argv.includes('--env'))) {
    return { error: 'Use --provisioned-config with the generated Wrangler config for a provisioned site.' };
  }
  if (!provisionedConfig && (!cfg || cfg.showcase)) return { error: `${site} is not a client site.` };
  const env = provisionedConfig ? `${site}-staging` : opt('--env');
  if (!/^[a-z0-9-]{2,40}$/.test(env)) return { error: 'Give --env: the wrangler env the site runs as (e.g. production or <key>-staging).' };
  const isolated = argv.includes('--isolated');
  if (isolated && (provisionedConfig || env !== 'staging' || resolveSiteKey(site) !== '4u3d')) return { error: '--isolated is only for the 4U3D staging canary.' };
  const masterFile = opt('--master-file');
  if (!masterFile || masterFile.startsWith('--')) return { error: 'Give --master-file: a file holding PUBLISH_REPORT_SECRET.' };
  return { site, env, masterFile, apply: argv.includes('--apply'), ...(provisionedConfig ? { provisionedConfig } : {}), ...(isolated ? { isolated: true } : {}) };
}

type Put = (env: string, key: string, provisionedConfig?: string, secretName?: 'REPORT_KEY' | 'PUBLISH_STAGING_REPORT_KEY') => void;

/** Sets the secret on the site's Worker: the key goes in on standard input, never on a command line. */
const wranglerPut: Put = (env, key, provisionedConfig, secretName = 'REPORT_KEY') => {
  const options = { ...process.env, CLOUDFLARE_ACCOUNT_ID: 'YOUR_CLOUDFLARE_ACCOUNT_ID' };
  const target = provisionedConfig ? ['--config', provisionedConfig, '--name', env] : env === 'production' ? [] : ['--env', env];
  if (provisionedConfig) execFileSync('npx', ['wrangler', 'deployments', 'list', ...target], { stdio: 'ignore', env: options });
  const args = ['wrangler', 'secret', 'put', secretName, ...target];
  execFileSync('npx', args, { input: key, stdio: ['pipe', 'ignore', 'inherit'], env: options });
};

export async function run(argv: string[], put: Put = wranglerPut, read = (f: string) => readFileSync(f, 'utf8')): Promise<{ out: string; code: number }> {
  const args = readArgs(argv);
  if ('error' in args) return { out: `${args.error}\nUsage: npx tsx scripts/report-key.ts <site key> (--env <wrangler env> | --provisioned-config <path>) --master-file <path> [--apply]`, code: 1 };
  if (args.provisionedConfig) {
    const lines = read(args.provisionedConfig).split(/\r?\n/).map((line) => line.trim());
    if (!lines.includes(`name = "${args.env}"`) || !lines.includes(`SITE = "${args.site}"`) || lines.some((line) => line.startsWith('[env.'))) {
      return { out: 'The provisioned config does not match this site’s Worker.', code: 1 };
    }
  }
  const master = read(args.masterFile).trim();
  if (master.length < 32) return { out: 'That file does not hold a secret of at least 32 characters.', code: 1 };
  const key = await siteReportKey(master, args.site);
  if (!args.apply) return { out: `Report key for ${args.site}: fingerprint ${fingerprint(key)}. Run again with --apply to set it on ${args.env}.`, code: 0 };
  if (args.isolated) put(args.env, key, undefined, 'PUBLISH_STAGING_REPORT_KEY');
  else if (args.provisionedConfig) put(args.env, key, args.provisionedConfig);
  else put(args.env, key);
  return { out: `Set ${args.isolated ? 'PUBLISH_STAGING_REPORT_KEY' : 'REPORT_KEY'} on ${args.env} for ${args.site} (fingerprint ${fingerprint(key)}).`, code: 0 };
}

async function main() {
  const { out, code } = await run(process.argv.slice(2));
  (code ? console.error : console.log)(out);
  process.exit(code);
}

if (process.argv[1]?.endsWith('report-key.ts')) {
  main().catch((err: unknown) => {
    console.error('Stopped:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
