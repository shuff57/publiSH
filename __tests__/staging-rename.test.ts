// The staging Worker is called 4u3d-staging (the business's filed name is 4U3D), and the site key is 4u3d (2026-12-21,
// stage 1). Cloudflare names stay until stage 2: the production Worker `3d4u`, the D1 databases, the R2 bucket, and the
// Rauthy client ids.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(path.join(process.cwd(), p), 'utf8');
/** The text of one wrangler.toml table, from its header to the next one that is not a sub-table. */
const section = (toml: string, header: string) => {
  const start = toml.indexOf(`\n[${header}]\n`);
  expect(start, header).toBeGreaterThan(-1);
  const rest = toml.slice(start + 1);
  const end = rest.slice(rest.indexOf('\n') + 1).search(/^\[/m);
  return end === -1 ? rest : rest.slice(0, rest.indexOf('\n') + 1 + end);
};
const toml = read('wrangler.toml');
const staging = section(toml, 'env.staging');
const stagingVars = section(toml, 'env.staging.vars');

describe('staging is 4u3d-staging', () => {
  it('the Worker and its address', () => {
    expect(staging).toMatch(/^name = "4u3d-staging"$/m);
    // NEXT_PUBLIC_SITE_URL goes with AUTH_URL: the same-origin check on admin writes (lib/same-origin.ts) reads it.
    expect(stagingVars).toMatch(/^AUTH_URL = "https:\/\/4u3d-staging\.your-account\.workers\.dev"$/m);
    expect(stagingVars).toMatch(/^NEXT_PUBLIC_SITE_URL = "https:\/\/4u3d-staging\.your-account\.workers\.dev"$/m);
  });

  it('has the new site key, and keeps the database and the bucket', () => {
    expect(stagingVars).toMatch(/^SITE = "4u3d"$/m);
    expect(toml).toMatch(/^\[vars\]\n(?:#.*\n)*SITE = "4u3d"$/m);
    expect(toml).toMatch(/\[\[env\.staging\.d1_databases\]\][^[]*database_name = "3d4u-staging"[^[]*database_id = "YOUR_D1_DATABASE_ID"/);
    expect(toml).toMatch(/\[\[env\.staging\.r2_buckets\]\][^[]*bucket_name = "3d4u-staging-images"/);
  });

  it('says why the internal names stay', () => {
    expect(staging).toMatch(/internal names/i);
  });

  it('leaves production alone', () => {
    expect(toml).toMatch(/^name = "3d4u"$/m);
    expect(toml).toMatch(/^AUTH_URL = "https:\/\/4u3d\.lefthanddev\.com"$/m);
    expect(toml).toMatch(/^NEXT_PUBLIC_SITE_URL = "https:\/\/4u3d\.lefthanddev\.com"$/m);
    expect(toml).toMatch(/database_name = "3d4u"\n/);
  });

  it('nothing else points at the old staging address', () => {
    for (const f of ['playwright.config.ts', 'e2e/README.md', 'scripts/deploy-staging.sh', 'scripts/wait-live.mjs']) {
      expect(read(f), f).not.toContain('3d4u-staging.your-account.workers.dev');
    }
    expect(read('scripts/deploy-staging.sh')).toContain('4u3d-staging');
  });
});
