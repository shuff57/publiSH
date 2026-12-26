// Read the broker master from stdin and emit only the key for one live shop.
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';

const site = process.argv[2] === '3d4u' ? '4u3d' : process.argv[2];
if (!site || !/^[a-z0-9][a-z0-9-]{2,31}$/.test(site) || site === 'showcase' || site.endsWith('-staging')) {
  console.error('Pass the live shop key, for example example.');
  process.exit(1);
}
const secret = readFileSync(0, 'utf8').trim();
if (secret.length < 32) {
  console.error('The platform broker master is missing or too short.');
  process.exit(1);
}
console.log(createHmac('sha256', secret).update(`publiSH Stripe Connect site:${site}`).digest('hex'));
