// Deploy guard: refuses to deploy while a remote D1 the deploy targets has unapplied migrations. Code that reads a
// new table or INSERTs a new column (for example 0087's email_suppressed on every sign-up, or 0038
// rights_confirmed_at on POST /api/group) returns 500 on every request if it ships before its migration.
//
// Each Worker has its own D1 (wrangler.toml): the guard checks the database of every env being deployed, named
// with --env (repeatable; no --env is the top-level production Worker, D1 "3d4u"). Run by deploy-prod.sh,
// deploy-staging.sh (each site it deploys) and deploy-demo.sh, before anything is built.
//
// READ ONLY: it reads d1_migrations, then checks the schema for migrations with differing drafts.
// It never calls migrations apply or migrations list (which creates d1_migrations when it is missing).
//
// Manual run: node scripts/check-migrations.mjs [--env <wrangler env>]...
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const SITE_KEY_MIGRATION = '0137_rename_4u3d_site_key.sql';
const SHOP_DOMAIN_MIGRATION = '0140_shop_domains.sql';
const SHOP_DOMAIN_CHECK = `SELECT
  (SELECT count(*) FROM pragma_table_info('shop_domain_setup') WHERE name IN ('bare_hostname', 'dns_json', 'checked_at', 'notify_on_connect')) = 4
    AND (SELECT count(*) FROM pragma_table_info('site_domains') WHERE name IN ('shop_route_ready', 'withdrawn_at')) = 2
    AND EXISTS (SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'shop_domain_notices')
    AND EXISTS (SELECT 1 FROM sqlite_schema WHERE type = 'trigger' AND name = 'site_domains_cancel_withdrawn_setup') AS manual,
  EXISTS (SELECT 1 FROM pragma_table_info('shop_domain_setup') WHERE name IN ('mode', 'state_json'))
    OR EXISTS (SELECT 1 FROM pragma_table_info('site_domains') WHERE name IN ('alias', 'alias_cf_id', 'website_set_at')) AS managed`;
const SITE_KEY_CHECK = `SELECT
  (SELECT had_row FROM site_key_4u3d_migrated WHERE applied = 1) AS had_row,
  EXISTS (SELECT 1 FROM hosted_sites WHERE site_key = '3d4u') AS old_key,
  EXISTS (SELECT 1 FROM hosted_sites WHERE site_key = '4u3d') AS new_key`;

/** File names listed by `wrangler d1 migrations list`; it prints "No migrations to apply!" when none are pending. */
export function pendingMigrations(output) {
  if (/no migrations to apply/i.test(output)) return [];
  return [...new Set(output.match(/\b\d{4}_[A-Za-z0-9_-]+\.sql\b/g) ?? [])];
}

/**
 * The D1 database_name bound as DB for a wrangler env (null or "production": the top-level one), read from
 * wrangler.toml's text. null when the env has no D1 there.
 */
export function d1NameFor(toml, env) {
  const header = env && env !== 'production' ? `[[env.${env}.d1_databases]]` : '[[d1_databases]]';
  const lines = toml.split(/\r?\n/);
  const at = lines.findIndex((l) => l.trim() === header);
  if (at < 0) return null;
  for (const line of lines.slice(at + 1)) {
    if (/^\s*\[/.test(line)) break;
    const m = /^\s*database_name\s*=\s*"([^"]+)"/.exec(line);
    if (m) return m[1];
  }
  return null;
}

/** Every D1 configured here, including environments outside deploy-staging.sh's naming convention. */
export function d1Inventory(toml) {
  return toml.split(/(?=^\s*\[)/m).flatMap((section) => {
    const header = /^\s*\[\[(?:env\.([a-z0-9-]+)\.)?d1_databases\]\]/.exec(section);
    const name = /^\s*database_name\s*=\s*"([^"]+)"/m.exec(section);
    return header && name ? [{ env: header[1] ?? 'production', db: name[1] }] : [];
  });
}

function rowsFromJson(output) {
  const parsed = JSON.parse(output);
  const sets = Array.isArray(parsed) ? parsed : [parsed];
  if (sets.length !== 1 || sets[0]?.success !== true || !Array.isArray(sets[0].results)) throw new Error('invalid or unsuccessful query result');
  return sets[0].results;
}

/** The names in the remote d1_migrations table, from `wrangler d1 execute --json` output. */
export function appliedFromJson(output) {
  return rowsFromJson(output).map((r) => r?.name).filter((n) => typeof n === 'string');
}

/** Local migration files the remote has not applied, in order. */
export function pendingFrom(applied, local) {
  const done = new Set(applied);
  return local.filter((f) => /^\d{4}_.+\.sql$/.test(f) && !done.has(f)).sort();
}

export function readEnvs(argv) {
  const envs = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--env') {
      const e = argv[++i] ?? '';
      if (!/^[a-z0-9-]{2,60}$/.test(e)) throw new Error(`bad --env "${e}"`);
      envs.push(e);
    } else throw new Error(`unknown argument "${argv[i]}"`);
  }
  return envs.length ? envs : ['production'];
}

/** The exact (read-only) wrangler command for one env's database. */
export function queryArgs(db, env) {
  return ['wrangler', 'd1', 'execute', db, '--remote', '--json', '--command', 'SELECT name FROM d1_migrations ORDER BY id', ...(env === 'production' ? [] : ['--env', env])];
}

/**
 * One database: a failure reading or verifying migration state, or null if it passes.
 * `args` is the read-only query (queryArgs); `run` executes it.
 */
export function databaseProblem(args, { local, run }) {
  let applied;
  try {
    applied = appliedFromJson(run(args));
  } catch (err) {
    return `could not read the remote migration list (${err?.message ?? err})`;
  }
  if (applied.includes(SITE_KEY_MIGRATION)) {
    const verify = [...args];
    verify[verify.indexOf('--command') + 1] = SITE_KEY_CHECK;
    try {
      const rows = rowsFromJson(run(verify));
      const state = rows[0];
      if (rows.length !== 1 || ![state?.old_key, state?.new_key].every((n) => n === 0 || n === 1)) {
        throw new Error('unexpected marker or ledger result');
      }
      if (state.had_row !== 0 && state.had_row !== 1) return `${SITE_KEY_MIGRATION}: missing or invalid site_key_4u3d_migrated marker row`;
      if (state.old_key) return `${SITE_KEY_MIGRATION}: ${state.new_key ? 'both 3d4u and 4u3d rows' : 'stale 3d4u row'} in hosted_sites`;
      if (state.had_row && !state.new_key) return `${SITE_KEY_MIGRATION}: missing 4u3d row in hosted_sites`;
    } catch (err) {
      return `${SITE_KEY_MIGRATION}: could not verify marker and ledger (${err?.message ?? err})`;
    }
  }
  const alternative = applied.find((name) => name.startsWith('0140_') && name !== SHOP_DOMAIN_MIGRATION);
  if (alternative && local.includes(SHOP_DOMAIN_MIGRATION)) return `${SHOP_DOMAIN_MIGRATION}: conflicting migration ${alternative} is recorded`;
  if (applied.includes(SHOP_DOMAIN_MIGRATION)) {
    const verify = [...args];
    verify[verify.indexOf('--command') + 1] = SHOP_DOMAIN_CHECK;
    try {
      const [state, extra] = rowsFromJson(run(verify));
      if (extra || ![state?.manual, state?.managed].every((n) => n === 0 || n === 1)) throw new Error('unexpected schema result');
      if (state.managed) return `${SHOP_DOMAIN_MIGRATION}: the earlier managed-domain schema is present`;
      if (!state.manual) return `${SHOP_DOMAIN_MIGRATION}: the current manual-domain schema is missing`;
    } catch (err) {
      return `${SHOP_DOMAIN_MIGRATION}: could not verify the domain schema (${err?.message ?? err})`;
    }
  }
  const pending = pendingFrom(applied, local);
  return pending.length ? `unapplied remote migrations: ${pending.join(', ')}` : null;
}

/**
 * Run by scripts/new-site.mjs and scripts/provision-site.ts straight after `wrangler d1 migrations apply`, before
 * anything else writes to the database or deploys: re-reads the remote d1_migrations table, because wrangler's exit
 * status is not proof (on 2026-12-11 timetrial-staging stopped at 0057 and the run carried on, see
 * provision-site.ts). Returns null when every local migration is applied, else the refusal to print, ending with
 * `applyCommand`, the exact command that applies the rest.
 */
export function migrationsNotApplied({ db, args, local, run, applyCommand }) {
  const problem = databaseProblem(args, { local, run });
  if (!problem) return null;
  if (problem.startsWith(`${SITE_KEY_MIGRATION}:`)) {
    return `Database migration verification failed on ${db}: ${problem}.\nNothing was deployed. See the 4U3D rollout in docs/RUNBOOK.md.`;
  }
  if (problem.startsWith(`${SHOP_DOMAIN_MIGRATION}:`)) {
    return `Database migration verification failed on ${db}: ${problem}.\nNothing was deployed. See the shop domain rollout in docs/RUNBOOK.md.`;
  }
  return `Database migrations did not finish on ${db}: ${problem}.\nNothing was deployed. Apply them with:\n  ${applyCommand}`;
}

/** Checks every env; `run` executes wrangler. Returns the problems found (empty: all up to date). */
export function check(envs, { toml, local, run }) {
  const problems = [];
  for (const env of envs) {
    const db = d1NameFor(toml, env);
    if (!db) {
      problems.push(`${env}: no D1 database in wrangler.toml`);
      continue;
    }
    const problem = databaseProblem(queryArgs(db, env), { local, run });
    if (problem) problems.push(`${env} (${db}): ${problem}`);
    else console.log(`[check-migrations] ${env} (${db}) is up to date.`);
  }
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const toml = readFileSync(join(ROOT, 'wrangler.toml'), 'utf8');
  if (process.argv.length === 3 && process.argv[2] === '--inventory') {
    for (const { env, db } of d1Inventory(toml)) console.log(`${env}\t${db}`);
    process.exit(0);
  }
  const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  let envs;
  try {
    envs = readEnvs(process.argv.slice(2));
  } catch (err) {
    console.error(`[check-migrations] ${err.message}. Usage: node scripts/check-migrations.mjs [--env <wrangler env>]...`);
    process.exit(1);
  }
  const problems = check(envs, {
    toml,
    local: readdirSync(join(ROOT, 'migrations')),
    run: (args) => execFileSync(npx, args, { encoding: 'utf8', cwd: ROOT, stdio: ['ignore', 'pipe', 'inherit'] }),
  });
  if (problems.length) {
    for (const p of problems) console.error(`[check-migrations] ${p}`);
    console.error('Resolve these problems before deploying. See README "Database migrations" and the rollout sections in docs/RUNBOOK.md.');
    process.exit(1);
  }
}
