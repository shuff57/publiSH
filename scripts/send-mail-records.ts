import { stableSiteKey } from '../lib/sites';
/**
 * Sends one client site's mail records to publiSH's board (lib/signed-mail-records.ts, app/api/publish/mail-records),
 * for the setup-call mailbox script: it reads the records the mail server listed as JSON on standard input, signs the
 * request with that site's key and posts it. The board stores them only if the owner saved exactly this mail domain on
 * the site's card.
 *
 * The key comes from a file named at run time, never a command line, and is never printed. The file is read once, as
 * it is, so a pipe works: `--master-file <(secret-tool lookup ...)`.
 *   --master-file <path>  PUBLISH_MAIL_SECRET (the site's key is derived from it), or
 *   --key-file <path>     the site's own key (HMAC(PUBLISH_MAIL_SECRET, "mail-records:" + site), hex).
 * --sign-only prints { url, headers, body } as JSON instead of posting, for a network that intercepts TLS (send it
 * with curl through a tunnel). The signature in it is fine to show: its nonce works once, within 60 seconds.
 * --newsletters sends the newsletter setup's records (Phase 3's news mode): every name under news.<mail domain> (MX,
 * SPF and the two DKIM keys; no DMARC), marked "for": "newsletters" in the signed body, kept apart from the mailbox
 * records. Send again on each DKIM rotation.
 *
 *   npx tsx scripts/send-mail-records.ts <site key> --domain <mail domain> (--master-file <path> | --key-file <path>)
 *     [--newsletters] [--origin https://publish.lefthanddev.com] [--dry-run | --sign-only]  < records.json
 *
 * records.json: [{ "type": "MX", "name": "theirshop.com", "value": "10 smtp.lefthanddev.com" }, ...] (or { "records": [...] }).
 */
import { readFileSync } from 'node:fs';
import { MAIL_RECORDS_PATH, MIN_SECRET, signMailRecords, siteMailKey } from '../lib/signed-mail-records';
import { newsDomain, readRecords } from '../lib/site-mail';
import { readHostname } from '../lib/custom-domains';

export const DEFAULT_ORIGIN = 'https://publish.lefthanddev.com';

export interface Args {
  site: string;
  domain: string;
  masterFile: string;
  keyFile: string;
  origin: string;
  dryRun: boolean;
  signOnly: boolean;
  /** The newsletter setup's records (news.<domain>), not the mailbox's. */
  newsletters: boolean;
}

export function readArgs(argv: string[]): Args | { error: string } {
  const site = argv[0] ?? '';
  const opt = (name: string) => {
    const at = argv.indexOf(name);
    return at >= 0 ? (argv[at + 1] ?? '') : '';
  };
  if (!/^[a-z0-9-]{1,40}$/.test(site)) return { error: 'Name the site key first, e.g. tryout-b1.' };
  const domain = opt('--domain');
  const host = readHostname(domain);
  if (!('host' in host) || host.host !== domain) return { error: 'Give --domain: the mail domain exactly as saved on the board, e.g. example.com.' };
  const masterFile = opt('--master-file');
  const keyFile = opt('--key-file');
  if (!masterFile === !keyFile) return { error: 'Give one of --master-file (PUBLISH_MAIL_SECRET) or --key-file (the site’s own key).' };
  const origin = opt('--origin') || DEFAULT_ORIGIN;
  if (!/^https:\/\/[a-z0-9.-]+$/.test(origin)) return { error: '--origin must be https://<host>, with nothing after the host.' };
  return { site, domain, masterFile, keyFile, origin, dryRun: argv.includes('--dry-run'), signOnly: argv.includes('--sign-only'), newsletters: argv.includes('--newsletters') };
}

type Post = (url: string, headers: Record<string, string>, body: string) => Promise<{ status: number; text: string }>;
const httpPost: Post = async (url, headers, body) => {
  const res = await fetch(url, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body, signal: AbortSignal.timeout(15000) });
  return { status: res.status, text: (await res.text()).slice(0, 300) };
};

export async function run(argv: string[], stdin: string, post: Post = httpPost, read = (f: string) => readFileSync(f, 'utf8')): Promise<{ out: string; code: number }> {
  const usage = 'Usage: npx tsx scripts/send-mail-records.ts <site key> --domain <mail domain> (--master-file <path> | --key-file <path>) [--newsletters] [--origin <https://host>] [--dry-run | --sign-only] < records.json';
  const args = readArgs(argv);
  if ('error' in args) return { out: `${args.error}\n${usage}`, code: 1 };
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdin);
  } catch {
    return { out: 'Standard input is not JSON: give the records as [{ "type", "name", "value" }, ...].', code: 1 };
  }
  const list = Array.isArray(parsed) ? parsed : (parsed as { records?: unknown })?.records;
  // Newsletter records are all under news.<mail domain>; the board checks them the same way.
  const under = args.newsletters ? newsDomain(args.domain) : args.domain;
  const records = readRecords(list, under);
  if (!records) return { out: `Those records weren’t accepted: each needs type MX, TXT, CNAME or SRV, a name on ${under}, and a value in its type’s shape (at most 40).`, code: 1 };
  let key: string;
  if (args.masterFile) {
    const master = read(args.masterFile).trim();
    if (master.length < MIN_SECRET) return { out: 'That file does not hold a secret of at least 32 characters.', code: 1 };
    key = await siteMailKey(master, args.site);
  } else {
    key = read(args.keyFile).trim();
    if (!/^[0-9a-f]{64}$/.test(key)) return { out: 'That key file does not hold a site key (64 hex characters).', code: 1 };
  }
  const site = stableSiteKey(args.site);
  const body = JSON.stringify({ site, domain: args.domain, ...(args.newsletters ? { for: 'newsletters' } : {}), records });
  const what = args.newsletters ? 'newsletter records' : 'mail records';
  if (args.dryRun) return { out: `Ready: ${records.length} ${args.newsletters ? 'newsletter ' : ''}records for ${args.site} (${under}). Nothing sent (--dry-run).`, code: 0 };
  const headers = await signMailRecords(key, site, args.domain, body);
  const url = `${args.origin}${MAIL_RECORDS_PATH}`;
  if (args.signOnly) return { out: JSON.stringify({ url, headers: { ...headers, 'content-type': 'application/json' }, body }), code: 0 };
  const res = await post(url, headers, body);
  if (res.status === 200) return { out: `Sent: the board has ${records.length} ${what} for ${args.site} (${under}).`, code: 0 };
  const off = res.status === 401 ? (() => {
    try {
      const j = JSON.parse(res.text) as { error?: unknown; off_by_seconds?: unknown };
      return j.error === 'stale' && typeof j.off_by_seconds === 'number' ? j.off_by_seconds : null;
    } catch {
      return null;
    }
  })() : null;
  if (off !== null) return { out: `Not stored (401): this computer's clock is ${Math.abs(off)} seconds ${off > 0 ? 'behind' : 'ahead of'} the board's (60 allowed). Fix the clock and send again.`, code: 1 };
  const why: Record<number, string> = {
    401: 'the board refused the signature (wrong key, or a repeat)',
    409: `the board has no mail domain ${args.domain} saved for ${args.site}: type it on the card first`,
    429: 'too many sends this hour: wait, then try again',
    503: 'the board has no PUBLISH_MAIL_SECRET yet',
  };
  return { out: `Not stored (${res.status}): ${why[res.status] ?? res.text}.`, code: 1 };
}

async function main() {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  const { out, code } = await run(process.argv.slice(2), Buffer.concat(chunks).toString('utf8'));
  (code ? console.error : console.log)(out);
  process.exit(code);
}

if (process.argv[1]?.endsWith('send-mail-records.ts')) {
  main().catch((err: unknown) => {
    console.error('Stopped:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
