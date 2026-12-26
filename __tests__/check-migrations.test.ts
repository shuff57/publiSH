// The deploy guard (scripts/check-migrations.mjs): every deploy checks the D1 of each Worker it deploys, before
// building, and only ever reads. Code that uses a new table (0087's email_suppressed on every sign-up and email_sends
// in Delete my account) must never reach a database without it.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import * as guard from '../scripts/check-migrations.mjs';

const root = process.cwd();
const toml = readFileSync(path.join(root, 'wrangler.toml'), 'utf8');
const local = readdirSync(path.join(root, 'migrations'));
const latest = local.filter((f: string) => /^\d{4}_.+\.sql$/.test(f)).sort().at(-1)!;
const result = (rows: Record<string, unknown>[]) => JSON.stringify([{ results: rows, success: true, meta: {} }]);
const applied = (names: string[]) => result(names.map((name) => ({ name })));
const rename = '0137_rename_4u3d_site_key.sql';
const domains = '0140_shop_domains.sql';
const all = local.filter((f: string) => f.endsWith('.sql'));
const stagingEnvs = [...toml.matchAll(/^\[env\.([a-z0-9-]+-staging)\]$/gm)].map((m) => m[1]);

describe('which database each deploy checks', () => {
  it('reads the D1 bound in wrangler.toml for each env', () => {
    expect(guard.d1NameFor(toml, 'production')).toBe('3d4u');
    expect(guard.d1NameFor(toml, null)).toBe('3d4u');
    expect(guard.d1NameFor(toml, 'staging')).toBe('3d4u-staging');
    expect(guard.d1NameFor(toml, 'showcase')).toBe('publish-demo');
    expect(guard.d1NameFor(toml, 'no-such-env')).toBeNull();
    for (const env of stagingEnvs) expect(guard.d1NameFor(toml, env), env).toBe(env);
  });

  it('lists every configured D1 for a shared migration', () => {
    const inventory = guard.d1Inventory(toml);
    expect(inventory).toHaveLength([...toml.matchAll(/^database_name\s*=/gm)].length);
    expect(inventory).toContainEqual({ env: 'showcase-stage', db: 'publish-staging' });
    expect(inventory).toContainEqual({ env: 'example-staging', db: 'example-staging' });
  });

  it('disables Version URLs for every D1 environment and keeps the main workers.dev routes', () => {
    for (const { env } of guard.d1Inventory(toml)) {
      const section = env === 'production' ? toml : toml.split(`\n[env.${env}]\n`)[1];
      const settings = section.split('\n[')[0];
      expect(settings, env).toMatch(/^preview_urls = false$/m);
      // A production Worker has no workers.dev address: the top level, and a client's own [env.<key>] beside its test copy.
      const isProduction = env === 'production' || toml.includes(`[env.${env}-staging]`);
      expect(settings, env).toContain(`workers_dev = ${!isProduction}`);
    }
  });

  it('reads --env, repeatable; none means production', () => {
    expect(guard.readEnvs([])).toEqual(['production']);
    expect(guard.readEnvs(['--env', 'staging', '--env', 'showcase'])).toEqual(['staging', 'showcase']);
    expect(() => guard.readEnvs(['--env', 'Bad;rm'])).toThrow();
    expect(() => guard.readEnvs(['staging'])).toThrow();
  });
});

describe('the check', () => {
  const run = (answers: Record<string, string | Error>) => {
    const calls: string[][] = [];
    return {
      calls,
      run: (args: string[]) => {
        calls.push(args);
        const a = answers[args[3]];
        if (a instanceof Error) throw a;
        return a;
      },
    };
  };

  it('passes when every targeted database has every migration and only reads history before 0137', () => {
    const all = local.filter((f: string) => f.endsWith('.sql') && f !== rename && f !== domains);
    const r = run({ '3d4u-staging': applied(all), 'publish-demo': applied(all) });
    expect(guard.check(['staging', 'showcase'], { toml, local: all, run: r.run })).toEqual([]);
    expect(r.calls).toHaveLength(2);
    for (const args of r.calls) {
      expect(args.slice(0, 3)).toEqual(['wrangler', 'd1', 'execute']);
      expect(args).toContain('--remote');
      const sql = args[args.indexOf('--command') + 1];
      expect(sql).toMatch(/^SELECT name FROM d1_migrations\b/);
      expect(args.join(' ')).not.toMatch(/\b(apply|INSERT|UPDATE|DELETE|CREATE|DROP|ALTER)\b|--file/i);
    }
    expect(r.calls[0]).toContain('--env');
    expect(guard.queryArgs('3d4u', 'production')).not.toContain('--env');
  });

  it('checks the marker and ledger for every D1 binding when 0137 is recorded', () => {
    const inventory: { env: string; db: string }[] = guard.d1Inventory(toml);
    // Counted from the file's own binding headers: the public copy has fewer sites.
    const headers = toml.match(/^\[\[(?:env\.[\w-]+\.)?d1_databases\]\]/gm) ?? [];
    expect(headers.length).toBeGreaterThan(1);
    expect(inventory).toHaveLength(headers.length);
    const calls: string[][] = [];
    expect(guard.check(inventory.map(({ env }) => env), { toml, local, run: (args: string[]) => {
      calls.push(args);
      const sql = args[args.indexOf('--command') + 1];
      if (sql.includes('d1_migrations')) return applied([...all, rename]);
      if (sql.includes('pragma_table_info')) return result([{ manual: 1, managed: 0 }]);
      expect(sql).toMatch(/^SELECT\s/);
      expect(sql).toContain('SELECT had_row FROM site_key_4u3d_migrated WHERE applied = 1');
      expect(sql).toContain("FROM hosted_sites WHERE site_key = '3d4u'");
      expect(sql).toContain("FROM hosted_sites WHERE site_key = '4u3d'");
      const hadRow = args[3] === 'example-staging' ? 0 : 1;
      return result([{ had_row: hadRow, old_key: 0, new_key: hadRow }]);
    } })).toEqual([]);
    expect(calls).toHaveLength(headers.length * 3);
    for (const [index, { db, env }] of inventory.entries()) {
      const args = guard.queryArgs(db, env);
      expect(calls[index * 3]).toEqual(args);
      const verify = calls[index * 3 + 1];
      args[args.indexOf('--command') + 1] = verify[verify.indexOf('--command') + 1];
      expect(verify).toEqual(args);
      expect(calls[index * 3 + 2].join(' ')).toContain("pragma_table_info('shop_domain_setup')");
    }
  });

  it.each([
    [{ manual: 0, managed: 1 }, 'earlier managed-domain schema'],
    [{ manual: 0, managed: 0 }, 'current manual-domain schema is missing'],
  ])('blocks a database that recorded a different 0140 schema (%s)', (state, message) => {
    const args = guard.queryArgs('example', 'example');
    const problem = guard.databaseProblem(args, { local, run: (query: string[]) => {
      if (query === args) return applied(all);
      if (query.join(' ').includes('pragma_table_info')) return result([state]);
      return result([{ had_row: 0, old_key: 0, new_key: 0 }]);
    } });
    expect(problem).toContain(message);
  });

  it.each([
    [result([{ had_row: null, old_key: 0, new_key: 1 }]), 'missing or invalid site_key_4u3d_migrated marker row'],
    [result([{ had_row: 1, old_key: 1, new_key: 0 }]), 'stale 3d4u row'],
    [result([{ had_row: 1, old_key: 1, new_key: 1 }]), 'both 3d4u and 4u3d rows'],
    [result([{ had_row: 1, old_key: 0, new_key: 0 }]), 'missing 4u3d row'],
    [new Error('no such table: site_key_4u3d_migrated'), 'could not verify marker and ledger'],
    [new Error('no such column: had_row'), 'could not verify marker and ledger'],
    [result([]), 'could not verify marker and ledger'],
    [new Error('database unreachable'), 'could not verify marker and ledger'],
  ])('blocks deployment when 0137 is recorded with an invalid state (%s)', (answer, error) => {
    // A must also detect an earlier draft, even though its checkout omits 0137.
    const compatibility = all.filter((f) => f !== rename);
    const args = guard.queryArgs('publish-demo', 'showcase');
    const problem = guard.databaseProblem(args, { local: compatibility, run: (query: string[]) => {
      if (query === args) return applied([...compatibility, rename]);
      if (answer instanceof Error) throw answer;
      return answer;
    } });
    expect(problem).toContain(error);
  });

  it('refuses a database missing the newest migration, one it cannot read, and an env with no D1', () => {
    const behind = all.filter((f: string) => f !== latest);
    const r = run({ '3d4u-staging': applied(behind), 'publish-demo': new Error('no such table: d1_migrations') });
    const problems = guard.check(['staging', 'showcase', 'nowhere'], { toml, local, run: (args: string[]) => {
      const sql = args[args.indexOf('--command') + 1];
      if (sql.includes('d1_migrations')) return r.run(args);
      if (sql.includes('pragma_table_info')) return result([{ manual: 1, managed: 0 }]);
      return result([{ had_row: 1, old_key: 0, new_key: 1 }]);
    } });
    expect(problems).toHaveLength(3);
    expect(problems[0]).toContain(latest);
    expect(problems[1]).toMatch(/could not read/);
    expect(problems[2]).toMatch(/no D1/);
    // A failed query in the JSON is a refusal too, never "up to date".
    expect(() => guard.appliedFromJson(JSON.stringify([{ results: [], success: false }]))).toThrow();
  });

  it('lists pending files in order, ignoring anything that is not a migration', () => {
    expect(guard.pendingFrom(['0001_a.sql'], ['0003_c.sql', '0001_a.sql', '0002_b.sql', 'README.md'])).toEqual(['0002_b.sql', '0003_c.sql']);
  });

  it('requires the shared Cloudflare domain migration on publish-demo and the shop D1 before rollout', () => {
    const oauth = '0141_shop_domain_cloudflare.sql';
    expect(all).toContain(oauth);
    const previous = all.filter((name) => name !== oauth);
    const pending = guard.check(['showcase', 'production'], { toml, local, run: (args: string[]) => {
      const sql = args[args.indexOf('--command') + 1];
      if (sql.includes('d1_migrations')) return applied(previous);
      if (sql.includes('pragma_table_info')) return result([{ manual: 1, managed: 0 }]);
      return result([{ had_row: 0, old_key: 0, new_key: 0 }]);
    } });
    expect(pending).toHaveLength(2);
    expect(pending[0]).toContain('publish-demo');
    expect(pending[1]).toContain('3d4u');
    for (const problem of pending) expect(problem).toContain(oauth);
  });
});

describe('every deploy script runs it before building', () => {
  const before = (file: string, guardLine: RegExp) => {
    const sh = readFileSync(path.join(root, 'scripts', file), 'utf8');
    const at = sh.search(guardLine);
    expect(at, `${file} runs the check`).toBeGreaterThan(-1);
    expect(at, `${file} checks before building`).toBeLessThan(sh.indexOf('opennextjs-cloudflare build'));
    return sh;
  };
  it('production, each staging site, and publiSH’s own Workers', () => {
    before('deploy-prod.sh', /^node scripts\/check-migrations\.mjs$/m);
    const staging = before('deploy-staging.sh', /^node scripts\/check-migrations\.mjs "\$\{ENV_ARGS\[@\]\}"$/m);
    expect(staging).toMatch(/for s in "\$\{SITES\[@\]\}"; do ENV_ARGS\+=\(--env "\$\(env_of "\$s"\)"\); done/);
    before('deploy-demo.sh', /^node scripts\/check-migrations\.mjs --env "\$ENV"$/m);
  });
});
