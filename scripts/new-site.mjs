#!/usr/bin/env node
// Add a site to the platform: its own staging Worker on workers.dev, D1 database, R2 photo bucket,
// login secret, and its entries in lib/sites.ts and wrangler.toml. Same build as every other site.
//
//   node scripts/new-site.mjs <key> --name "Display name" --email support@example.com
//        [--template <key>] [--description "Search description"]
//        [--tagline "Line under every email and in the footer"] [--profile answers.json]
//        [--from https://their-old-site.example] [--look palette,fonts,buttons[,accent]] [--apply]
//
// The site's starting look (lib/site-look.ts, decided 2026-12-11): a site moving from an old website inherits
// its style (--from reads the old site's CSS and picks the nearest palette, accent, fonts and buttons); with no
// old site it takes its template's look. --look sets it by hand. The owner can change it in Admin → Site style.
//
// --profile starts the client's Get started answers (lib/site-profile.ts) from a JSON file, for example
// what they told you in publiSH's request form: { "name": ..., "tagline": ..., "about": ..., "phone": ... }.
// The site cleans it on read, so unknown keys are ignored.
//
// --template picks the design its Home page starts from (a key from TEMPLATE_KEYS below, see
// components/site-sections/templates.ts; default shop). The owner can switch to another one later in Admin → Pages → Home → Templates.
//
// Without --apply it only prints what it would create and the config it would write. With --apply:
//   1. creates the D1 database <key>-staging and the R2 bucket <key>-staging-images (skips any that
//      already exist, so a half-finished run can be run again),
//   2. adds the site to lib/sites.ts and an [env.<key>-staging] block to wrangler.toml,
//   3. checks the code still compiles and the site tests pass,
//   4. applies the database migrations and reads the remote list back (stops unless every one is there), then
//      saves the starting look (and the Get started answers),
//   5. builds and deploys only this site (scripts/deploy-staging.sh <key>),
//   6. sets a random AUTH_SECRET on the new Worker (made in memory, sent on stdin, never shown).
//   7. gives the client an editor login with a temporary password (scripts/preview-owner.ts).
// The site is an open preview (PREVIEW = "open", lib/preview.ts): visitors see it while its Go Live switch
// stays off, with no Stripe key and checkout off. Nothing is committed.
//
// Only ever acts on the Left Hand Dev Cloudflare account. Production addresses are added when a site launches.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { migrationsNotApplied, queryArgs } from './check-migrations.mjs';

export const ACCOUNT_ID = 'YOUR_CLOUDFLARE_ACCOUNT_ID';
export const WORKERS_SUBDOMAIN = 'your-account.workers.dev';
const SITES_FILE = 'lib/sites.ts';
const WRANGLER_FILE = 'wrangler.toml';
/** components/site-sections/templates.ts TEMPLATES keys (__tests__/new-site.test.ts keeps them equal). */
export const TEMPLATE_KEYS = [
  'kiln', 'workbench', 'pantry', 'greenhouse', 'spoke', 'grain', 'candles', 'bakery', 'roastery', 'streetfood', 'winebar', 'beerhall',
  'florist', 'barber', 'photographer', 'mend', 'hoops', 'tutor', 'calculator', 'nightmarket', 'workshop', 'launch', 'gignight', 'boosters',
  'shop', 'studio', 'portfolio', 'local', 'soon',
];
/**
 * The privacy wording a new site starts with (SiteConfig.businessKind, lib/privacy-kinds.ts): the kind
 * its Home template is for. Templates that fit any business (local, soon) and shop templates start as shops.
 */
const TEMPLATE_KIND = {
  bakery: 'food', roastery: 'food', streetfood: 'food', winebar: 'food', beerhall: 'food',
  florist: 'services', barber: 'services', photographer: 'services', mend: 'services', hoops: 'services', tutor: 'services', calculator: 'services', studio: 'services', portfolio: 'services',
  nightmarket: 'events', workshop: 'events', launch: 'events', gignight: 'events', boosters: 'events',
};
export const kindOf = (template) => TEMPLATE_KIND[template] ?? 'shops';
/** Where the generated entry goes: the line that closes the SITES object. */
export const SITES_ANCHOR = '} as const satisfies Record<string, SiteConfig>;';

/**
 * Names a key may never take: a key becomes the Worker `<key>-staging`, so "publish" would be publiSH's own
 * staging Worker and database. Same list as RESERVED_SITE_KEYS in lib/site-config.ts (a test keeps them equal).
 */
export const RESERVED_SITE_KEYS = [
  'publish', 'showcase', 'lefthanddev', 'lhd', 'login', 'contact', 'mail', 'webmail', 'smtp', 'imap', 'cloud', 'drive', 'www', 'api',
  'admin', 'auth', 'autoconfig', 'autodiscover', 'mta-sts', 'demo', 'status', 'support', 'staging', 'platform',
  // Names every JavaScript object already has (#101 review).
  'constructor', 'prototype', 'tostring', 'valueof', 'hasownproperty', 'isprototypeof', 'propertyisenumerable', 'tolocalestring',
  // Old keys of built-in sites (lib/sites.ts previousKeys).
  '3d4u',
];

/** Keys become Worker, database and bucket names, so they stay short, lower case and DNS safe. */
export function checkKey(key) {
  if (typeof key !== 'string' || !/^[a-z][a-z0-9-]{1,30}[a-z0-9]$/.test(key) || key.includes('--')) {
    return 'The key must be 3 to 32 characters: lower-case letters, digits and single hyphens, starting with a letter.';
  }
  if (key.endsWith('-staging')) return 'The key may not end in "-staging".';
  if (RESERVED_SITE_KEYS.includes(key)) return `"${key}" is reserved: it would land on an address or a Worker Left Hand Dev already runs.`;
  return null;
}

/** The names everything for a site gets (4U3D predates the rule and keeps "staging"). */
export function namesFor(key) {
  const env = `${key}-staging`;
  return { env, worker: env, db: env, bucket: `${env}-images`, url: `https://${env}.${WORKERS_SUBDOMAIN}`, vars: `.${env}.vars` };
}

const q = (s) => JSON.stringify(s);

export function longDate(d = new Date()) {
  return d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/Los_Angeles' });
}

/**
 * The lib/sites.ts entry, two-space indented to sit inside SITES.
 * @param {{ key: string, name: string, email: string, template?: string, description?: string, tagline?: string, date?: string }} o
 */
export function siteEntry({ key, name, email, template = 'shop', description, tagline, date = longDate() }) {
  const { url } = namesFor(key);
  return [
    `  // Added by scripts/new-site.mjs on ${date}. Starts offline; fill in the TODOs before Go Live.`,
    `  ${q(key)}: {`,
    `    key: ${q(key)},`,
    `    name: ${q(name)},`,
    `    description: ${q(description || name)},`,
    `    // TODO(owner): logo files in public/brand/, then { src, width, height, recolor }.`,
    `    logo: null,`,
    `    wordmark: null,`,
    `    emailFrom: { email: 'orders@lefthanddev.com', name: ${q(name)} },`,
    `    emailTagline: ${q(tagline || name)},`,
    `    contactForm: null,`,
    `    contactFields: [],`,
    `    businessKind: ${q(kindOf(template))},`,
    `    homeTemplate: ${q(template)},`,
    `    stageFromBoard: true,`,
    `    footerTagline: ${q(tagline || description || name)},`,
    `    legal: {`,
    `      businessName: ${q(name)},`,
    `      supportEmail: ${q(email)},`,
    `      // TODO(owner): the real postal address before launch.`,
    `      mailingAddress: '[Mailing address: city, CA ZIP]',`,
    `      // TODO(owner): the shop's own policy numbers.`,
    `      damageReportDays: 14,`,
    `      inStockShipDays: 3,`,
    `      pickupHoldDays: 30,`,
    `      siteUrl: ${q(url)},`,
    `      updated: ${q(date)},`,
    `    },`,
    `  },`,
  ].join('\n');
}

export function hasSite(src, key) {
  return new RegExp(`^  (?:${key}|'${key}'|"${key}"): \\{`, 'm').test(src);
}

export function insertSiteEntry(src, entry) {
  const at = src.split(SITES_ANCHOR).length - 1;
  if (at !== 1) throw new Error(`${SITES_FILE}: expected the SITES closing line exactly once, found ${at}.`);
  return src.replace(SITES_ANCHOR, `${entry}\n${SITES_ANCHOR}`);
}

export function hasEnv(toml, env) {
  return toml.split('\n').some((l) => l.trim() === `[env.${env}]`);
}

/** The wrangler.toml block: workers.dev, a payment retry cron, its own database and bucket. */
export function envBlock({ key, name, dbId, date = new Date().toISOString().slice(0, 10) }) {
  const n = namesFor(key);
  return `
# ---------------------------------------------------------------------------
# ${name} (site "${key}"): staging copy on workers.dev, added by scripts/new-site.mjs on ${date}.
#   bash scripts/deploy-staging.sh ${key}
# Secrets per env: \`wrangler secret put NAME --env ${n.env}\`.
# ---------------------------------------------------------------------------
[env.${n.env}]
name = ${q(n.worker)}
workers_dev = true
preview_urls = false
routes = []

[env.${n.env}.triggers]
crons = ["*/10 * * * *"]

[env.${n.env}.observability]
enabled = true

[env.${n.env}.assets]
directory = ".open-next/assets"
binding = "ASSETS"
# /favicon.ico: while an open preview, the Worker answers with publiSH's icon (custom-worker.js).
run_worker_first = ["/whats-new/*", "/favicon.ico"]

[env.${n.env}.vars]
SITE = ${q(key)}
SHOP_ENV = "staging"
NEXT_PUBLIC_SITE_URL = ${q(n.url)}
AUTH_URL = ${q(n.url)}
AUTH_TRUST_HOST = "true"
AUTH_COOKIE_DOMAIN = ""
R2_PUBLIC_URL = "/api/images"
# Starts as an open preview (lib/preview.ts). Its stage (preview, free trial, live) is then chosen on publiSH's
# owner board and followed with no redeploy (lib/site-stage.ts); these vars only hold until the first answer.
PREVIEW = "open"
STAGE_FROM = "publish"
STRIPE_CONNECT_WEBHOOK_RELAY = "publish"

[[env.${n.env}.d1_databases]]
binding = "DB"
database_name = ${q(n.db)}
database_id = ${q(dbId)}

[[env.${n.env}.r2_buckets]]
binding = "IMAGES"
bucket_name = ${q(n.bucket)}

[env.${n.env}.images]
binding = "IMG"

[[env.${n.env}.send_email]]
name = "EMAIL"
`;
}

/** Bucket names from `wrangler r2 bucket list` (it has no JSON output): "name:   <bucket>" lines. */
export function bucketNames(output) {
  return [...output.matchAll(/^name:\s+(\S+)\s*$/gm)].map((m) => m[1]);
}

export function parseArgs(argv) {
  const out = { key: undefined, apply: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--apply') out.apply = true;
    else if (['--name', '--email', '--template', '--description', '--tagline', '--profile', '--from', '--look'].includes(a)) out[a.slice(2)] = argv[++i];
    else if (!a.startsWith('--') && out.key === undefined) out.key = a;
    else throw new Error(`Unknown argument: ${a}`);
  }
  return out;
}

export function checkArgs(o) {
  const errs = [];
  const k = checkKey(o.key);
  if (k) errs.push(k);
  if (!o.name || !o.name.trim()) errs.push('--name is required (the brand as visitors read it).');
  if (!o.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(o.email)) errs.push('--email must be the support address (legal pages and emails point there).');
  if (o.template !== undefined && !TEMPLATE_KEYS.includes(o.template)) errs.push(`--template must be one of: ${TEMPLATE_KEYS.join(', ')}.`);
  if (o.from !== undefined && !/^https?:\/\/[^\s/]+/i.test(o.from)) errs.push('--from must be the old site\'s address, starting with https://.');
  if (o.look !== undefined && o.look.split(',').length < 3) errs.push('--look is palette,fonts,buttons[,accent], e.g. paper,modern,square.');
  if (o.profile !== undefined) {
    try {
      profileSql(readFileSync(o.profile, 'utf8'));
    } catch (err) {
      errs.push(`--profile: ${err.message}`);
    }
  }
  return errs;
}

/** The SQL that starts a site's Get started answers from a JSON file's text (migration 0059). */
export function profileSql(text) {
  const data = JSON.parse(text);
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('the file must hold one JSON object of answers');
  const json = JSON.stringify(data).replace(/'/g, "''");
  return `INSERT INTO site_profile (id, data, updated_at) VALUES (1, '${json}', CURRENT_TIMESTAMP) ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = CURRENT_TIMESTAMP;`;
}

// ── Running it ──────────────────────────────────────────────────────────────────────────────────

const env = { ...process.env, CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID, CI: '1' };

function wrangler(args, opts = {}) {
  return execFileSync('npx', ['wrangler', ...args], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'inherit'], ...opts });
}

function d1Id(name) {
  const list = JSON.parse(wrangler(['d1', 'list', '--json']));
  return list.find((d) => d.name === name)?.uuid ?? null;
}

function bucketExists(name) {
  return bucketNames(wrangler(['r2', 'bucket', 'list'])).includes(name);
}

/** The starting look (scripts/site-look.ts): --look, else the old site's (--from), else the template's. Only reads. */
function siteLook(o) {
  const args = ['tsx', 'scripts/site-look.ts', '--json', '--template', o.template ?? 'shop'];
  if (o.from) args.push('--from', o.from);
  if (o.look) args.push('--look', o.look);
  return JSON.parse(execFileSync('npx', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }));
}

function step(msg) {
  console.log(`\n▸ ${msg}`);
}

function main() {
  if (process.env.CLOUDFLARE_ACCOUNT_ID && process.env.CLOUDFLARE_ACCOUNT_ID !== ACCOUNT_ID) {
    console.error('Refusing: CLOUDFLARE_ACCOUNT_ID points at another account. Sites live only on Left Hand Dev.');
    process.exit(1);
  }
  let o;
  try {
    o = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
  const errs = checkArgs(o);
  if (errs.length) {
    console.error(errs.join('\n'));
    console.error('\nUsage: node scripts/new-site.mjs <key> --name "Display name" --email support@example.com [--apply]');
    process.exit(1);
  }
  const n = namesFor(o.key);
  const sitesSrc = readFileSync(SITES_FILE, 'utf8');
  const toml = readFileSync(WRANGLER_FILE, 'utf8');
  const siteThere = hasSite(sitesSrc, o.key);
  const envThere = hasEnv(toml, n.env);
  const nameTaken = !siteThere && new RegExp(`^    name: ${q(o.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')},`, 'm').test(sitesSrc);
  if (nameTaken) {
    console.error(`Refusing: another site is already called ${q(o.name)}.`);
    process.exit(1);
  }

  console.log(`Site "${o.key}" (${o.name})`);
  console.log(`  Worker   ${n.worker}  →  ${n.url}`);
  console.log(`  Home     ${o.template ?? 'shop'} template`);
  console.log(`  D1       ${n.db}`);
  console.log(`  R2       ${n.bucket}`);
  console.log('  Stripe   live setup when ready: docs/RUNBOOK.md (Stripe Connect for hosted shops)');
  console.log(`  ${SITES_FILE}: ${siteThere ? 'already listed, kept as is' : 'entry added'}`);
  console.log(`  ${WRANGLER_FILE}: ${envThere ? `[env.${n.env}] already there, kept as is` : `[env.${n.env}] added`}`);
  // Worked out before anything is made, so a bad --look or an old site that doesn't answer stops here.
  const look = siteLook(o);
  const t = look.theme;
  console.log(`  Look     ${t ? `${t.palette} palette${t.accent ? `, accent ${t.accent}` : ''}, ${t.fonts} fonts, ${t.buttons} buttons` : 'none'} (${look.source})`);
  for (const r of look.reasons) console.log(`             ${r}`);
  for (const g of look.gaps) console.log(`             Not carried over: ${g}`);

  if (!o.apply) {
    if (!siteThere) console.log(`\n--- ${SITES_FILE} ---\n${siteEntry(o)}`);
    if (!envThere) console.log(`\n--- ${WRANGLER_FILE} ---${envBlock({ ...o, dbId: '<made by wrangler d1 create>' })}`);
    console.log('\nDry run: nothing created. Add --apply to do it.');
    return;
  }

  step(`D1 database ${n.db}`);
  let dbId = d1Id(n.db);
  if (dbId) console.log(`  already exists (${dbId})`);
  else {
    wrangler(['d1', 'create', n.db, '--location', 'wnam'], { stdio: ['ignore', 'ignore', 'inherit'] });
    dbId = d1Id(n.db);
    if (!dbId) throw new Error(`wrangler did not create ${n.db}`);
    console.log(`  created (${dbId})`);
  }

  step(`R2 bucket ${n.bucket}`);
  if (bucketExists(n.bucket)) console.log('  already exists');
  else {
    wrangler(['r2', 'bucket', 'create', n.bucket], { stdio: ['ignore', 'ignore', 'inherit'] });
    console.log('  created');
  }

  step('Config');
  if (!siteThere) writeFileSync(SITES_FILE, insertSiteEntry(sitesSrc, siteEntry(o)));
  if (!envThere) writeFileSync(WRANGLER_FILE, toml.replace(/\n*$/, '\n') + envBlock({ ...o, dbId }));
  else if (!toml.includes(dbId)) throw new Error(`[env.${n.env}] exists but does not use database ${dbId}; fix ${WRANGLER_FILE} by hand.`);
  console.log(`  ${SITES_FILE} and ${WRANGLER_FILE} ready`);

  step('Type check and site tests');
  execFileSync('npx', ['tsc', '--noEmit'], { stdio: 'inherit' });
  execFileSync('npx', ['vitest', 'run', '__tests__/sites.test.ts'], { stdio: 'inherit' });

  step('Database migrations');
  wrangler(['d1', 'migrations', 'apply', n.db, '--remote', '--env', n.env], { stdio: ['ignore', 'ignore', 'inherit'] });
  // Its exit status is not proof: read the remote list back before the look, the answers or the deploy use it.
  const notApplied = migrationsNotApplied({
    db: n.db,
    args: queryArgs(n.db, n.env).slice(1),
    local: readdirSync('migrations'),
    run: (args) => wrangler(args),
    applyCommand: `CLOUDFLARE_ACCOUNT_ID=${ACCOUNT_ID} npx wrangler d1 migrations apply ${n.db} --remote --env ${n.env}`,
  });
  if (notApplied) throw new Error(notApplied);
  console.log('  applied (checked against the remote list)');

  if (look.sql) {
    step('Starting look');
    wrangler(['d1', 'execute', n.db, '--remote', '--env', n.env, '--command', look.sql], { stdio: ['ignore', 'ignore', 'inherit'] });
    console.log(`  saved (${look.source}); the owner can change it in Admin → Pages → Site style`);
  }

  if (o.profile) {
    step('Get started answers');
    wrangler(['d1', 'execute', n.db, '--remote', '--env', n.env, '--command', profileSql(readFileSync(o.profile, 'utf8'))], { stdio: ['ignore', 'ignore', 'inherit'] });
    console.log(`  started from ${o.profile}`);
  }

  // The site list is compiled into the build, so a new site always gets a fresh build.
  step('Build and deploy (this site only)');
  execFileSync('bash', ['scripts/deploy-staging.sh', o.key], { stdio: 'inherit', env: { ...env, NO_BUILD: '' } });

  step('Login secret');
  const secrets = wrangler(['secret', 'list', '--env', n.env]);
  if (secrets.includes('"AUTH_SECRET"')) console.log('  AUTH_SECRET already set');
  else {
    execFileSync('npx', ['wrangler', 'secret', 'put', 'AUTH_SECRET', '--env', n.env], {
      input: randomBytes(32).toString('base64'),
      stdio: ['pipe', 'ignore', 'inherit'],
      env,
    });
    console.log('  AUTH_SECRET set (random, not stored anywhere else)');
  }

  // The client's way into the editor: an owner login with a temporary password, printed once.
  step('Preview editor login');
  execFileSync('npx', ['tsx', 'scripts/preview-owner.ts', o.key], { stdio: 'inherit', env });

  console.log(`
Done: ${n.url}, an open preview (PREVIEW = "open"); its Go Live switch stays off.
Next:
  1. Send the client the editor login above. A new password any time: npx tsx scripts/preview-owner.ts ${o.key}
  2. Logo, policies and address: the TODOs in ${SITES_FILE}, then bash scripts/deploy-staging.sh ${o.key}
  3. Checkout: follow Stripe Connect for hosted shops in docs/RUNBOOK.md, using --env ${n.env}.
  4. Commit ${SITES_FILE} and ${WRANGLER_FILE}.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (e) {
    console.error(`\nStopped: ${e.message}\nEverything made so far is kept; fix the problem and run the same command again.`);
    process.exit(1);
  }
}
