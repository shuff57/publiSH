import { resolveSiteKey } from './sites';
import { siteStatement } from './site-key-db';
// A client site's included mailbox (docs/mailbox-records.md): the mail records on the owner board's Own domain fold.
// Mail lives on the shared LeftHandDev mail server. A script the operator runs on the setup call adds the mail domain
// there and sends its records here (app/api/publish/mail-records, lib/signed-mail-records.ts). The board never holds
// a mail server login and never makes a record up: it stores what the script sent, looks up the domain's DNS and
// shows what to copy.
//
// The owner's decisions (2026-12-10):
// - A domain that already gets mail elsewhere: warn and hold. The card names where their mail goes now and keeps
//   our MX back until the owner ticks "Move their mail here" (stored with its date).
// - Every record is shown: MX, SPF, both DKIM keys, DMARC, and the mail app setup ones (autoconfig, autodiscover,
//   MTA-STS, TLS reports, SRV).
// - One SPF and one DMARC per name: when they already have one the card says to change it (SPF, merged) or keep it
//   (DMARC), never to add a second.
// Mail is kept apart from the website domain: nothing in lib/custom-domains.ts touches this table.
import { readHostname } from './custom-domains';
import { SHARED_SUFFIXES } from './shared-suffixes';
import type { Db } from './trials';

/** Our mail server: the MX every client mailbox points at. */
export const OUR_MX = 'smtp.lefthanddev.com';
/** Where the board looks up DNS (DNS over HTTPS, JSON answers). */
export const DOH_URL = 'https://cloudflare-dns.com/dns-query';
/** How often a mail domain is looked up on its own (each board load). */
export const MAIL_RECHECK_MS = 60_000;
/** The most records the script may send. */
export const MAX_RECORDS = 40;
export const MAX_VALUE = 4096;

export type MailType = 'MX' | 'TXT' | 'CNAME' | 'SRV';
const TYPES: readonly MailType[] = ['MX', 'TXT', 'CNAME', 'SRV'];
const TYPE_NUM: Record<MailType, number> = { MX: 15, TXT: 16, CNAME: 5, SRV: 33 };

export interface MailRecord {
  type: MailType;
  name: string;
  value: string;
}

/** What the DNS lookup found. `ok` is false when the three base questions didn't all get an answer. */
export interface MailLookup {
  ok: boolean;
  at: string;
  /** Their MX hosts, lower case, no trailing dot. */
  mx: string[];
  /** Every SPF record on the mail domain itself. */
  spf: string[];
  /** Every DMARC record at _dmarc. */
  dmarc: string[];
  /** The newsletter lookup only, for a mail domain below its organizational domain: that domain's DMARC records. */
  orgDmarc?: string[];
  /** For each of our records' "TYPE name": the values DNS has there now (normalized). Missing = not looked up. */
  seen: Record<string, string[]>;
}

export interface SiteMail {
  site: string;
  mailDomain: string;
  records: MailRecord[];
  lookup: MailLookup | null;
  moveOkAt: string | null;
  stalwartAt: string | null;
  checkedAt: string | null;
  /** The newsletter subdomain's records (news.<mail domain>), sent by the newsletter setup; none until then. */
  newsRecords?: MailRecord[];
  /** What the DNS lookup found on news.<mail domain>. */
  newsLookup?: MailLookup | null;
  /** When the newsletter records were sent. */
  newsAt?: string | null;
  /** The newsletter records sent before the last ones (DKIM rotation): their DKIM keys still count until DNS changes. */
  newsPrevRecords?: MailRecord[];
}

/** The subdomain newsletters are sent from: news@news.<mail domain> (Phase 3). */
export const newsDomain = (mailDomain: string) => `news.${mailDomain}`;

// --- the mail domain ---------------------------------------------------------------------------------------

/**
 * Second-level names people register under, never a domain of their own. Only a guard: the mail domain must also be
 * the website domain or a parent of it, and unique on the board.
 */

/** The mail domain the card suggests: the website hostname without a leading www. */
export const defaultMailDomain = (websiteHost: string) => websiteHost.replace(/^www\./, '');

export type MailError = 'mail_bad' | 'mail_own' | 'mail_not_parent' | 'mail_no_site_domain' | 'mail_taken' | 'mail_locked' | 'mail_on_server' | 'mail_none' | 'mail_failed';

/**
 * The mailbox script has added the domain to our mail server (it sent records). From then on our MX can't be held back
 * from the board: the server treats the domain as local whatever its MX says, so holding back would leave mail from our
 * server going to a mailbox nobody reads. Taking a domain off the mail server is the mailbox script's own step.
 */
export const onMailServer = (m: Pick<SiteMail, 'stalwartAt' | 'records'>) => !!m.stalwartAt || m.records.length > 0;

/** What the owner typed, as a mail domain for a site whose website is at `websiteHost`. */
export function readMailDomain(raw: string, websiteHost: string): { domain: string } | { refused: MailError } {
  const read = readHostname(raw);
  if ('refused' in read) return { refused: read.refused === 'domain_own' ? 'mail_own' : 'mail_bad' };
  const d = read.host;
  if (SHARED_SUFFIXES.has(d)) return { refused: 'mail_bad' };
  if (websiteHost !== d && !websiteHost.endsWith(`.${d}`)) return { refused: 'mail_not_parent' };
  return { domain: d };
}

// --- the records the script sends ----------------------------------------------------------------------------

const NAME_LABEL = /^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9])?$/;
const HOST = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const CONTROL = /[\u0000-\u001f\u007f]/;

const bareName = (s: string) => s.trim().toLowerCase().replace(/\.$/, '');

/** A value as DNS gives it back, so the two can be compared: lower case hosts, no trailing dots, TXT without spaces. */
export function normalize(type: MailType, value: string): string {
  const v = value.trim().replace(/\s+/g, ' ');
  if (type === 'TXT') return v.replace(/\s+/g, '');
  return v.toLowerCase().replace(/\.$/, '');
}

/**
 * The records from the script, checked: known types, every name the mail domain or under it, values in the shape
 * their type needs, at most MAX_RECORDS. Anything else refuses the whole list (null), so a bad send stores nothing.
 */
export function readRecords(raw: unknown, mailDomain: string): MailRecord[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_RECORDS) return null;
  const out: MailRecord[] = [];
  for (const r of raw) {
    if (!r || typeof r !== 'object') return null;
    const { type, name, value } = r as Record<string, unknown>;
    if (typeof type !== 'string' || !TYPES.includes(type.toUpperCase() as MailType)) return null;
    if (typeof name !== 'string' || typeof value !== 'string') return null;
    const t = type.toUpperCase() as MailType;
    const n = bareName(name);
    if (n !== mailDomain && !n.endsWith(`.${mailDomain}`)) return null;
    if (n.length > 253 || !n.split('.').every((l) => NAME_LABEL.test(l))) return null;
    if (!value.trim() || value.length > MAX_VALUE || CONTROL.test(value)) return null;
    const v = t === 'TXT' ? value.trim() : normalize(t, value);
    if (t === 'MX' && !(/^\d{1,5} /.test(v) && HOST.test(v.split(' ')[1] ?? '') && v.split(' ').length === 2)) return null;
    if (t === 'SRV' && !(/^\d{1,5} \d{1,5} \d{1,5} /.test(v) && HOST.test(v.split(' ')[3] ?? '') && v.split(' ').length === 4)) return null;
    if (t === 'CNAME' && !HOST.test(v)) return null;
    if (!out.some((x) => x.type === t && x.name === n && normalize(t, x.value) === normalize(t, v))) out.push({ type: t, name: n, value: v });
  }
  return out;
}

// --- what each record is for ---------------------------------------------------------------------------------

export const isSpf = (v: string) => /^v=spf1(\s|$)/i.test(v.trim());
export const isDmarc = (v: string) => /^v=DMARC1\s*(;|$)/i.test(v.trim());

/** In plain words, what a record does (the card's first column). */
export function purposeOf(r: MailRecord, mailDomain: string): string {
  const sub = r.name === mailDomain ? '' : r.name.slice(0, -(mailDomain.length + 1));
  if (r.type === 'MX') return 'Mail arrives here';
  if (r.type === 'SRV') return 'Mail app setup';
  if (r.type === 'CNAME') return sub === 'mta-sts' ? 'Secure delivery' : sub === 'autoconfig' || sub === 'autodiscover' ? 'Mail app setup' : 'Mail setup';
  if (!sub && isSpf(r.value)) return 'Allowed senders';
  if (sub === '_dmarc') return 'Policy';
  if (sub.endsWith('._domainkey')) return /k=ed25519/i.test(r.value) ? 'Signature (ed25519)' : 'Signature (RSA)';
  if (sub === '_mta-sts') return 'Secure delivery';
  if (sub === '_smtp._tls') return 'TLS reports';
  return 'Mail setup';
}

const isOurSpf = (r: MailRecord, mailDomain: string) => r.type === 'TXT' && r.name === mailDomain && isSpf(r.value);
const isOurDmarc = (r: MailRecord, mailDomain: string) => r.type === 'TXT' && r.name === `_dmarc.${mailDomain}` && isDmarc(r.value);

// --- SPF: one record per name ------------------------------------------------------------------------------------

const ALL = /^[+\-~?]?all$/i;
const MODIFIER = /^(redirect|exp)=/i;

/** The mechanisms of an SPF record, without its version, its final all and its modifiers. */
const mechanisms = (spf: string) => spf.trim().split(/\s+/).slice(1).filter((t) => t && !ALL.test(t) && !MODIFIER.test(t));

/** Whether their SPF already allows everything ours allows. */
export function spfIncludes(theirs: string, ours: string): boolean {
  const have = new Set(mechanisms(theirs).map((t) => t.toLowerCase()));
  return mechanisms(ours).every((t) => have.has(t.toLowerCase()));
}

/**
 * Their SPF record with ours merged in: their mechanisms, then ours they don't have yet, then their modifiers and
 * their own final all (ours when they had none). Two records of theirs (already broken) become one.
 */
export function mergeSpf(theirs: string[], ours: string): string {
  const seen = new Set<string>();
  const mech: string[] = [];
  const add = (t: string) => {
    if (!seen.has(t.toLowerCase())) {
      seen.add(t.toLowerCase());
      mech.push(t);
    }
  };
  for (const r of theirs) mechanisms(r).forEach(add);
  mechanisms(ours).forEach(add);
  const tokens = theirs.flatMap((r) => r.trim().split(/\s+/).slice(1));
  const mods = [...new Set(tokens.filter((t) => MODIFIER.test(t)))];
  const all = tokens.find((t) => ALL.test(t)) ?? ours.trim().split(/\s+/).find((t) => ALL.test(t));
  return ['v=spf1', ...mech, ...mods, ...(all ? [all] : [])].join(' ');
}

// --- DMARC: one record per name ----------------------------------------------------------------------------------

/** A DMARC record's tags without its policy (p, sp): two records equal here differ only in how strict they are. */
const dmarcShape = (v: string) =>
  v
    .split(';')
    .map((t) => t.trim().replace(/\s+/g, '').toLowerCase())
    .filter((t) => t && !/^s?p=/.test(t))
    .sort()
    .join(';');

/**
 * Whether a DMARC record already there is one of ours from an earlier run: the script starts at p=quarantine and a
 * re-run after a passing test mail sends p=reject, so ours differs only in its policy. Ours always names a report address
 * (rua), so a bare "v=DMARC1; p=none" is never taken for ours. Anything else is theirs.
 */
export const isOurEarlierDmarc = (there: string, ours: string) => /(^|;)rua=/.test(dmarcShape(ours)) && dmarcShape(there) === dmarcShape(ours);

// --- where their mail goes today ----------------------------------------------------------------------------------

const PROVIDERS: [string, string][] = [
  ['google.com', 'Google (Gmail)'],
  ['googlemail.com', 'Google (Gmail)'],
  ['outlook.com', 'Microsoft (Outlook)'],
  ['office365.us', 'Microsoft (Outlook)'],
  ['zoho.com', 'Zoho Mail'],
  ['zoho.eu', 'Zoho Mail'],
  ['icloud.com', 'Apple iCloud Mail'],
  ['protonmail.ch', 'Proton Mail'],
  ['messagingengine.com', 'Fastmail'],
  ['secureserver.net', 'GoDaddy'],
  ['registrar-servers.com', 'Namecheap'],
  ['privateemail.com', 'Namecheap Private Email'],
  ['mx.cloudflare.net', 'Cloudflare Email Routing (forwarding)'],
  ['improvmx.com', 'ImprovMX (forwarding)'],
  ['forwardemail.net', 'Forward Email (forwarding)'],
  ['porkbun.com', 'Porkbun (forwarding)'],
  ['squarespace.com', 'Squarespace (forwarding)'],
  ['yahoodns.net', 'Yahoo'],
  ['mimecast.com', 'Mimecast'],
  ['pphosted.com', 'Proofpoint'],
];

/** The MX hosts that aren't ours. A "null MX" ("0 .", a domain that takes no mail) counts as none. */
export const foreignMx = (mx: string[], ours: string[] = [OUR_MX]) => mx.filter((h) => h && h !== '.' && !ours.includes(h));

/** Where their mail goes, in plain words, from the hosts that aren't ours: "Google (Gmail)", or the host itself. */
export function whereMailGoes(hosts: string[]): string | null {
  if (!hosts.length) return null;
  const names = hosts.map((h) => PROVIDERS.find(([s]) => h === s || h.endsWith(`.${s}`))?.[1] ?? h);
  return [...new Set(names)].join(', ');
}

// --- the DNS lookup ---------------------------------------------------------------------------------------------------

/** TXT answers come quoted, long ones in 255-byte pieces: "v=DKIM1; p=MIIB..." "...rest". Joined back into one. */
export function txtData(data: string): string {
  const parts = [...data.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1].replace(/\\(.)/g, '$1'));
  return parts.length ? parts.join('') : data;
}

type DohAnswer = { Status?: unknown; Answer?: { type?: unknown; data?: unknown }[] };

/** The values DNS has for one name and type, or null when it couldn't be asked. No such name reads as none. */
async function ask(name: string, type: MailType, fetchImpl: typeof fetch, timeoutMs: number): Promise<string[] | null> {
  try {
    const res = await fetchImpl(`${DOH_URL}?name=${encodeURIComponent(name)}&type=${type}`, { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const json = (await res.json()) as DohAnswer;
    if (json.Status === 3) return [];
    if (json.Status !== 0) return null;
    return (json.Answer ?? [])
      .filter((a) => a?.type === TYPE_NUM[type] && typeof a.data === 'string')
      .map((a) => (type === 'TXT' ? txtData(a.data as string) : normalize(type, a.data as string)));
  } catch {
    return null;
  }
}

/** The TXT values DNS has for one name, or null when it couldn't be asked (Search Console's record: lib/search-console.ts). */
export const askTxt = (name: string, fetchImpl: typeof fetch = fetch, timeoutMs = 2500) => ask(name, 'TXT', fetchImpl, timeoutMs);

const seenKey = (type: MailType, name: string) => `${type} ${name}`;

/**
 * Looks up the mail domain's MX, SPF and DMARC, and every name our records use. Fails closed: if any of the three
 * base questions gets no answer, `ok` is false and our MX stays held back.
 */
export async function lookupMail(mailDomain: string, records: MailRecord[], fetchImpl: typeof fetch = fetch, now = new Date(), timeoutMs = 2500): Promise<MailLookup> {
  const extra = [...new Map(records.map((r) => [seenKey(r.type, r.name), r])).values()].filter(
    (r) => !(r.name === mailDomain && (r.type === 'MX' || r.type === 'TXT')) && !(r.name === `_dmarc.${mailDomain}` && r.type === 'TXT')
  );
  const [mx, txt, dmarc, ...rest] = await Promise.all([
    ask(mailDomain, 'MX', fetchImpl, timeoutMs),
    ask(mailDomain, 'TXT', fetchImpl, timeoutMs),
    ask(`_dmarc.${mailDomain}`, 'TXT', fetchImpl, timeoutMs),
    ...extra.map((r) => ask(r.name, r.type, fetchImpl, timeoutMs)),
  ]);
  const seen: Record<string, string[]> = {};
  if (mx) seen[seenKey('MX', mailDomain)] = mx;
  if (txt) seen[seenKey('TXT', mailDomain)] = txt.map((v) => normalize('TXT', v));
  if (dmarc) seen[seenKey('TXT', `_dmarc.${mailDomain}`)] = dmarc.map((v) => normalize('TXT', v));
  extra.forEach((r, i) => {
    const got = rest[i];
    if (got) seen[seenKey(r.type, r.name)] = r.type === 'TXT' ? got.map((v) => normalize('TXT', v)) : got;
  });
  return {
    ok: Boolean(mx && txt && dmarc),
    at: now.toISOString(),
    mx: (mx ?? []).map((v) => v.split(' ').pop() ?? '').filter(Boolean),
    spf: (txt ?? []).filter(isSpf),
    dmarc: (dmarc ?? []).filter(isDmarc),
    seen,
  };
}

// --- what the card shows ----------------------------------------------------------------------------------------------

/** add: a new record. change: their SPF, merged. keep: what they have already does it. unknown: not looked up yet. */
export type Verb = 'add' | 'change' | 'keep' | 'unknown';

export interface MailRow extends MailRecord {
  purpose: string;
  verb: Verb;
  /** Found in DNS (the value matches), not found, or null when it couldn't be looked up. */
  found: boolean | null;
}

export interface MailCard {
  /** No records from the script yet: nothing to copy. */
  waiting: boolean;
  lookupOk: boolean;
  /** Where their mail goes today, when it isn't us. */
  elsewhere: string | null;
  /** Our MX is held back (their mail goes elsewhere or the lookup hasn't answered) and the owner hasn't ticked. */
  mxHeld: boolean;
  rows: MailRow[];
  /** Their own DMARC, kept in place of ours. */
  theirDmarc: string | null;
  /** They have more than one SPF record (already broken: the merged one replaces both). */
  spfMany: boolean;
  /**
   * The owner must tick "Move their mail here" BEFORE the mailbox script runs: no records yet, not ticked, and their mail
   * goes elsewhere (or that couldn't be looked up). Once a domain is on our mail server, the server treats it as its own
   * even while its MX points elsewhere, so the script won't add such a domain until the tick.
   */
  tickFirst: boolean;
}

export function mailCard(m: SiteMail): MailCard {
  const L = m.lookup;
  const ok = Boolean(L?.ok);
  const ourMxHosts = [OUR_MX, ...m.records.filter((r) => r.type === 'MX').map((r) => r.value.split(' ')[1] ?? '')];
  const foreign = ok && L ? foreignMx(L.mx, ourMxHosts) : [];
  const mxHeld = !m.moveOkAt && (!ok || foreign.length > 0);
  const found = (r: MailRecord): boolean | null => {
    const got = L?.seen[seenKey(r.type, r.name)];
    return got ? got.includes(normalize(r.type, r.value)) : null;
  };
  let theirDmarc: string | null = null;
  const rows: MailRow[] = [];
  for (const r of m.records) {
    const purpose = purposeOf(r, m.mailDomain);
    if (r.type === 'MX' && mxHeld) continue;
    if (isOurSpf(r, m.mailDomain)) {
      if (!ok || !L) rows.push({ ...r, purpose, verb: 'unknown', found: null });
      else if (!L.spf.length) rows.push({ ...r, purpose, verb: 'add', found: false });
      else if (L.spf.length === 1 && spfIncludes(L.spf[0], r.value)) rows.push({ ...r, value: L.spf[0], purpose, verb: 'keep', found: true });
      else rows.push({ ...r, value: mergeSpf(L.spf, r.value), purpose, verb: 'change', found: false });
      continue;
    }
    if (isOurDmarc(r, m.mailDomain)) {
      if (!ok || !L) rows.push({ ...r, purpose, verb: 'unknown', found: null });
      else if (!L.dmarc.length) rows.push({ ...r, purpose, verb: 'add', found: false });
      else if (L.dmarc.some((v) => normalize('TXT', v) === normalize('TXT', r.value))) rows.push({ ...r, purpose, verb: 'keep', found: true });
      // Ours from an earlier run, now tightened (p=quarantine, then p=reject): change it to the new one.
      else if (L.dmarc.length === 1 && isOurEarlierDmarc(L.dmarc[0], r.value)) rows.push({ ...r, purpose, verb: 'change', found: false });
      else theirDmarc = L.dmarc[0];
      continue;
    }
    rows.push({ ...r, purpose, verb: 'add', found: found(r) });
  }
  const waiting = m.records.length === 0;
  return { waiting, lookupOk: ok, elsewhere: whereMailGoes(foreign), mxHeld, rows, theirDmarc, spfMany: ok && (L?.spf.length ?? 0) > 1, tickFirst: waiting && mxHeld };
}

/**
 * A DMARC record the newsletter subdomain can pass under: one real policy (none, quarantine or reject; p=none is fine),
 * every tag once. Any alignment, strict included (Phase 3, 2026-12-12): newsletters go From news@news.<client> (the From
 * rule allows nothing else), the envelope is that same address and DKIM signs d=news.<client>, so all three domains
 * are identical and aspf=s / adkim=s pass. Only a From on the parent domain (Stalwart's from-rule v2, not approved or
 * live) would need relaxed alignment; if that ever comes, it must check aspf and adkim here for those sites.
 */
export function dmarcPolicyOk(record: string): boolean {
  // RFC 7489 6.3: the first tag is v, and its value must be exactly "DMARC1".
  if (record.trim().split(';')[0].trim() !== 'v=DMARC1') return false;
  const tags = new Map<string, string>();
  for (const part of record.split(';')) {
    const t = part.trim();
    if (!t) continue;
    const eq = t.indexOf('=');
    if (eq < 1) return false;
    const k = t.slice(0, eq).trim().toLowerCase();
    if (tags.has(k)) return false;
    tags.set(k, t.slice(eq + 1).trim().toLowerCase());
  }
  return ['none', 'quarantine', 'reject'].includes(tags.get('p') ?? '');
}

/**
 * The organizational domain of a mail domain (RFC 7489 3.2, simplified): its last two labels, or three under a shared
 * suffix (club.co.uk). Receivers look up DMARC there when the From's own domain has none.
 */
export function orgDomain(domain: string): string {
  const labels = domain.toLowerCase().split('.');
  const two = labels.slice(-2).join('.');
  return SHARED_SUFFIXES.has(two) && labels.length > 2 ? labels.slice(-3).join('.') : two;
}

/**
 * The DMARC records receivers apply to news.<mail domain> mail: its own (_dmarc.news.<domain>) if it has any, else the
 * organizational domain's (never an in-between one: for shop.client.com that is client.com, not shop.client.com).
 * Two or more records mean no policy at all (the caller requires exactly one).
 */
export function dmarcFor(mailDomain: string, main: MailLookup, news: MailLookup): string[] {
  if (news.dmarc.length) return news.dmarc;
  return orgDomain(mailDomain) === mailDomain ? main.dmarc : (news.orgDmarc ?? []);
}

/** How long the key set before a rotation still counts (Phase 3: new keys sign once DNS shows them). */
export const PREVIOUS_KEYS_MS = 7 * 24 * 3_600_000;
/** A lookup dated this far ahead of now is refused (clock skew allowed). */
const FUTURE_SKEW_MS = 5 * 60_000;

/**
 * One SPF record on news.<domain>, and exactly ours: `v=spf1 include:_spf.lefthanddev.com -all` (or `~all`), with a bare
 * or "+" include, read term by term in order. news.<domain> exists only for our newsletter address, so nothing else
 * belongs there: any other mechanism (ip4/ip6, another include, a, mx, exists, ptr), modifier (redirect, exp), an
 * "all" anywhere but last, or a qualified include of ours (-include:) is refused, since SPF matches the first mechanism
 * that fits and anything before ours could pass mail from anywhere.
 */
function ourNewsSpf(spf: string[]): boolean {
  if (spf.length !== 1) return false;
  const terms = spf[0].trim().toLowerCase().split(/\s+/);
  if (terms.length !== 3 || terms[0] !== 'v=spf1') return false;
  return (terms[1] === `include:${OUR_SPF_HOST}` || terms[1] === `+include:${OUR_SPF_HOST}`) && (terms[2] === '-all' || terms[2] === '~all');
}

/** The SPF host our records include. */
export const OUR_SPF_HOST = '_spf.lefthanddev.com';

/** A lookup older than this doesn't count for sending: the daily run on publiSH looks every domain up again. */
export const SENDING_LOOKUP_MAX_AGE_MS = 2 * 24 * 3_600_000;

/**
 * Whether a client may send newsletters (owner, 2026-12-12; Phase 3, lhd-ops phase-3.md §24): they go from
 * news@news.<mail domain> through the shared server's newsletter address, so the newsletter setup's records for that
 * subdomain must all be in DNS, and the DMARC record receivers fall back to must exist (any alignment passes: From,
 * envelope and DKIM are all news.<domain>). Both lookups answered, each within
 * SENDING_LOOKUP_MAX_AGE_MS:
 * - MX: our server and only ours on news.<domain>, so every bounce comes back to the mailbox we read;
 * - SPF: one record on news.<domain>, exactly ours (ourNewsSpf);
 * - DKIM: every key the setup sent (at least one) found exactly (or, just after a rotation, the set before);
 * - DMARC: the record receivers would use (dmarcFor): news.<domain>'s own, else the organizational domain's, exactly
 *   one, with v=DMARC1 and a real policy (dmarcPolicyOk).
 * No newsletter records yet, or no answer: not green. The mailbox records (#26) don't count: newsletters work whether
 * the client's own mail is with us or elsewhere.
 */
export function sendingRecordsGreen(m: SiteMail, now = new Date()): boolean {
  const L = m.lookup;
  const N = m.newsLookup ?? null;
  const records = m.newsRecords ?? [];
  const fresh = (x: MailLookup | null): x is MailLookup => {
    if (!x?.ok) return false;
    const age = now.getTime() - Date.parse(x.at);
    return age <= SENDING_LOOKUP_MAX_AGE_MS && age >= -FUTURE_SKEW_MS;
  };
  if (!records.length || !fresh(N) || !fresh(L)) return false;
  const news = newsDomain(m.mailDomain);
  const dkimOf = (list: MailRecord[]) => list.filter((r) => r.type === 'TXT' && r.name.endsWith(`._domainkey.${news}`));
  const dkimFound = (list: MailRecord[]) => list.length > 0 && list.every((r) => (N.seen[seenKey(r.type, r.name)] ?? []).includes(normalize(r.type, r.value)));
  // MX and SPF are judged on what DNS says, against our own constants, never on what the script sent.
  const mxOk = N.mx.length > 0 && N.mx.every((h) => h === OUR_MX);
  const spfOk = ourNewsSpf(N.spf);
  // Every key of the newest set, or, for PREVIOUS_KEYS_MS after it arrived (DNS catching up after a rotation), every
  // key of the set before it.
  const prevOk = !!m.newsAt && now.getTime() - Date.parse(m.newsAt) <= PREVIOUS_KEYS_MS;
  const dkimOk = dkimFound(dkimOf(records)) || (prevOk && dkimFound(dkimOf(m.newsPrevRecords ?? [])));
  const dmarc = dmarcFor(m.mailDomain, L, N);
  return mxOk && spfOk && dkimOk && dmarc.length === 1 && dmarcPolicyOk(dmarc[0]);
}

// --- D1 ----------------------------------------------------------------------------------------------------------------

interface Row {
  site: string;
  mail_domain: string;
  records_json: string;
  existing_json: string;
  move_ok_at: string | null;
  stalwart_at: string | null;
  checked_at: string | null;
  news_records_json?: string;
  news_existing_json?: string;
  news_at?: string | null;
  news_prev_records_json?: string;
}

function parseLookup(json: string): MailLookup | null {
  try {
    const v = JSON.parse(json) as Partial<MailLookup>;
    if (!v || typeof v.at !== 'string') return null;
    const strs = (a: unknown) => (Array.isArray(a) ? a.filter((s): s is string => typeof s === 'string') : []);
    const seen: Record<string, string[]> = {};
    for (const [k, vals] of Object.entries(v.seen && typeof v.seen === 'object' ? v.seen : {})) seen[k] = strs(vals);
    return { ok: v.ok === true, at: v.at, mx: strs(v.mx), spf: strs(v.spf), dmarc: strs(v.dmarc), seen, ...(Array.isArray(v.orgDmarc) ? { orgDmarc: strs(v.orgDmarc) } : {}) };
  } catch {
    return null;
  }
}

const fromRow = (r: Row): SiteMail => ({
  site: resolveSiteKey(r.site),
  mailDomain: r.mail_domain,
  records: (() => {
    try {
      return readRecords(JSON.parse(r.records_json), r.mail_domain) ?? [];
    } catch {
      return [];
    }
  })(),
  lookup: parseLookup(r.existing_json),
  moveOkAt: r.move_ok_at,
  stalwartAt: r.stalwart_at,
  checkedAt: r.checked_at,
  newsRecords: (() => {
    try {
      return readRecords(JSON.parse(r.news_records_json ?? '[]'), newsDomain(r.mail_domain)) ?? [];
    } catch {
      return [];
    }
  })(),
  newsLookup: parseLookup(r.news_existing_json ?? '{}'),
  newsAt: r.news_at ?? null,
  newsPrevRecords: (() => {
    try {
      return readRecords(JSON.parse(r.news_prev_records_json ?? '[]'), newsDomain(r.mail_domain)) ?? [];
    } catch {
      return [];
    }
  })(),
});

/** Every site's mailbox, by site key. No table yet (migration 0083 not applied) reads as none. */
export async function readMail(db: Db): Promise<Map<string, SiteMail>> {
  try {
    const { results } = await db.prepare('SELECT * FROM site_mail').bind().all<Row>();
    return new Map(results.map((r) => [resolveSiteKey(r.site), fromRow(r)]));
  } catch {
    return new Map();
  }
}

export async function readMailOne(db: Db, site: string): Promise<SiteMail | null> {
  const row = await siteStatement(db, 'SELECT * FROM site_mail WHERE site = ?site', site).first<Row>();
  return row ? fromRow(row) : null;
}

/**
 * The owner saves the mail domain. It must be the website domain or a parent of it, so the site needs its website
 * domain on the board. Once the script has sent records it can't be changed here (removing a mailbox is its own step,
 * with the hand-over the agreement asks for). A different domain before that starts fresh: no lookup, no tick.
 */
export async function saveMailDomain(db: Db, site: string, raw: string, websiteHost: string | null, now = new Date()): Promise<MailError | null> {
  if (!websiteHost) return 'mail_no_site_domain';
  const read = readMailDomain(raw, websiteHost);
  if ('refused' in read) return read.refused;
  const d = read.domain;
  const had = await readMailOne(db, site);
  if (had?.mailDomain === d) return null;
  if (had?.stalwartAt || had?.newsAt) return 'mail_locked';
  const holder = await db.prepare('SELECT site FROM site_mail WHERE mail_domain = ?').bind(d).first<{ site: string }>();
  if (holder && resolveSiteKey(holder.site) !== resolveSiteKey(site)) return 'mail_taken';
  try {
    await siteStatement(
      db,
      `INSERT INTO site_mail (site, mail_domain, created_at) VALUES (?site, ?, ?)
         ON CONFLICT(site) DO UPDATE SET mail_domain = excluded.mail_domain, existing_json = '{}', move_ok_at = NULL, checked_at = NULL, records_json = '[]',
           news_records_json = '[]', news_existing_json = '{}', news_prev_records_json = '[]'
         WHERE site_mail.stalwart_at IS NULL AND site_mail.news_at IS NULL`,
      site, d, now.toISOString(),
    )
      .run();
  } catch {
    // The same mail domain a moment ago for another site.
    return 'mail_taken';
  }
  return null;
}

/**
 * The owner's tick, "Move their mail here" (on), or holding our MX back again (off). The tick keeps its first date.
 * Holding back is refused once the domain is on our mail server (onMailServer): removal is the mailbox script's step.
 */
export async function setMoveOk(db: Db, site: string, on: boolean, now = new Date()): Promise<MailError | null> {
  const m = await readMailOne(db, site);
  if (!m) return 'mail_none';
  if (!on && onMailServer(m)) return 'mail_on_server';
  await siteStatement(db, `UPDATE site_mail SET move_ok_at = ${on ? 'COALESCE(move_ok_at, ?)' : 'NULL'} WHERE site = ?site`, ...(on ? [now.toISOString(), site] : [site])).run();
  return null;
}

/** Looks the site's mail domain up now and keeps the answer. */
export async function checkMail(db: Db, site: string, fetchImpl: typeof fetch = fetch, now = new Date(), timeoutMs = 2500): Promise<MailError | null> {
  const m = await readMailOne(db, site);
  if (!m) return 'mail_none';
  const [found, news] = await Promise.all([
    lookupMail(m.mailDomain, m.records, fetchImpl, now, timeoutMs),
    // The newsletter subdomain, once its records were sent (sendingRecordsGreen reads both).
    m.newsRecords?.length
      ? lookupMail(newsDomain(m.mailDomain), [...m.newsRecords, ...(m.newsPrevRecords ?? []).filter((r) => r.name.includes('._domainkey.'))], fetchImpl, now, timeoutMs).then(async (l) => {
          // A mail domain below its organizational domain: receivers fall back to the organizational domain's DMARC.
          const org = orgDomain(m.mailDomain);
          if (org === m.mailDomain) return l;
          const got = await ask(`_dmarc.${org}`, 'TXT', fetchImpl, timeoutMs);
          return got === null ? { ...l, ok: false } : { ...l, orgDmarc: got.filter(isDmarc) };
        })
      : Promise.resolve(null),
  ]);
  // Only for the same mail domain it was asked about (the owner may have changed it meanwhile).
  await siteStatement(db, 'UPDATE site_mail SET existing_json = ?, news_existing_json = ?, checked_at = ? WHERE site = ?site AND mail_domain = ?', JSON.stringify(found), news ? JSON.stringify(news) : '{}', now.toISOString(), site, m.mailDomain)
    .run();
  return null;
}

/**
 * On each board load (and publiSH's daily run): the mail domains not looked up in the last minute, newsletter domains
 * first, then oldest first, `limit` at a time (each is about a dozen DNS questions, a newsletter one about twenty, within
 * the Worker's subrequest budget). Failures keep what was stored.
 */
export async function refreshMail(db: Db, mail: Map<string, SiteMail>, fetchImpl: typeof fetch = fetch, now = new Date(), limit = 2): Promise<number> {
  const age = (m: SiteMail) => (m.checkedAt ? now.getTime() - Date.parse(m.checkedAt) : Infinity);
  // Domains that send newsletters first (their lookups must stay under SENDING_LOOKUP_MAX_AGE_MS or sending locks),
  // then the rest, oldest first within each.
  const news = (m: SiteMail) => ((m.newsRecords?.length ?? 0) > 0 ? 1 : 0);
  const due = [...mail.values()]
    .filter((m) => age(m) >= MAIL_RECHECK_MS)
    .sort((a, b) => news(b) - news(a) || age(b) - age(a))
    .slice(0, limit);
  await Promise.all(due.map((m) => checkMail(db, m.site, fetchImpl, now).catch(() => null)));
  return due.length;
}

/**
 * The newsletter setup's records for news.<mail domain>, for ONE site: written only when the owner saved exactly this mail
 * domain for this site on the board. Replaces that site's newsletter records and nothing else (not the mailbox records,
 * not the tick, no other site). A new set keeps the one before (for PREVIOUS_KEYS_MS) AND the last lookup, so a key
 * rotation never pauses sending; the board looks the domain up again first thing (checked_at cleared). The same set
 * sent again changes nothing about either.
 */
export async function storeNewsRecords(db: Db, site: string, mailDomain: string, records: MailRecord[], now = new Date()): Promise<'ok' | 'no_domain'> {
  // A rotation is a change of DKIM keys, nothing else: the same keys sent again (with other records, or in another
  // order) keep the set before and its window. Compared on the read row, and written only if the row is still that.
  const keys = (list: MailRecord[]) => JSON.stringify(list.filter((r) => r.type === 'TXT' && r.name.includes('._domainkey.')).map((r) => `${r.name} ${normalize(r.type, r.value)}`).sort());
  for (let attempt = 0; attempt < 3; attempt++) {
    const row = await siteStatement(db, 'SELECT news_records_json AS cur, news_prev_records_json AS prev, news_at AS at FROM site_mail WHERE site = ?site AND mail_domain = ?', site, mailDomain)
      .first<{ cur: string; prev: string; at: string | null }>();
    if (!row) return 'no_domain';
    let cur: MailRecord[] = [];
    try {
      cur = readRecords(JSON.parse(row.cur), newsDomain(mailDomain)) ?? [];
    } catch {
      cur = [];
    }
    const rotated = keys(cur) !== keys(records);
    const res = (await siteStatement(db, `UPDATE site_mail SET news_records_json = ?, news_prev_records_json = ?, news_at = ?, checked_at = NULL WHERE site = ?site AND mail_domain = ? AND news_records_json = ?`, JSON.stringify(records), rotated ? row.cur : row.prev, rotated || !row.at ? now.toISOString() : row.at, site, mailDomain, row.cur)
      .run()) as { meta?: { changes?: number } };
    if (res?.meta?.changes) return 'ok';
  }
  return 'no_domain';
}

/**
 * The script's records, for ONE site: written only when the owner saved exactly this mail domain for this site on the
 * board. Replaces that site's records and nothing else (not the mail domain, not the tick, no other site).
 */
export async function storeScriptRecords(db: Db, site: string, mailDomain: string, records: MailRecord[], now = new Date()): Promise<'ok' | 'no_domain'> {
  const res = (await siteStatement(db, 'UPDATE site_mail SET records_json = ?, stalwart_at = ?, checked_at = NULL WHERE site = ?site AND mail_domain = ?', JSON.stringify(records), now.toISOString(), site, mailDomain)
    .run()) as { meta?: { changes?: number } };
  return res?.meta?.changes ? 'ok' : 'no_domain';
}
