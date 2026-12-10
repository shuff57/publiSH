/**
 * Gives a client site its own key for the signed monthly report (lib/signed-report.ts): the secret
 * REPORT_KEY = HMAC(PUBLISH_REPORT_SECRET, "report:" + key). PUBLISH_REPORT_SECRET is publiSH's own (set on
 * publish-demo with `wrangler secret put PUBLISH_REPORT_SECRET --env showcase`); it is read from a file handed
 * over at run time (never typed on a command line), and nothing secret is printed: without --apply only a short
 * fingerprint shows; with --apply the key goes straight into `wrangler secret put REPORT_KEY --env <env>` on
 * its standard input. Name the wrangler env the site's Worker runs as (e.g. a client's "<key>-staging", 4U3D's
 * production with --env production).
 *
 *   npx tsx scripts/report-key.ts <site key> --env <wrangler env> --master-file <path> [--apply]
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { siteReportKey } from '../lib/signed-report';
import { SITES } from '../lib/sites';

export const fingerprint = (key: string) => createHash('sha256').update(key).digest('hex').slice(0, 8);

export function readArgs(argv: string[]): { site: string; env: string; masterFile: string; apply: boolean } | { error: string } {
  const site = argv[0] ?? '';
  const opt = (name: string) => {
    const at = argv.indexOf(name);
    return at >= 0 ? (argv[at + 1] ?? '') : '';
  };
  if (!site || site.startsWith('--')) return { error: 'Name the site, e.g. 3d4u.' };
  const cfg = (SITES as Record<string, { showcase?: boolean }>)[site];
  if (!cfg || cfg.showcase) return { error: `${site} is not a client site.` };
  const env = opt('--env');
  if (!/^[a-z0-9-]{2,40}$/.test(env)) return { error: 'Give --env: the wrangler env the site runs as (e.g. production or <key>-staging).' };
  const masterFile = opt('--master-file');
  if (!masterFile) return { error: 'Give --master-file: a file holding PUBLISH_REPORT_SECRET.' };
  return { site, env, masterFile, apply: argv.includes('--apply') };
}

type Put = (env: string, key: string) => void;

/** Sets the secret on the site's Worker: the key goes in on standard input, never on a command line. */
const wranglerPut: Put = (env, key) => {
  const args = ['wrangler', 'secret', 'put', 'REPORT_KEY', ...(env === 'production' ? [] : ['--env', env])];
  execFileSync('npx', args, { input: key, stdio: ['pipe', 'ignore', 'inherit'], env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: 'YOUR_CLOUDFLARE_ACCOUNT_ID' } });
};

export async function run(argv: string[], put: Put = wranglerPut, read = (f: string) => readFileSync(f, 'utf8')): Promise<{ out: string; code: number }> {
  const args = readArgs(argv);
  if ('error' in args) return { out: `${args.error}\nUsage: npx tsx scripts/report-key.ts <site key> --env <wrangler env> --master-file <path> [--apply]`, code: 1 };
  const master = read(args.masterFile).trim();
  if (master.length < 32) return { out: 'That file does not hold a secret of at least 32 characters.', code: 1 };
  const key = await siteReportKey(master, args.site);
  if (!args.apply) return { out: `Report key for ${args.site}: fingerprint ${fingerprint(key)}. Run again with --apply to set it on ${args.env}.`, code: 0 };
  put(args.env, key);
  return { out: `Set REPORT_KEY on ${args.env} for ${args.site} (fingerprint ${fingerprint(key)}).`, code: 0 };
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
