#!/usr/bin/env tsx
/**
 * Make a site WITHOUT editing source or building: its Worker runs the already-built bundle (.open-next) and
 * gets its SiteConfig from the SITE_CONFIG var (lib/site-config.ts). Nothing in the repo changes.
 *
 *   npx tsx scripts/provision-site.ts --request <file> [--apply] [--resume]     (what publiSH's owner board makes)
 *   npx tsx scripts/provision-site.ts <key> --name "Display name" --email support@example.com
 *        [--template shop] [--kind shops|food|services|events] [--address "[Mailing address]"]
 *        [--profile answers.json] [--apply]
 *
 * Without --apply it prints the config and what it would create. With --apply:
 *   1. checks the config the same way the Worker will (a bad one is refused here, not at the first visit),
 *   2. creates D1 <key>-staging and R2 <key>-staging-images (reuses ones that already exist),
 *   3. writes the wrangler config to a temp folder, outside the repo,
 *   4. applies every migration, uploads the Worker from the existing build, sets a random AUTH_SECRET
 *      (made in memory, sent on stdin, never shown), starts the client's Get started answers from --profile
 *      (lib/site-profile.ts, the same file new-site --profile reads), and waits until the site answers.
 * Needs a current build: `npx opennextjs-cloudflare build` first (the same one every site shares).
 * Only acts on the Left Hand Dev Cloudflare account. It makes an open preview (PREVIEW = "open", noindex),
 * with no Stripe key. Not yet done: an owner login, a cron, logos, a production address.
 * Teardown: wrangler delete --name <key>-staging; wrangler d1 delete <key>-staging; wrangler r2 bucket delete <key>-staging-images.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseRuntimeSiteConfig } from '../lib/site-config';
import { parseRequestFile } from '../lib/join-request';
import { cleanProfile } from '../lib/site-profile';
import { profileSql } from './new-site.mjs';

const ACCOUNT_ID = 'YOUR_CLOUDFLARE_ACCOUNT_ID';
const WORKERS_SUBDOMAIN = 'your-account.workers.dev';
const ROOT = resolve(__dirname, '..');

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

const has = (flag: string) => process.argv.includes(`--${flag}`);
const requestPath = arg('request');

// Two ways in. --request <file> is what publiSH's owner board produces (lib/join-request.ts): one file holds
// the key, name, email, kind, template and answers, every field is checked again here, and nothing a person
// typed is on the command line. The older form (a key and flags) is for sites made by hand.
let key: string;
let name: string | undefined;
let email: string | undefined;
let template: string;
let kind: string;
let profileJson: string | null = null;
if (requestPath) {
  const stray = ['name', 'email', 'template', 'kind', 'profile', 'description', 'tagline', 'address'].filter(has);
  if (process.argv[2] && !process.argv[2].startsWith('--')) stray.push('a site key');
  if (stray.length) {
    console.error(`--request carries everything itself; remove: ${stray.join(', ')}`);
    process.exit(1);
  }
  const r = parseRequestFile(readFileSync(requestPath, 'utf8'));
  ({ key, name, email, template, kind } = r);
  profileJson = JSON.stringify(r.profile);
} else {
  const first = process.argv[2];
  if (!first || first.startsWith('--')) {
    console.error('Usage: npx tsx scripts/provision-site.ts --request <file> [--apply] [--resume]\n   or: npx tsx scripts/provision-site.ts <key> --name "Name" --email you@example.com [--template shop] [--kind shops] [--profile answers.json] [--apply] [--resume]');
    process.exit(1);
  }
  key = first;
  name = arg('name');
  email = arg('email');
  if (!name || !email) {
    console.error('--name and --email are required');
    process.exit(1);
  }
  template = arg('template') ?? 'shop';
  kind = arg('kind') ?? 'shops';
  const profilePath = arg('profile');
  // The client's Get started answers, cleaned the way the questionnaire cleans them (photos are dropped:
  // they can only come from the site's own uploads). Refused here, before anything is created.
  if (profilePath) profileJson = JSON.stringify(cleanProfile(JSON.parse(readFileSync(profilePath, 'utf8')), () => false));
}
const env = `${key}-staging`;
const url = `https://${env}.${WORKERS_SUBDOMAIN}`;
const today = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/Los_Angeles' });

if (!name || !email) throw new Error('name and email are required');
const config = {
  key,
  name,
  description: arg('description') ?? `${name}: a site made with publiSH.`,
  logo: null,
  wordmark: null,
  emailFrom: { email: 'orders@lefthanddev.com', name },
  emailTagline: arg('tagline') ?? name,
  contactForm: null,
  contactFields: [],
  businessKind: kind,
  homeTemplate: template,
  // Preview, free trial and live are chosen on publiSH's owner board, with no redeploy (lib/site-stage.ts).
  stageFromBoard: true,
  footerTagline: arg('tagline') ?? name,
  legal: {
    businessName: name,
    supportEmail: email,
    mailingAddress: arg('address') ?? '[Mailing address: city, CA ZIP]',
    damageReportDays: 14,
    inStockShipDays: 3,
    pickupHoldDays: 30,
    siteUrl: url,
    updated: today,
  },
};

// Refuse a bad config here, with the Worker's own checks.
parseRuntimeSiteConfig(JSON.stringify(config));
console.log(`Site "${key}" (${name}) at ${url}\nSITE_CONFIG (${JSON.stringify(config).length} bytes):\n${JSON.stringify(config, null, 2)}`);
if (!process.argv.includes('--apply')) {
  console.log(`\nDry run. Would create D1 ${env}, R2 ${env}-images and Worker ${env}. Add --apply to do it.`);
  process.exit(0);
}
if (!existsSync(join(ROOT, '.open-next', 'worker.js'))) {
  console.error('No build found. Run `npx opennextjs-cloudflare build` first.');
  process.exit(1);
}

const wrangler = (args: string[], opts: { input?: string; config?: string } = {}) => {
  const full = ['wrangler', ...args, ...(opts.config ? ['--config', opts.config] : [])];
  const r = spawnSync('npx', full, { cwd: ROOT, encoding: 'utf8', input: opts.input, env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID } });
  if (r.status !== 0) throw new Error(`wrangler ${args.slice(0, 3).join(' ')} failed:\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
};

// Never take over a site that is already there: a new key that lands on an existing site would redeploy over it
// and replace its answers. Finishing the SAME site's half-done run is allowed only with --resume.
const resume = has('resume');
const listed = JSON.parse(wrangler(['d1', 'list', '--json'])) as { name: string; uuid: string }[];
const buckets = wrangler(['r2', 'bucket', 'list']);
const worker = spawnSync('npx', ['wrangler', 'deployments', 'list', '--name', env], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID } });
const workerText = `${worker.stdout}${worker.stderr}`;
if (worker.status !== 0 && !workerText.includes('[code: 10007]')) throw new Error(`Could not tell whether Worker ${env} exists:\n${workerText}`);
const exists = [
  worker.status === 0 && `Worker ${env}`,
  listed.some((d) => d.name === env) && `D1 database ${env}`,
  buckets.includes(`${env}-images`) && `R2 bucket ${env}-images`,
].filter(Boolean);
if (exists.length && !resume) {
  console.error(`Refusing: ${exists.join(', ')} already exist. Nothing was changed.\nThis key is taken. Pass --resume ONLY if you started this exact run yourself and it stopped part-way; never to get past a name clash (it would overwrite whatever is there). To pick another key, use "Pick a new key" on the request in publiSH's /admin.`);
  process.exit(2);
}

// D1: create it, or find the one that is already there (only reachable when it is new or --resume).
let dbId = listed.find((d) => d.name === env)?.uuid;
if (!dbId) {
  wrangler(['d1', 'create', env, '--location', 'wnam']);
  dbId = (JSON.parse(wrangler(['d1', 'list', '--json'])) as { name: string; uuid: string }[]).find((d) => d.name === env)?.uuid;
}
if (!dbId) throw new Error(`Could not find the id of D1 ${env}`);
// R2: creating one that exists fails, so check first.
if (!buckets.includes(`${env}-images`)) wrangler(['r2', 'bucket', 'create', `${env}-images`]);

const dir = mkdtempSync(join(tmpdir(), `provision-${key}-`));
mkdirSync(dir, { recursive: true });
const toml = `name = "${env}"
account_id = "${ACCOUNT_ID}"
main = "${ROOT}/custom-worker.js"
compatibility_date = "2025-03-01"
compatibility_flags = ["nodejs_compat", "global_fetch_strictly_public"]
workers_dev = true

[observability]
enabled = true

[assets]
directory = "${ROOT}/.open-next/assets"
binding = "ASSETS"
run_worker_first = ["/whats-new/*"]

[vars]
SITE = "${key}"
SITE_CONFIG = ${JSON.stringify(JSON.stringify(config))}
SHOP_ENV = "staging"
PREVIEW = "open"
STAGE_FROM = "publish"
NEXT_PUBLIC_SITE_URL = "${url}"
AUTH_URL = "${url}"
AUTH_TRUST_HOST = "true"
AUTH_COOKIE_DOMAIN = ""
R2_PUBLIC_URL = "/api/images"

[[d1_databases]]
binding = "DB"
database_name = "${env}"
database_id = "${dbId}"
migrations_dir = "${ROOT}/migrations"

[[r2_buckets]]
binding = "IMAGES"
bucket_name = "${env}-images"

[images]
binding = "IMG"

[[send_email]]
name = "EMAIL"
`;
const cfg = join(dir, 'wrangler.toml');
writeFileSync(cfg, toml);

wrangler(['d1', 'migrations', 'apply', env, '--remote'], { config: cfg });
wrangler(['deploy'], { config: cfg });
if (profileJson) wrangler(['d1', 'execute', env, '--remote', '--command', profileSql(profileJson)], { config: cfg });
wrangler(['secret', 'put', 'AUTH_SECRET'], { config: cfg, input: randomBytes(32).toString('base64') });

// Wait for it to answer (IPv4: this network's IPv6 path times out).
let status = '000';
for (let i = 0; i < 12 && status !== '200'; i++) {
  status = execFileSync('curl', ['-4', '-s', '-o', '/dev/null', '-w', '%{http_code}', `${url}/`], { encoding: 'utf8' });
  if (status !== '200') spawnSync('sleep', ['5']);
}
console.log(status === '200' ? `\nLive: ${url} (config in ${cfg})` : `\nDeployed, but ${url} answered ${status}. Check it.`);
process.exit(status === '200' ? 0 : 1);
