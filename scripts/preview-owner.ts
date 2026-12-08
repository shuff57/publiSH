#!/usr/bin/env tsx
/**
 * Gives a client their preview's editor: an owner login on site <key>'s staging copy
 * (scripts/new-site.mjs) with a new temporary password, printed once here and stored nowhere else.
 * Running it again issues a new password; the old one stops working.
 *
 *   npx tsx scripts/preview-owner.ts <key> [--email owner@example.com]
 *
 * Without --email the login is <key>@preview.lefthanddev.com: a username only, it receives no mail.
 * Give the client's real address once they move forward. Their edits land in the preview's own
 * database, where the platform owner sees them too (and copies them to production at launch).
 * Signs in with the password form while passwords last (lib/auth/grace.ts); LeftHandDev replaces it.
 */
import { execFileSync } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { hashPassword } from '../lib/auth/password';
import { siteTarget } from './site-target';
import { namesFor } from './new-site.mjs';
import { previewEmail } from '../lib/preview';

/** No 0/O, 1/l/I: read aloud or copied off a phone without mistakes. */
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

/** Three groups of five, e.g. "k7mqp-2xvhd-r9wtn" (about 74 bits). */
export function tempPassword(): string {
  const group = () => Array.from({ length: 5 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
  return [group(), group(), group()].join('-');
}

export { previewEmail };

/** Creates the owner, or gives an existing one the new password. Hash and salt are hex; the email is escaped. */
export function upsertOwnerSql(email: string, creds: { hash: string; salt: string }): string {
  const e = email.trim().toLowerCase().replace(/'/g, "''");
  return `INSERT INTO admin_users (email, password_hash, salt) VALUES ('${e}', '${creds.hash}', '${creds.salt}') ON CONFLICT(email) DO UPDATE SET password_hash = excluded.password_hash, salt = excluded.salt;`;
}

async function main() {
  const argv = process.argv.slice(2);
  const key = argv[0];
  if (!key || key.startsWith('--') || key === '3d4u') {
    console.error('Usage: npx tsx scripts/preview-owner.ts <key> [--email owner@example.com]  (a site made by new-site, not 4U3D)');
    process.exit(1);
  }
  const at = argv.indexOf('--email');
  const email = at >= 0 ? argv[at + 1] : previewEmail(key);
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    console.error('--email must be an email address.');
    process.exit(1);
  }
  const target = siteTarget(['--site', key])!;
  const password = tempPassword();
  const creds = await hashPassword(password);
  // Output dropped: wrangler echoes the command, which holds the hash.
  execFileSync('npx', ['wrangler', 'd1', 'execute', ...target, `--command=${upsertOwnerSql(email, creds)}`], {
    stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: 'YOUR_CLOUDFLARE_ACCOUNT_ID' },
  });
  const url = namesFor(key).url;
  console.log(`\nPreview editor for ${key}:\n  Sign in  ${url}/admin\n  Email    ${email}\n  Password ${password}\n\nShown once and stored nowhere else; run this again for a new one.`);
}

if (process.argv[1]?.endsWith('preview-owner.ts')) {
  main().catch((err: unknown) => {
    console.error('Stopped:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
