#!/usr/bin/env tsx
/**
 * Seed script: creates initial admin user in D1.
 * Run with: npx tsx scripts/seed.ts [--remote | --staging | --site <key>]   (default: local D1)
 *   --site <key>: another site's staging database (scripts/new-site.mjs), e.g. --site example
 * Requires ADMIN_EMAIL and ADMIN_PASSWORD env vars.
 *
 * Schema/product seeds are handled by `wrangler d1 migrations apply 3d4u --local`.
 */

import { execFileSync } from 'child_process';
import { siteTarget } from './site-target';

const ITERATIONS = 100_000;
const HASH_BYTES = 32;
const SALT_BYTES = 16;

function bufferToHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function hashPassword(password: string): Promise<{ hash: string; salt: string }> {
  const saltArray = new Uint8Array(SALT_BYTES);
  crypto.getRandomValues(saltArray);
  const saltBuffer = saltArray.buffer;

  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const hashBuffer = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: saltBuffer, iterations: ITERATIONS, hash: 'SHA-256' },
    keyMaterial,
    HASH_BYTES * 8
  );

  return {
    hash: bufferToHex(hashBuffer),
    salt: bufferToHex(saltBuffer),
  };
}

async function main() {
  const email = process.env.ADMIN_EMAIL;
  const password = process.env.ADMIN_PASSWORD;

  if (!email || !password) {
    console.error('Error: ADMIN_EMAIL and ADMIN_PASSWORD env vars are required');
    process.exit(1);
  }

  // --remote = production, --staging = the staging copy, default = local. Remote databases are
  // migrated separately (docs/RUNBOOK.md 11), so only the local one is migrated here.
  const remote = process.argv.includes('--remote');
  const staging = process.argv.includes('--staging');
  const site = siteTarget(process.argv);
  const target = site ?? (staging ? ['3d4u-staging', '--remote', '--env', 'staging'] : remote ? ['3d4u', '--remote'] : ['3d4u', '--local']);
  const env = { ...process.env, CLOUDFLARE_ACCOUNT_ID: 'YOUR_CLOUDFLARE_ACCOUNT_ID' };

  if (!remote && !staging && !site) {
    console.log('Applying migrations...');
    execFileSync('npx', ['wrangler', 'd1', 'migrations', 'apply', '3d4u', '--local'], {
      stdio: 'inherit',
      cwd: process.cwd(),
    });
  }

  // Hash the admin password
  console.log('Hashing admin password...');
  const { hash, salt } = await hashPassword(password);

  // Insert admin user (INSERT OR IGNORE = idempotent)
  const sql = `INSERT OR IGNORE INTO admin_users (email, password_hash, salt) VALUES ('${email.replace(/'/g, "''")}', '${hash}', '${salt}');`;
  console.log('Creating admin user...');
  // Output piped and dropped: wrangler echoes the command, which holds the hash.
  execFileSync('npx', ['wrangler', 'd1', 'execute', ...target, `--command=${sql}`], {
    stdio: ['ignore', 'pipe', 'inherit'],
    cwd: process.cwd(),
    env,
  });

  console.log('\n✅ Seed complete!');
  console.log(`   Admin: ${email}`);
}

main().catch((err: unknown) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
