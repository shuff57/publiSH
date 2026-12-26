#!/usr/bin/env tsx
/**
 * Gives a client their preview's editor: an owner login on site <key>'s staging copy
 * (scripts/new-site.mjs) with a new temporary password, printed here and kept sealed on the owner board
 * (lib/preview-login.ts) so the owner can see it again and resend it.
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
import { randomBytes, randomInt } from 'node:crypto';
import { hashPassword } from '../lib/auth/password';
import { servingEnv } from './forwarder-config';
import { siteTarget } from './site-target';
import { namesFor } from './new-site.mjs';
import { previewEmail } from '../lib/preview';
import { readFileSync } from 'node:fs';
import { sealPassword, storePreviewLoginSql } from '../lib/preview-login';
import { SITES } from '../lib/sites';

/** The owner boards (publiSH's Workers) and their databases, where the password is kept to show again. */
const BOARDS = [
  { env: 'showcase', db: 'publish-demo', name: 'the owner board' },
  { env: 'showcase-stage', db: 'publish-staging', name: 'publiSH staging’s board' },
];

/** A board's public key from wrangler.toml ([env.<env>.vars] PREVIEW_LOGIN_PUBLIC_KEY), or null when it has none yet. */
export function boardPublicKey(toml: string, env: string): string | null {
  const start = toml.indexOf(`[env.${env}.vars]`);
  if (start === -1) return null;
  const rest = toml.slice(start + 1);
  const section = rest.slice(0, rest.search(/\n\[/) === -1 ? undefined : rest.search(/\n\[/));
  return /^PREVIEW_LOGIN_PUBLIC_KEY\s*=\s*"([A-Za-z0-9+/=]+)"/m.exec(section)?.[1] ?? null;
}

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

/** Reserve the preview editor login without an initial password anyone can use. Repeats preserve the existing login. */
export function seedPreviewOwnerSql(key: string): string {
  const email = previewEmail(key).replace(/'/g, "''");
  return `INSERT OR IGNORE INTO admin_users (email, password_hash, salt) VALUES ('${email}', '${randomBytes(32).toString('hex')}', '${randomBytes(16).toString('hex')}');`;
}

async function main() {
  const argv = process.argv.slice(2);
  const key = argv[0];
  if (!key || key.startsWith('--') || key === '4u3d' || key === '3d4u' || key.endsWith('-staging')) {
    console.error('Usage: npx tsx scripts/preview-owner.ts <key> [--email owner@example.com]  (a site made by new-site, not 4U3D)');
    process.exit(1);
  }
  const at = argv.indexOf('--email');
  const email = at >= 0 ? argv[at + 1] : previewEmail(key);
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    console.error('--email must be an email address.');
    process.exit(1);
  }
  const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  // A site with its own production Worker ([env.<key>], D1 <key>) keeps its owner sign-in there, not on its test copy.
  const target = servingEnv(toml, key) === key ? [key, '--remote', '--env', key] : siteTarget(['--site', key])!;
  const password = tempPassword();
  const creds = await hashPassword(password);
  // Output dropped: wrangler echoes the command, which holds the hash.
  execFileSync('npx', ['wrangler', 'd1', 'execute', ...target, `--command=${upsertOwnerSql(email, creds)}`], {
    stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: 'YOUR_CLOUDFLARE_ACCOUNT_ID' },
  });
  // Kept on every board that has a key, so the owner can see it again and resend it (lib/preview-login.ts).
  const kept: string[] = [];
  for (const b of BOARDS) {
    const pub = boardPublicKey(toml, b.env);
    if (!pub) continue;
    // The password is already changed on the site, so a board that can't be reached must not stop it being printed.
    try {
      execFileSync('npx', ['wrangler', 'd1', 'execute', b.db, '--remote', '--env', b.env, `--command=${storePreviewLoginSql(key, await sealPassword(pub, password))}`], {
        stdio: ['ignore', 'ignore', 'inherit'],
        env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: 'YOUR_CLOUDFLARE_ACCOUNT_ID' },
      });
      kept.push(b.name);
    } catch {
      console.error(`Could not keep it on ${b.name} (its database may need migration 0067).`);
    }
  }
  const url = (SITES as Record<string, { legal: { siteUrl: string } }>)[key]?.legal.siteUrl ?? namesFor(key).url;
  console.log(`\nPreview editor for ${key}:\n  Sign in  ${url}/admin\n  Email    ${email}\n  Password ${password}\n\n${kept.length ? `Kept (sealed) on ${kept.join(' and ')}, to see again and resend.` : 'Shown once: no owner board has a key to keep it yet.'} Run this again for a new one; the old one stops working.`);
}

if (process.argv[1]?.endsWith('preview-owner.ts')) {
  main().catch((err: unknown) => {
    console.error('Stopped:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
