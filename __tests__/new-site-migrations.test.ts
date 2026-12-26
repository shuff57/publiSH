// Making a site (scripts/new-site.mjs, scripts/provision-site.ts) reads the remote migration list back after
// `wrangler d1 migrations apply` and stops before the starting look, the Get started answers or any deploy unless
// every local migration is there. On 2026-12-11 timetrial-staging stopped at 0057 while the apply reported success,
// and the site was deployed on a half-built schema. Made-up site names only (__tests__/helpers/test-sites.ts).
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { migrationsNotApplied, queryArgs } from '../scripts/check-migrations.mjs';

const root = process.cwd();
const local: string[] = readdirSync(path.join(root, 'migrations'));
const all = local.filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort();
const db = 'testcandles-staging';
const applyCommand = `npx wrangler d1 migrations apply ${db} --remote --env ${db}`;
const table = (names: string[]) => JSON.stringify([{ results: names.map((name) => ({ name })), success: true, meta: {} }]);

/** A fake wrangler: records each call and answers with `answer` (thrown when it is an Error). */
function fake(answer: string | Error) {
  const calls: string[][] = [];
  return {
    calls,
    run: (args: string[]) => {
      calls.push(args);
      if (answer instanceof Error) throw answer;
      const sql = args[args.indexOf('--command') + 1];
      if (sql.includes('site_key_4u3d_migrated')) return JSON.stringify([{ results: [{ had_row: 0, old_key: 0, new_key: 0 }], success: true }]);
      if (sql.includes('pragma_table_info')) return JSON.stringify([{ results: [{ manual: 1, managed: 0 }], success: true }]);
      return answer;
    },
  };
}
const verify = (answer: string | Error) => {
  const f = fake(answer);
  const args = queryArgs(db, db).slice(1);
  return { result: migrationsNotApplied({ db, args, local, run: f.run, applyCommand }), calls: f.calls };
};

describe('the check after migrations apply', () => {
  it('passes when the remote has every local migration, using read-only SELECTs', () => {
    const { result, calls } = verify(table(all));
    expect(result).toBeNull();
    expect(calls).toHaveLength(1 + all.filter((name) => /^0137_|^0140_/.test(name)).length);
    expect(calls[0].slice(0, 3)).toEqual(['d1', 'execute', db]);
    expect(calls[0]).toContain('--remote');
    expect(calls[0][calls[0].indexOf('--command') + 1]).toMatch(/^SELECT name FROM d1_migrations\b/);
    for (const args of calls) {
      expect(args[args.indexOf('--command') + 1]).toMatch(/^SELECT\b/);
      expect(args.join(' ')).not.toMatch(/\b(apply|list|INSERT|UPDATE|DELETE|CREATE|DROP|ALTER)\b|--file/i);
    }
  });

  it('refuses when one migration is missing, naming it and the command that applies it', () => {
    const missing = all[all.length - 2];
    const result = verify(table(all.filter((f) => f !== missing))).result;
    expect(result).toContain(db);
    expect(result).toContain(`unapplied remote migrations: ${missing}`);
    expect(result).toContain(applyCommand);
    expect(result).toMatch(/Nothing was deployed/);
  });

  it('refuses when the list stops part-way, as timetrial-staging did at 0057', () => {
    const upTo57 = all.filter((f) => f < '0058_');
    const result = verify(table(upTo57)).result;
    expect(result).toContain(all.find((f) => f.startsWith('0058_')));
    expect(result).toContain(all.at(-1));
  });

  it('refuses when the answer cannot be read, never treating it as up to date', () => {
    for (const answer of [
      'not json at all',
      JSON.stringify([{ results: [], success: false }]),
      JSON.stringify([{ success: true, meta: {} }]),
      new Error('no such table: d1_migrations'),
    ]) {
      const result = verify(answer).result;
      expect(result, String(answer)).not.toBeNull();
      expect(result, String(answer)).toContain(applyCommand);
    }
    expect(verify('not json at all').result).toMatch(/could not read the remote migration list/);
    expect(verify(new Error('no such table: d1_migrations')).result).toMatch(/no such table/);
  });
});

describe('both scripts run it straight after the apply, before anything else uses the database', () => {
  const order = (file: string, apply: RegExp, after: (string | RegExp)[]) => {
    const src = readFileSync(path.join(root, 'scripts', file), 'utf8');
    const applyAt = src.search(apply);
    const verifyAt = src.indexOf('migrationsNotApplied({');
    const stopAt = src.search(/if \(notApplied\) (throw new Error\(notApplied\)|\{\n\s+console\.error\(.*notApplied.*\);\n\s+process\.exit\(1\);)/);
    expect(applyAt, `${file} applies migrations`).toBeGreaterThan(-1);
    expect(verifyAt, `${file} checks after applying`).toBeGreaterThan(applyAt);
    expect(stopAt, `${file} stops when they are missing`).toBeGreaterThan(verifyAt);
    for (const later of after) {
      const at = typeof later === 'string' ? src.indexOf(later) : src.search(later);
      expect(at, `${file}: ${later}`).toBeGreaterThan(stopAt);
    }
    return src;
  };

  it('new-site.mjs: before the starting look, the answers and deploy-staging.sh', () => {
    const src = order('new-site.mjs', /wrangler\(\['d1', 'migrations', 'apply', n\.db, '--remote', '--env', n\.env\]/, [
      "step('Starting look')",
      "step('Get started answers')",
      "'scripts/deploy-staging.sh'",
    ]);
    expect(src).toMatch(/args: queryArgs\(n\.db, n\.env\)\.slice\(1\)/);
    expect(src).toMatch(/applyCommand: `CLOUDFLARE_ACCOUNT_ID=\$\{ACCOUNT_ID\} npx wrangler d1 migrations apply \$\{n\.db\} --remote --env \$\{n\.env\}`/);
  });

  it('provision-site.ts: before its own deploy, the answers and the look', () => {
    const src = order('provision-site.ts', /wrangler\(\['d1', 'migrations', 'apply', env, '--remote'\], \{ config: cfg \}\)/, [
      "wrangler(['deploy'], { config: cfg })",
      /if \(profileJson\) wrangler\(/,
      /if \(look\.sql\) wrangler\(/,
    ]);
    expect(src).toMatch(/run: \(args: string\[\]\) => wrangler\(args, \{ config: cfg \}\)/);
    expect(src).toMatch(/applyCommand: `CLOUDFLARE_ACCOUNT_ID=\$\{ACCOUNT_ID\} npx wrangler d1 migrations apply \$\{env\} --remote --config \$\{cfg\}`/);
    expect(src).toMatch(/--resume/);
  });

  it('provision-site.ts counts a wrangler run cut off by spawnSync (ENOBUFS with status 0) as a failure', () => {
    const src = readFileSync(path.join(root, 'scripts', 'provision-site.ts'), 'utf8');
    expect(src).toMatch(/if \(r\.status !== 0 \|\| r\.error \|\| r\.signal\) throw/);
    expect(src).toMatch(/maxBuffer: 64 \* 1024 \* 1024/);
  });
});
