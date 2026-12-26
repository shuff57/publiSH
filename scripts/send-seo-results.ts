/**
 * The SEO tracking job's link to publiSH's board, for the job on our own server (it reads openSEO over localhost):
 * - `targets`: asks the board for the month's list (app/api/publish/seo-targets, lib/signed-seo-targets.ts): for each
 *   client with SEO tracking ticked, { site, domain, competitor, phrases }. Prints it as JSON once its signature checks.
 * - `results`: sends one client's month (payload v1, lib/seo-tracking.ts readSeoPush) from standard input to
 *   app/api/publish/seo-results, signed with that site's key (lib/signed-seo-results.ts). The board keeps it only for a
 *   client with SEO tracking ticked, and only for that client's own domain.
 *
 * The key comes from a file named at run time, never a command line, and is never printed. The file is read once, as
 * it is, so a pipe works: `--master-file <(secret-tool lookup ...)`. It holds PUBLISH_SEO_SECRET: the targets key and
 * each site's results key are derived from it.
 * --sign-only prints { url, method, headers, body } as JSON instead of sending, for a network that intercepts TLS. The
 * signature in it is fine to show: its nonce works once, within 60 seconds.
 *
 *   npx tsx scripts/send-seo-results.ts targets --master-file <path> [--origin https://publish.lefthanddev.com] [--sign-only]
 *   npx tsx scripts/send-seo-results.ts results --master-file <path> [--origin …] [--dry-run | --sign-only]  < month.json
 */
import { readFileSync } from 'node:fs';
import { MIN_SECRET, SEO_RESULTS_PATH, signSeoResults, siteSeoKey } from '../lib/signed-seo-results';
import { checkTargetsAnswer, H, SEO_TARGETS_PATH, seoTargetsKey, signTargetsRequest } from '../lib/signed-seo-targets';
import { readSeoPush } from '../lib/seo-tracking';
import { stableSiteKey } from '../lib/sites';

export const DEFAULT_ORIGIN = 'https://publish.lefthanddev.com';

export interface Args {
  mode: 'targets' | 'results';
  masterFile: string;
  origin: string;
  dryRun: boolean;
  signOnly: boolean;
}

export function readArgs(argv: string[]): Args | { error: string } {
  const mode = argv[0];
  if (mode !== 'targets' && mode !== 'results') return { error: 'Say what to do first: targets or results.' };
  const opt = (name: string) => {
    const at = argv.indexOf(name);
    return at >= 0 ? (argv[at + 1] ?? '') : '';
  };
  const masterFile = opt('--master-file');
  if (!masterFile) return { error: 'Give --master-file: a file holding PUBLISH_SEO_SECRET.' };
  const origin = opt('--origin') || DEFAULT_ORIGIN;
  if (!/^https:\/\/[a-z0-9.-]+$/.test(origin)) return { error: '--origin must be https://<host>, with nothing after the host.' };
  const known = new Set(['targets', 'results', '--master-file', masterFile, '--origin', opt('--origin'), '--dry-run', '--sign-only']);
  const stray = argv.find((a) => !known.has(a));
  if (stray !== undefined) return { error: `Unknown argument: ${stray}` };
  return { mode, masterFile, origin, dryRun: argv.includes('--dry-run'), signOnly: argv.includes('--sign-only') };
}

type Http = (url: string, init: { method: 'GET' | 'POST'; headers: Record<string, string>; body?: string }) => Promise<{ status: number; text: string; sig: string }>;
const http: Http = async (url, init) => {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(30000) });
  return { status: res.status, text: await res.text(), sig: res.headers.get(H.sig) ?? '' };
};

const WHY: Record<number, string> = {
  401: 'the board refused the signature (wrong secret, a repeat, or this computer’s clock is off)',
  409: 'the board has no client with SEO tracking ticked for that site, or the domain isn’t that site’s own',
  413: 'the month is too large (16 KB at most)',
  429: 'too many sends this hour: wait, then try again',
  503: 'the board has no PUBLISH_SEO_SECRET (or no PUBLISH_REPORT_SECRET) yet',
};

export async function run(argv: string[], stdin: string, send: Http = http, read = (f: string) => readFileSync(f, 'utf8'), now = new Date()): Promise<{ out: string; code: number }> {
  const usage = 'Usage: npx tsx scripts/send-seo-results.ts (targets | results) --master-file <path> [--origin <https://host>] [--dry-run | --sign-only] [< month.json]';
  const args = readArgs(argv);
  if ('error' in args) return { out: `${args.error}\n${usage}`, code: 1 };
  const master = read(args.masterFile).trim();
  if (master.length < MIN_SECRET) return { out: 'That file does not hold a secret of at least 32 characters.', code: 1 };

  if (args.mode === 'targets') {
    const key = await seoTargetsKey(master);
    const headers = await signTargetsRequest(key);
    const url = `${args.origin}${SEO_TARGETS_PATH}`;
    if (args.signOnly) return { out: JSON.stringify({ url, method: 'GET', headers }), code: 0 };
    const res = await send(url, { method: 'GET', headers });
    if (res.status !== 200) return { out: `No list (${res.status}): ${WHY[res.status] ?? res.text.slice(0, 300)}.`, code: 1 };
    if (!(await checkTargetsAnswer(key, headers[H.nonce], res.text, res.sig))) return { out: 'The answer was not signed with the targets key: not trusted.', code: 1 };
    return { out: res.text, code: 0 };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(stdin);
  } catch {
    return { out: 'Standard input is not JSON: give one month as payload v1.', code: 1 };
  }
  const site = (parsed as { site?: unknown })?.site;
  if (typeof site !== 'string' || !/^[a-z0-9-]{1,40}$/.test(site)) return { out: 'The month has no site key ("site").', code: 1 };
  const month = readSeoPush(parsed, now);
  if (!month) return { out: 'That month isn’t payload v1 as the board takes it (lib/seo-tracking.ts readSeoPush): nothing sent.', code: 1 };
  const wireSite = stableSiteKey(site);
  const body = JSON.stringify({ ...parsed as Record<string, unknown>, site: wireSite });
  if (Buffer.byteLength(body, 'utf8') > 16 * 1024) return { out: 'That month is over 16 KB: nothing sent.', code: 1 };
  if (args.dryRun) return { out: `Ready: ${site} ${month.month}, ${month.phrases.length} phrases, for ${month.domain}. Nothing sent (--dry-run).`, code: 0 };
  const headers = { ...(await signSeoResults(await siteSeoKey(master, wireSite), wireSite, month.month, body)), 'content-type': 'application/json' };
  const url = `${args.origin}${SEO_RESULTS_PATH}`;
  if (args.signOnly) return { out: JSON.stringify({ url, method: 'POST', headers, body }), code: 0 };
  const res = await send(url, { method: 'POST', headers, body });
  if (res.status === 200) return { out: `Sent: the board has ${site}'s ${month.month} (${month.phrases.length} phrases).`, code: 0 };
  return { out: `Not stored (${res.status}): ${WHY[res.status] ?? res.text.slice(0, 300)}.`, code: 1 };
}

async function main() {
  const chunks: Buffer[] = [];
  if (process.argv[2] === 'results') for await (const c of process.stdin) chunks.push(c as Buffer);
  const { out, code } = await run(process.argv.slice(2), Buffer.concat(chunks).toString('utf8'));
  (code ? console.error : console.log)(out);
  process.exit(code);
}

if (process.argv[1]?.endsWith('send-seo-results.ts')) {
  main().catch((err: unknown) => {
    console.error('Stopped:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
