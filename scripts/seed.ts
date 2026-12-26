#!/usr/bin/env tsx
/**
 * Seed script: creates initial admin user in D1.
 * Run with: npx tsx scripts/seed.ts [--remote | --staging | --site <key>]   (default: local D1)
 *   --site <key>: another site's staging database (scripts/new-site.mjs), e.g. --site example
 * Requires ADMIN_EMAIL. ADMIN_PASSWORD is optional: admins sign in with LeftHandDev (Rauthy group
 * site's `adminGroup`, for 4U3D `3d4u-admin`, else `<SITE>-admin`, plus this row). Give it for local dev, where the password sign-in works
 * until PASSWORD_LOGIN=off (lib/auth/grace.ts); without it the row gets a random password nobody knows.
 *
 * Schema/product seeds are handled by `wrangler d1 migrations apply 3d4u --local` (4U3D's D1 keeps its name 3d4u).
 */

import { execFileSync } from 'child_process';
import { hashPassword } from '../lib/auth/password';
import { insertAdminSql, randomPasswordCredentials } from './admin-seed';
import { D1_PROD_NAME, D1_STAGING_NAME, siteTarget } from './site-target';

async function main() {
  const email = process.env.ADMIN_EMAIL;
  const password = process.env.ADMIN_PASSWORD;

  if (!email) {
    console.error('Error: the ADMIN_EMAIL env var is required (ADMIN_PASSWORD is optional)');
    process.exit(1);
  }

  // --remote = production, --staging = the staging copy, default = local. Remote databases are
  // migrated separately (docs/RUNBOOK.md 11), so only the local one is migrated here.
  const remote = process.argv.includes('--remote');
  const staging = process.argv.includes('--staging');
  const site = siteTarget(process.argv);
  const target = site ?? (staging ? [D1_STAGING_NAME, '--remote', '--env', 'staging'] : remote ? [D1_PROD_NAME, '--remote'] : [D1_PROD_NAME, '--local']);
  const env = { ...process.env, CLOUDFLARE_ACCOUNT_ID: 'YOUR_CLOUDFLARE_ACCOUNT_ID' };

  if (!remote && !staging && !site) {
    console.log('Applying migrations...');
    execFileSync('npx', ['wrangler', 'd1', 'migrations', 'apply', D1_PROD_NAME, '--local'], {
      stdio: 'inherit',
      cwd: process.cwd(),
    });
  }

  // Hash the admin password (or, with none given, a random one nobody knows: LeftHandDev signs this admin in)
  console.log(password ? 'Hashing admin password...' : 'No ADMIN_PASSWORD: storing a random password nobody knows.');
  const creds = password ? await hashPassword(password) : await randomPasswordCredentials();

  // Insert admin user (INSERT OR IGNORE = idempotent)
  const sql = insertAdminSql(email, creds);
  console.log('Creating admin user...');
  // Output piped and dropped: wrangler echoes the command, which holds the hash.
  execFileSync('npx', ['wrangler', 'd1', 'execute', ...target, `--command=${sql}`], {
    stdio: ['ignore', 'pipe', 'inherit'],
    cwd: process.cwd(),
    env,
  });

  console.log('\n✅ Seed complete!');
  console.log(`   Admin: ${email}`);
  if (!password) console.log('   Sign in with LeftHandDev: the account must be in the Rauthy group "<SITE>-admin" and have a verified email.');
}

main().catch((err: unknown) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
