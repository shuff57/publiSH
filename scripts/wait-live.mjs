// After `wrangler deploy`: waits until the new version's files are served everywhere this machine can
// see, so tests (and the person deploying) do not meet the minute or so when an edge still serves the
// old version (a new script or stylesheet then comes back as an HTML page). Each round loads the home
// page (or wherever it redirects, e.g. /offline), and fetches every /_next/static/ script and stylesheet
// it uses plus a file only this build has; it is live after 3 good rounds in a row, 5 seconds apart.
// Never fails the deploy: after 3 minutes it only warns.
//   node scripts/wait-live.mjs https://3d4u-staging.your-account.workers.dev
import { readFileSync } from 'node:fs';

const base = (process.argv[2] ?? '').replace(/\/$/, '');
if (!/^https:\/\//.test(base)) {
  console.error('[wait-live] usage: node scripts/wait-live.mjs https://<site>');
  process.exit(0);
}
let id = '';
try {
  id = readFileSync('.next/BUILD_ID', 'utf8').trim();
} catch {
  console.warn('[wait-live] no .next/BUILD_ID; checking the page files only');
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const bust = () => `?wl=${Date.now()}${Math.random().toString(36).slice(2, 6)}`;

/** One round: null when everything is the new build, else what is still wrong. */
async function round() {
  const page = await fetch(`${base}/${bust()}`, { redirect: 'follow', cache: 'no-store' }).catch(() => null);
  if (!page || !page.ok) return `page ${page?.status ?? 'unreachable'}`;
  const html = await page.text();
  const files = [...new Set([...html.matchAll(/\/_next\/static\/[\w./~()@%-]+\.(?:js|css)/g)].map((m) => m[0]))];
  if (id) files.push(`/_next/static/${id}/_ssgManifest.js`);
  if (files.length < 2) return 'no page files found';
  for (const f of files) {
    const r = await fetch(`${base}${f}`, { cache: 'no-store' }).catch(() => null);
    const type = r?.headers.get('content-type') ?? '';
    if (!r || r.status !== 200 || type.includes('text/html')) return `${f} → ${r?.status ?? 'unreachable'} ${type}`;
  }
  return null;
}

const deadline = Date.now() + 180_000;
let streak = 0;
let last = '';
while (Date.now() < deadline) {
  const problem = await round();
  streak = problem ? 0 : streak + 1;
  if (problem && problem !== last) console.log(`[wait-live] not yet: ${problem}`);
  last = problem ?? '';
  if (streak >= 3) {
    console.log(`[wait-live] ${base} is serving the new build${id ? ` (${id})` : ''}`);
    process.exit(0);
  }
  await sleep(5000);
}
console.warn(`[wait-live] ${base} was not steady within 3 minutes; carry on, but a page may need a reload.`);
