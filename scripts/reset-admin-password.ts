#!/usr/bin/env tsx
/**
 * Reset an existing admin's password in D1. Prompts for the password with
 * hidden input so it never lands in shell history or env vars.
 *
 *   npx tsx scripts/reset-admin-password.ts <admin-email>            # local DB
 *   npx tsx scripts/reset-admin-password.ts <admin-email> --remote   # production
 *   npx tsx scripts/reset-admin-password.ts <admin-email> --staging  # staging copy on workers.dev
 *   npx tsx scripts/reset-admin-password.ts <admin-email> --site example  # another site's staging copy
 *
 * Updates only an existing admin_users row; it never creates one.
 *
 * Admins sign in with LeftHandDev now, which owns their password (reset it there). This script only matters
 * while the old password sign-in is still on (PASSWORD_LOGIN is not "off", lib/auth/grace.ts), e.g. local dev.
 */

import { execFileSync } from 'child_process';
import { createInterface } from 'readline';
import { hashPassword } from '../lib/auth/password';
import { D1_PROD_NAME, D1_STAGING_NAME, siteTarget } from './site-target';

const MIN_LENGTH = 12;

function ask(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    // Suppress echo of the typed characters, but still show the prompt text.
    (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = (s: string) => {
      if (s.includes(question)) process.stdout.write(s);
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}

async function main() {
  const email = process.argv[2]?.trim().toLowerCase();
  const remote = process.argv.includes('--remote');
  const staging = process.argv.includes('--staging');
  const site = siteTarget(process.argv);

  if (!email || email.startsWith('--')) {
    console.error('Usage: npx tsx scripts/reset-admin-password.ts <admin-email> [--remote | --staging | --site <key>]');
    process.exit(1);
  }
  if (!process.stdin.isTTY) {
    console.error('Error: run this in an interactive terminal so the password can be typed hidden.');
    process.exit(1);
  }

  const password = await ask(`New password for ${email} (min ${MIN_LENGTH} chars): `);
  if (password.length < MIN_LENGTH) {
    console.error(`Error: password must be at least ${MIN_LENGTH} characters.`);
    process.exit(1);
  }
  const confirm = await ask('Confirm password: ');
  if (confirm !== password) {
    console.error('Error: passwords do not match.');
    process.exit(1);
  }

  const { hash, salt } = await hashPassword(password);
  // hash/salt are hex; the email is escaped for the single-quoted literal.
  const sql =
    `UPDATE admin_users SET password_hash = '${hash}', salt = '${salt}' ` +
    `WHERE lower(email) = '${email.replace(/'/g, "''")}';`;

  const out = execFileSync(
    'npx',
    [
      'wrangler', 'd1', 'execute',
      ...(site ?? (staging ? [D1_STAGING_NAME, '--remote', '--env', 'staging'] : [D1_PROD_NAME, remote ? '--remote' : '--local'])),
      '--json', `--command=${sql}`,
    ],
    { cwd: process.cwd(), encoding: 'utf8', env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: 'YOUR_CLOUDFLARE_ACCOUNT_ID' } }
  );
  const changes = JSON.parse(out.slice(out.indexOf('[')))[0]?.meta?.changes;
  if (changes !== 1) {
    console.error(`No admin row updated (changes=${changes}). Check the email.`);
    process.exit(1);
  }
  console.log(`Password updated for ${email} (${site ? `${site[0]}` : staging ? 'staging' : remote ? 'production' : 'local'}).`);
  console.log('Note: it only works while PASSWORD_LOGIN is not "off". Admins sign in with LeftHandDev.');
}

main().catch((err: unknown) => {
  console.error('Reset failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
