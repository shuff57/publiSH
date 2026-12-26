#!/usr/bin/env node
// Prints one hosted site's own handoff secret (lib/handoff-secret.ts): hex(HMAC-SHA256(master, site key)), with no
// newline, for piping straight into wrangler. The master is read from STDIN (or --master-file <path>), never from the
// command line or an environment variable, so it can't land in shell history:
//
//   <print the master from the secret store> | node scripts/handoff-secret.mjs <site key> \
//     | npx wrangler secret put PUBLISH_HANDOFF_SECRET --env <its env>
//
// The master is publiSH's own PUBLISH_HANDOFF_SECRET. For a test copy that PUBLISH_LOGIN_SITES points a key at, add
// its origin: node scripts/handoff-secret.mjs <key> https://<copy> (https://host:443 is the same as https://host).
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const fileAt = args.indexOf('--master-file');
const file = fileAt >= 0 ? args.splice(fileAt, 2)[1] : '';
const [given = '', rawOrigin = ''] = args;
// A renamed site keeps the key its value was first made with (lib/sites.ts stableKey; a test keeps this list in step).
const STABLE_KEYS = { '4u3d': '3d4u' };
const key = Object.prototype.hasOwnProperty.call(STABLE_KEYS, given) ? STABLE_KEYS[given] : given;
const fail = (msg) => {
  console.error(msg);
  process.exit(2);
};
if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(key)) fail('Usage: <master on stdin> | node scripts/handoff-secret.mjs <site key> [https://<test copy>]  (or --master-file <path>)');
let origin = '';
if (rawOrigin) {
  try {
    const u = new URL(rawOrigin);
    if (u.protocol !== 'https:' || u.pathname !== '/' || u.search || u.hash || u.username) throw new Error('not an origin');
    origin = u.origin; // drops a default :443, as publiSH's new URL(base).origin does
  } catch {
    fail('The override origin must be https://host (as in PUBLISH_LOGIN_SITES).');
  }
}
if (!file && process.stdin.isTTY) fail('Give the master on stdin (or --master-file <path>), never on the command line.');
const master = (file ? readFileSync(file, 'utf8') : readFileSync(0, 'utf8')).replace(/\r?\n$/, '');
if (master.length < 32) fail('The master is missing or shorter than 32 characters.');
process.stdout.write(createHmac('sha256', master).update(origin ? `${key}@${origin}` : key).digest('hex'));
