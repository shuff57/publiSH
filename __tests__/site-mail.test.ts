// A client site's included mailbox (lib/site-mail.ts, lib/signed-mail-records.ts): the mail domain the board accepts,
// the DNS lookup (fails closed), the SPF/DMARC "change, never add a second" rules, the setup-call script's signed route
// that can write ONE site's records only, the owner's mail route, the gate entries, and that mail is never removed with
// the website domain. Every site, domain and key here is made up.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
const who = vi.hoisted(() => ({ owner: true }));
vi.mock('@/lib/publish-owner', async (orig) => ({
  ...(await orig<typeof import('@/lib/publish-owner')>()),
  currentOwner: async () => (who.owner ? { email: 'owner@lefthanddev.com', exp: 9e9 } : null),
}));

const { setSiteKey } = await import('@/lib/site');
const mail = await import('@/lib/site-mail');
const signed = await import('@/lib/signed-mail-records');
const scriptRoute = await import('@/app/api/publish/mail-records/route');
const ownerRoute = await import('@/app/api/publish/owner/mail/route');
const domainRoute = await import('@/app/api/publish/owner/domain/route');
const { refreshDomains, readDomains } = await import('@/lib/custom-domains');
const { showcaseGate } = await import('@/lib/showcase');
const sender = await import('../scripts/send-mail-records');

const KEY = 'tryout-m1';
const OTHER = 'tryout-m2';
const BOARD = 'https://publish.lefthanddev.com';
const MASTER = 'm'.repeat(40);
const ZONE = 'a'.repeat(32);

const db = () => d1(sqlite);
type MailRowDb = { site: string; mail_domain: string; records_json: string; existing_json: string; move_ok_at: string | null; stalwart_at: string | null; checked_at: string | null; news_records_json?: string };
const mailRows = () => sqlite.prepare('SELECT * FROM site_mail ORDER BY site').all() as MailRowDb[];
const mailOf = (site: string) => mailRows().find((r) => r.site === site);

/** The records Stalwart lists for a new domain (shape only; the real values come from the script). */
const RECORDS = [
  { type: 'MX', name: 'example.com', value: '10 smtp.lefthanddev.com' },
  { type: 'TXT', name: 'example.com', value: 'v=spf1 include:_spf.lefthanddev.com -all' },
  { type: 'TXT', name: 'rsa-1._domainkey.example.com', value: 'v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA' + 'Q'.repeat(300) },
  { type: 'TXT', name: 'ed-1._domainkey.example.com', value: 'v=DKIM1; k=ed25519; p=11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURo=' },
  { type: 'TXT', name: '_dmarc.example.com', value: 'v=DMARC1; p=quarantine; rua=mailto:postmaster@lefthanddev.com' },
  { type: 'CNAME', name: 'autoconfig.example.com', value: 'smtp.lefthanddev.com' },
  { type: 'CNAME', name: 'autodiscover.example.com', value: 'smtp.lefthanddev.com' },
  { type: 'CNAME', name: 'mta-sts.example.com', value: 'smtp.lefthanddev.com' },
  { type: 'TXT', name: '_mta-sts.example.com', value: 'v=STSv1; id=20261210' },
  { type: 'TXT', name: '_smtp._tls.example.com', value: 'v=TLSRPTv1; rua=mailto:postmaster@lefthanddev.com' },
  { type: 'SRV', name: '_imaps._tcp.example.com', value: '0 1 993 smtp.lefthanddev.com' },
  { type: 'SRV', name: '_submissions._tcp.example.com', value: '0 1 465 smtp.lefthanddev.com' },
];

/** DNS over HTTPS, faked: "TYPE name" → the answers' data as DNS gives it, 'fail' for no answer. */
function dns(answers: Record<string, string[] | 'fail'>) {
  const asked: string[] = [];
  const NUM: Record<string, number> = { MX: 15, TXT: 16, CNAME: 5, SRV: 33 };
  const impl = vi.fn(async (url: string | URL | Request) => {
    const u = new URL(String(url));
    const q = `${u.searchParams.get('type')} ${u.searchParams.get('name')}`;
    asked.push(q);
    const a = answers[q];
    if (a === 'fail') return new Response('nope', { status: 502 });
    if (!a) return Response.json({ Status: 3 });
    return Response.json({ Status: 0, Answer: a.map((data) => ({ type: NUM[u.searchParams.get('type') ?? ''], data })) });
  });
  return { impl: impl as unknown as typeof fetch, asked };
}
const GOOGLE = { 'MX example.com': ['1 aspmx.l.google.com.', '5 alt1.aspmx.l.google.com.'], 'TXT example.com': ['"v=spf1 include:_spf.google.com ~all"', '"google-site-verification=abc"'] };

function migrated(): DatabaseSync {
  const s = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) s.exec(readFileSync(path.join(dir, f), 'utf8'));
  return s;
}
const setWebsite = (site = KEY, host = 'www.example.com') => sqlite.prepare("INSERT INTO site_domains (site, hostname, cf_id, status) VALUES (?, ?, 'cf-1', 'verified')").run(site, host);
const setMail = (site: string, domain: string, o: { records?: unknown[]; move?: string } = {}) =>
  sqlite.prepare('INSERT INTO site_mail (site, mail_domain, records_json, stalwart_at, move_ok_at) VALUES (?, ?, ?, ?, ?)').run(site, domain, JSON.stringify(o.records ?? []), o.records ? '2026-12-10T10:00:00Z' : null, o.move ?? null);

beforeEach(() => {
  sqlite = migrated();
  for (const k of [KEY, OTHER]) sqlite.prepare("INSERT INTO hosted_sites (site_key, client, status) VALUES (?, 'Tryout Studio', 'preview')").run(k);
  who.owner = true;
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  setSiteKey(undefined);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('the mail domain', () => {
  it('suggests the website hostname without www', () => {
    expect(mail.defaultMailDomain('www.example.com')).toBe('example.com');
    expect(mail.defaultMailDomain('shop.example.com')).toBe('shop.example.com');
  });

  it('takes the website domain or a parent of it, nothing else', () => {
    expect(mail.readMailDomain('example.com', 'www.example.com')).toEqual({ domain: 'example.com' });
    expect(mail.readMailDomain('Example.COM.', 'shop.family.example.com')).toEqual({ domain: 'example.com' });
    expect(mail.readMailDomain('family.example.com', 'shop.family.example.com')).toEqual({ domain: 'family.example.com' });
    expect(mail.readMailDomain('shop.family.example.com', 'shop.family.example.com')).toEqual({ domain: 'shop.family.example.com' });
    expect(mail.readMailDomain('other.com', 'www.example.com')).toEqual({ refused: 'mail_not_parent' });
    // A look-alike suffix is not a parent.
    expect(mail.readMailDomain('ample.com', 'www.example.com')).toEqual({ refused: 'mail_not_parent' });
    expect(mail.readMailDomain('mail.example.com', 'www.example.com')).toEqual({ refused: 'mail_not_parent' });
  });

  it('never ours, never a registry suffix, never junk', () => {
    expect(mail.readMailDomain('lefthanddev.com', 'www.lefthanddev.com')).toEqual({ refused: 'mail_own' });
    expect(mail.readMailDomain('x.workers.dev', 'x.workers.dev')).toEqual({ refused: 'mail_own' });
    expect(mail.readMailDomain('co.uk', 'shop.example.co.uk')).toEqual({ refused: 'mail_bad' });
    expect(mail.readMailDomain('example.co.uk', 'shop.example.co.uk')).toEqual({ domain: 'example.co.uk' });
    for (const bad of ['', 'com', '*.example.com', 'me@example.com']) expect(mail.readMailDomain(bad, 'www.example.com'), bad).toEqual({ refused: 'mail_bad' });
  });

  it('saving needs the website domain, is unique, and is locked once the script has sent records', async () => {
    expect(await mail.saveMailDomain(db(), KEY, 'example.com', null)).toBe('mail_no_site_domain');
    expect(await mail.saveMailDomain(db(), KEY, 'example.com', 'www.example.com')).toBeNull();
    expect(mailOf(KEY)?.mail_domain).toBe('example.com');
    expect(await mail.saveMailDomain(db(), OTHER, 'example.com', 'shop.example.com')).toBe('mail_taken');
    // Before records arrive a change starts fresh: no lookup, no tick.
    sqlite.prepare("UPDATE site_mail SET move_ok_at = '2026-12-10T00:00:00Z', existing_json = '{\"ok\":true,\"at\":\"x\"}' WHERE site = ?").run(KEY);
    expect(await mail.saveMailDomain(db(), KEY, 'www.example.com', 'www.example.com')).toBeNull();
    expect(mailOf(KEY)).toMatchObject({ mail_domain: 'www.example.com', move_ok_at: null, existing_json: '{}' });
    // Records arrived: the domain can no longer change here.
    await mail.storeScriptRecords(db(), KEY, 'www.example.com', [{ type: 'MX', name: 'www.example.com', value: '10 smtp.lefthanddev.com' }]);
    expect(await mail.saveMailDomain(db(), KEY, 'example.com', 'www.example.com')).toBe('mail_locked');
    expect(mailOf(KEY)?.mail_domain).toBe('www.example.com');
    // The same domain again is fine (nothing changes).
    expect(await mail.saveMailDomain(db(), KEY, 'www.example.com', 'www.example.com')).toBeNull();
    expect(JSON.parse(mailOf(KEY)!.records_json)).toHaveLength(1);
  });
});

describe('the records the script sends', () => {
  it('takes every kind the card shows, as sent', () => {
    const r = mail.readRecords(RECORDS, 'example.com')!;
    expect(r).toHaveLength(RECORDS.length);
    expect(r[0]).toEqual({ type: 'MX', name: 'example.com', value: '10 smtp.lefthanddev.com' });
    expect(mail.readRecords([{ type: 'mx', name: 'Example.com.', value: '10 SMTP.lefthanddev.com.' }], 'example.com')).toEqual([{ type: 'MX', name: 'example.com', value: '10 smtp.lefthanddev.com' }]);
  });

  it('refuses the whole list for anything off: other domains, bad shapes, too many', () => {
    const one = (r: Record<string, unknown>) => mail.readRecords([r], 'example.com');
    expect(one({ type: 'MX', name: 'other.com', value: '10 smtp.lefthanddev.com' })).toBeNull();
    expect(one({ type: 'TXT', name: 'ample.com', value: 'x' })).toBeNull();
    expect(one({ type: 'A', name: 'example.com', value: '1.2.3.4' })).toBeNull();
    expect(one({ type: 'MX', name: 'example.com', value: 'smtp.lefthanddev.com' })).toBeNull();
    expect(one({ type: 'SRV', name: '_imaps._tcp.example.com', value: '0 1 smtp.lefthanddev.com' })).toBeNull();
    expect(one({ type: 'CNAME', name: 'autoconfig.example.com', value: 'not a host' })).toBeNull();
    expect(one({ type: 'TXT', name: 'example.com', value: 'a\nb' })).toBeNull();
    expect(one({ type: 'TXT', name: 'example.com', value: 'x'.repeat(4097) })).toBeNull();
    expect(mail.readRecords([], 'example.com')).toBeNull();
    expect(mail.readRecords(Array.from({ length: 41 }, (_, i) => ({ type: 'TXT', name: 'example.com', value: `v${i}` })), 'example.com')).toBeNull();
    expect(mail.readRecords('records', 'example.com')).toBeNull();
  });

  it('says what each is for', () => {
    const p = mail.readRecords(RECORDS, 'example.com')!.map((r) => mail.purposeOf(r, 'example.com'));
    expect(p).toEqual(['Mail arrives here', 'Allowed senders', 'Signature (RSA)', 'Signature (ed25519)', 'Policy', 'Mail app setup', 'Mail app setup', 'Secure delivery', 'Secure delivery', 'TLS reports', 'Mail app setup', 'Mail app setup']);
  });
});

describe('SPF: one record per name', () => {
  it('merges ours before their final all, keeping theirs', () => {
    expect(mail.mergeSpf(['v=spf1 include:_spf.google.com ~all'], 'v=spf1 a:smtp.lefthanddev.com -all')).toBe('v=spf1 include:_spf.google.com a:smtp.lefthanddev.com ~all');
    expect(mail.mergeSpf(['v=spf1 mx'], 'v=spf1 a:smtp.lefthanddev.com -all')).toBe('v=spf1 mx a:smtp.lefthanddev.com -all');
    expect(mail.mergeSpf(['v=spf1 include:x.example redirect=_spf.example'], 'v=spf1 a:smtp.lefthanddev.com -all')).toBe('v=spf1 include:x.example a:smtp.lefthanddev.com redirect=_spf.example -all');
    // Two of theirs (already broken) become one.
    expect(mail.mergeSpf(['v=spf1 include:a.example ~all', 'v=spf1 include:b.example -all'], 'v=spf1 a:smtp.lefthanddev.com -all')).toBe('v=spf1 include:a.example include:b.example a:smtp.lefthanddev.com ~all');
  });

  it('knows when theirs already has ours', () => {
    expect(mail.spfIncludes('v=spf1 include:_spf.google.com A:SMTP.lefthanddev.com ~all', 'v=spf1 a:smtp.lefthanddev.com -all')).toBe(true);
    expect(mail.spfIncludes('v=spf1 include:_spf.google.com ~all', 'v=spf1 a:smtp.lefthanddev.com -all')).toBe(false);
  });
});

describe('where their mail goes today', () => {
  it('names the provider in plain words, or the host', () => {
    expect(mail.whereMailGoes(['aspmx.l.google.com', 'alt1.aspmx.l.google.com'])).toBe('Google (Gmail)');
    expect(mail.whereMailGoes(['example-com.mail.protection.outlook.com'])).toBe('Microsoft (Outlook)');
    expect(mail.whereMailGoes(['route1.mx.cloudflare.net'])).toBe('Cloudflare Email Routing (forwarding)');
    expect(mail.whereMailGoes(['mx.someisp.example'])).toBe('mx.someisp.example');
    expect(mail.whereMailGoes([])).toBeNull();
    expect(mail.foreignMx(['smtp.lefthanddev.com', '.', 'aspmx.l.google.com'])).toEqual(['aspmx.l.google.com']);
  });
});

describe('the DNS lookup', () => {
  it('joins TXT pieces and drops quotes and trailing dots', () => {
    expect(mail.txtData('"v=DKIM1; k=rsa; p=AAA" "BBB"')).toBe('v=DKIM1; k=rsa; p=AAABBB');
    expect(mail.txtData('"say \\"hi\\""')).toBe('say "hi"');
    expect(mail.normalize('MX', '10 SMTP.lefthanddev.com.')).toBe('10 smtp.lefthanddev.com');
  });

  it('finds their MX, SPF and DMARC, and each of our names', async () => {
    const recs = mail.readRecords(RECORDS, 'example.com')!;
    const d = dns({ ...GOOGLE, 'TXT _dmarc.example.com': ['"v=DMARC1; p=none"'], 'TXT rsa-1._domainkey.example.com': [`"${RECORDS[2].value.slice(0, 200)}" "${RECORDS[2].value.slice(200)}"`] });
    const L = await mail.lookupMail('example.com', recs, d.impl, new Date('2026-12-11T10:00:00Z'));
    expect(L.ok).toBe(true);
    expect(L.mx).toEqual(['aspmx.l.google.com', 'alt1.aspmx.l.google.com']);
    expect(L.spf).toEqual(['v=spf1 include:_spf.google.com ~all']);
    expect(L.dmarc).toEqual(['v=DMARC1; p=none']);
    // The base three, then each name once (MX/TXT on the domain and _dmarc are not asked twice).
    expect(d.asked.filter((q) => q === 'TXT example.com')).toHaveLength(1);
    expect(d.asked).toContain('SRV _imaps._tcp.example.com');
    const card = mail.mailCard({ site: KEY, mailDomain: 'example.com', records: recs, lookup: L, moveOkAt: null, stalwartAt: 'x', checkedAt: null });
    expect(card.rows.find((r) => r.name === 'rsa-1._domainkey.example.com')?.found).toBe(true);
    expect(card.rows.find((r) => r.name === 'ed-1._domainkey.example.com')?.found).toBe(false);
  });

  it('fails closed: no answer to a base question means not ok', async () => {
    const L = await mail.lookupMail('example.com', [], dns({ 'MX example.com': 'fail' }).impl);
    expect(L.ok).toBe(false);
    const thrown = await mail.lookupMail('example.com', [], (async () => { throw new Error('offline'); }) as unknown as typeof fetch);
    expect(thrown.ok).toBe(false);
  });
});

describe('what the card shows', () => {
  const recs = () => mail.readRecords(RECORDS, 'example.com')!;
  const lookup = async (answers: Record<string, string[] | 'fail'>) => mail.lookupMail('example.com', recs(), dns(answers).impl);
  const card = async (answers: Record<string, string[] | 'fail'> | null, moveOkAt: string | null = null) =>
    mail.mailCard({ site: KEY, mailDomain: 'example.com', records: recs(), lookup: answers ? await lookup(answers) : null, moveOkAt, stalwartAt: 'x', checkedAt: null });

  it('their mail goes elsewhere: it says where, and our MX is held until the tick', async () => {
    const held = await card(GOOGLE);
    expect(held.elsewhere).toBe('Google (Gmail)');
    expect(held.mxHeld).toBe(true);
    expect(held.rows.some((r) => r.type === 'MX')).toBe(false);
    const ticked = await card(GOOGLE, '2026-12-11T10:00:00Z');
    expect(ticked.mxHeld).toBe(false);
    expect(ticked.rows.filter((r) => r.type === 'MX')).toHaveLength(1);
  });

  it('not looked up, or no answer: MX held all the same', async () => {
    expect((await card(null)).mxHeld).toBe(true);
    expect((await card(null)).rows.some((r) => r.type === 'MX')).toBe(false);
    expect((await card({ 'MX example.com': 'fail' })).mxHeld).toBe(true);
  });

  it('no mail anywhere, or only ours: MX shown', async () => {
    expect((await card({})).mxHeld).toBe(false);
    expect((await card({ 'MX example.com': ['10 smtp.lefthanddev.com.'] })).mxHeld).toBe(false);
    expect((await card({ 'MX example.com': ['10 smtp.lefthanddev.com.'] })).rows.find((r) => r.type === 'MX')?.found).toBe(true);
  });

  it('every record kind is there: SPF, both DKIM keys, DMARC, autoconfig, autodiscover, MTA-STS, TLS reports, SRV', async () => {
    const c = await card({}, 'x');
    expect(c.rows).toHaveLength(RECORDS.length);
    expect(c.rows.filter((r) => r.purpose.startsWith('Signature'))).toHaveLength(2);
  });

  it('their SPF exists: change it to the merged one, never add', async () => {
    const c = await card(GOOGLE);
    const spf = c.rows.find((r) => r.purpose === 'Allowed senders')!;
    expect(spf.verb).toBe('change');
    expect(spf.value).toBe('v=spf1 include:_spf.google.com include:_spf.lefthanddev.com ~all');
    expect(c.rows.filter((r) => r.purpose === 'Allowed senders')).toHaveLength(1);
    const none = await card({});
    expect(none.rows.find((r) => r.purpose === 'Allowed senders')?.verb).toBe('add');
    // Not looked up: never "add" either (it might exist).
    expect((await card(null)).rows.find((r) => r.purpose === 'Allowed senders')?.verb).toBe('unknown');
    // Theirs already has ours: keep it.
    const kept = await card({ 'TXT example.com': ['"v=spf1 include:_spf.google.com include:_spf.lefthanddev.com ~all"'] });
    expect(kept.rows.find((r) => r.purpose === 'Allowed senders')).toMatchObject({ verb: 'keep', found: true });
    // Two of theirs: flagged, one merged record shown.
    const two = await card({ 'TXT example.com': ['"v=spf1 include:a.example ~all"', '"v=spf1 include:b.example -all"'] });
    expect(two.spfMany).toBe(true);
    expect(two.rows.find((r) => r.purpose === 'Allowed senders')?.verb).toBe('change');
  });

  it('ours from an earlier run (p=quarantine), now p=reject: change it, not "keep theirs"', async () => {
    const tighter = recs().map((r) => (r.name === '_dmarc.example.com' ? { ...r, value: r.value.replace('p=quarantine', 'p=reject') } : r));
    const c = mail.mailCard({ site: KEY, mailDomain: 'example.com', records: tighter, lookup: await lookup({ 'TXT _dmarc.example.com': [`"${RECORDS[4].value}"`] }), moveOkAt: null, stalwartAt: 'x', checkedAt: null });
    expect(c.theirDmarc).toBeNull();
    expect(c.rows.find((r) => r.purpose === 'Policy')).toMatchObject({ verb: 'change', value: 'v=DMARC1; p=reject; rua=mailto:postmaster@lefthanddev.com' });
    // A client's own DMARC with other tags is still theirs.
    expect(mail.isOurEarlierDmarc('v=DMARC1; p=none; rua=mailto:dmarc@vendor.example', RECORDS[4].value)).toBe(false);
  });

  it('their DMARC exists: keep theirs, show none of ours', async () => {
    const c = await card({ 'TXT _dmarc.example.com': ['"v=DMARC1; p=none; rua=mailto:x@example.com"'] });
    expect(c.theirDmarc).toBe('v=DMARC1; p=none; rua=mailto:x@example.com');
    expect(c.rows.some((r) => r.purpose === 'Policy')).toBe(false);
    // Ours is the one there: shown as found.
    const ours = await card({ 'TXT _dmarc.example.com': [`"${RECORDS[4].value}"`] });
    expect(ours.theirDmarc).toBeNull();
    expect(ours.rows.find((r) => r.purpose === 'Policy')).toMatchObject({ verb: 'keep', found: true });
  });

  it('no records from the script yet: waiting, nothing to copy', () => {
    const c = mail.mailCard({ site: KEY, mailDomain: 'example.com', records: [], lookup: null, moveOkAt: null, stalwartAt: null, checkedAt: null });
    expect(c.waiting).toBe(true);
    expect(c.rows).toEqual([]);
  });
});

// --- the script's signed route ----------------------------------------------------------------------------------

const URL_ = `${BOARD}/api/publish/mail-records`;
async function signedPost(o: { site?: string; domain?: string; records?: unknown; key?: string; nowSec?: number; body?: string; headers?: Record<string, string>; tamper?: (b: string) => string } = {}) {
  const site = o.site ?? KEY;
  const domain = o.domain ?? 'example.com';
  const body = o.body ?? JSON.stringify({ site, domain, records: o.records ?? RECORDS });
  const key = o.key ?? (await signed.siteMailKey(MASTER, site));
  const headers = o.headers ?? (await signed.signMailRecords(key, site, domain, body, o.nowSec));
  return scriptRoute.POST(new Request(URL_, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: o.tamper ? o.tamper(body) : body }));
}

describe('the script’s signed route', () => {
  beforeEach(() => {
    setSiteKey('showcase');
    vi.stubEnv('PUBLISH_MAIL_SECRET', MASTER);
    setMail(KEY, 'example.com');
    setMail(OTHER, 'other.example', { move: '2026-12-01T00:00:00Z' });
  });

  it('stores the records for the site and mail domain the owner saved', async () => {
    const res = await signedPost();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, stored: RECORDS.length });
    expect(JSON.parse(mailOf(KEY)!.records_json)).toHaveLength(RECORDS.length);
    expect(mailOf(KEY)!.stalwart_at).not.toBeNull();
  });

  it('writes only its own site: another site’s key, or another site in the body, changes nothing', async () => {
    const before = mailOf(OTHER);
    // Site B's records signed with site A's key.
    expect((await signedPost({ site: OTHER, domain: 'other.example', records: [{ type: 'MX', name: 'other.example', value: '10 smtp.lefthanddev.com' }], key: await signed.siteMailKey(MASTER, KEY) })).status).toBe(401);
    // Site A's key, but the body names site A's site with site B's domain: not on the board.
    expect((await signedPost({ domain: 'other.example', records: [{ type: 'MX', name: 'other.example', value: '10 smtp.lefthanddev.com' }] })).status).toBe(409);
    expect(mailOf(OTHER)).toEqual(before);
    expect(mailOf(KEY)!.records_json).toBe('[]');
  });

  it('never touches the mail domain or the tick', async () => {
    await signedPost({ site: OTHER, domain: 'other.example', records: [{ type: 'MX', name: 'other.example', value: '10 smtp.lefthanddev.com' }] });
    expect(mailOf(OTHER)).toMatchObject({ mail_domain: 'other.example', move_ok_at: '2026-12-01T00:00:00Z' });
  });

  it('the master itself is not a site key', async () => {
    expect((await signedPost({ key: MASTER })).status).toBe(401);
    expect(mailOf(KEY)!.records_json).toBe('[]');
  });

  it('refuses a replay', async () => {
    const body = JSON.stringify({ site: KEY, domain: 'example.com', records: RECORDS });
    const headers = await signed.signMailRecords(await signed.siteMailKey(MASTER, KEY), KEY, 'example.com', body);
    expect((await signedPost({ body, headers })).status).toBe(200);
    const again = await signedPost({ body, headers });
    expect(again.status).toBe(401);
    expect(await again.json()).toMatchObject({ error: 'replay' });
  });

  it('the time window is 60 seconds, and a stale one says how far off', async () => {
    // The clock is frozen (Date only; promises and crypto run as usual), so the route reads the same second the test
    // signed with, however slow the machine. Checked just before and exactly at a second boundary.
    try {
      for (const at of ['2026-12-11T10:00:59.999Z', '2026-12-11T10:01:00.000Z']) {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date(at));
        const now = Math.floor(Date.now() / 1000);
        const late = await signedPost({ nowSec: now - 90 });
        expect(late.status, at).toBe(401);
        expect(await late.json(), at).toMatchObject({ error: 'stale', off_by_seconds: 90 });
        expect((await signedPost({ nowSec: now - 61 })).status, at).toBe(401);
        expect((await signedPost({ nowSec: now + 61 })).status, at).toBe(401);
        // Exactly 60 seconds off is still inside the window, both ways.
        expect((await signedPost({ nowSec: now - 60 })).status, at).toBe(200);
        expect((await signedPost({ nowSec: now + 60 })).status, at).toBe(200);
        vi.useRealTimers();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('a changed body fails the signature', async () => {
    const res = await signedPost({ tamper: (b) => b.replace('10 smtp.lefthanddev.com', '10 mx.evil.example') });
    expect(res.status).toBe(401);
    expect(mailOf(KEY)!.records_json).toBe('[]');
  });

  it('the script can’t make a mail domain: one the owner didn’t save is 409', async () => {
    sqlite.prepare("INSERT INTO hosted_sites (site_key, client, status) VALUES ('tryout-m3', 'Tryout', 'preview')").run();
    expect((await signedPost({ site: 'tryout-m3', domain: 'new.example', records: [{ type: 'MX', name: 'new.example', value: '10 smtp.lefthanddev.com' }] })).status).toBe(409);
    expect(mailRows()).toHaveLength(2);
  });

  it('unsigned, bad records, not set up, not publiSH', async () => {
    expect((await signedPost({ headers: {} })).status).toBe(401);
    expect((await signedPost({ records: [{ type: 'A', name: 'example.com', value: '1.2.3.4' }] })).status).toBe(400);
    expect((await signedPost({ body: 'not json' })).status).toBe(400);
    vi.stubEnv('PUBLISH_MAIL_SECRET', 'short');
    expect((await signedPost()).status).toBe(503);
    vi.stubEnv('PUBLISH_MAIL_SECRET', MASTER);
    setSiteKey('4u3d');
    expect((await signedPost()).status).toBe(404);
  });

  it('an hourly limit of its own', async () => {
    const fill = (site: string) => {
      for (let i = 0; i < signed.PER_HOUR; i++) sqlite.prepare('INSERT INTO mail_record_requests (nonce, site, seen_at) VALUES (?, ?, ?)').run(`${site}-${i}`, site, Math.floor(Date.now() / 1000));
    };
    // Another site's hour is used up: this one still sends.
    fill(OTHER);
    expect((await signedPost()).status).toBe(200);
    // This site's hour is used up.
    fill(KEY);
    expect((await signedPost()).status).toBe(429);
    // The report's and the preview password's quotas are untouched.
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM report_requests').all()[0]).toEqual({ n: 0 });
  });

  it('the gate lets its POST through (not as an owner POST), and nothing else', () => {
    expect(showcaseGate(new Request(URL_, { method: 'POST' }))).toBeNull();
    expect(showcaseGate(new Request(URL_))?.status).toBe(302);
    expect(showcaseGate(new Request(URL_, { method: 'PUT' }))?.status).toBe(405);
  });

  it('the sender helper signs what the route accepts, and prints no key', async () => {
    const posted: { url: string; status: number }[] = [];
    const post = async (url: string, headers: Record<string, string>, body: string) => {
      const res = await scriptRoute.POST(new Request(url, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body }));
      posted.push({ url, status: res.status });
      return { status: res.status, text: await res.text() };
    };
    const r = await sender.run([KEY, '--domain', 'example.com', '--master-file', '/x'], JSON.stringify(RECORDS), post, () => MASTER);
    expect(r).toEqual({ out: `Sent: the board has ${RECORDS.length} mail records for ${KEY} (example.com).`, code: 0 });
    expect(posted[0].url).toBe(URL_);
    expect(r.out).not.toContain(MASTER);
    const perSite = await signed.siteMailKey(MASTER, KEY);
    const r2 = await sender.run([KEY, '--domain', 'example.com', '--key-file', '/k'], JSON.stringify({ records: RECORDS }), post, () => perSite);
    expect(r2.code).toBe(0);
    expect(r2.out).not.toContain(perSite);
    const wrongDomain = await sender.run([KEY, '--domain', 'nope.example', '--master-file', '/x'], JSON.stringify([{ type: 'MX', name: 'nope.example', value: '10 smtp.lefthanddev.com' }]), post, () => MASTER);
    expect(wrongDomain.code).toBe(1);
    expect(wrongDomain.out).toContain('type it on the card first');
    expect((await sender.run([KEY, '--domain', 'example.com'], '[]', post, () => MASTER)).code).toBe(1);
    // A clock a few minutes off is named.
    const stale = await sender.run([KEY, '--domain', 'example.com', '--master-file', '/x'], JSON.stringify(RECORDS), async () => ({ status: 401, text: JSON.stringify({ ok: false, error: 'stale', off_by_seconds: 185 }) }), () => MASTER);
    expect(stale.out).toContain('185 seconds behind');
    expect((await sender.run([KEY, '--domain', 'example.com', '--master-file', '/x', '--origin', 'http://evil.example'], '[]', post, () => MASTER)).code).toBe(1);
  });

  it('--newsletters (Phase 3’s news mode): records under news.<domain>, marked in the signed body, stored apart', async () => {
    const post = async (url: string, headers: Record<string, string>, body: string) => {
      const res = await scriptRoute.POST(new Request(url, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body }));
      return { status: res.status, text: await res.text() };
    };
    const news = [
      { type: 'MX', name: 'news.example.com', value: '10 smtp.lefthanddev.com' },
      { type: 'TXT', name: 'news.example.com', value: 'v=spf1 include:_spf.lefthanddev.com -all' },
      { type: 'TXT', name: 'v1-rsa-20270101._domainkey.news.example.com', value: 'v=DKIM1; k=rsa; p=MIIBtest' },
      { type: 'TXT', name: 'v1-ed25519-20270101._domainkey.news.example.com', value: 'v=DKIM1; k=ed25519; p=edtest' },
    ];
    // A mailbox record on the main domain is refused in this mode, before anything is sent.
    const wrong = await sender.run([KEY, '--domain', 'example.com', '--master-file', '/x', '--newsletters'], JSON.stringify([...news, RECORDS[0]]), post, () => MASTER);
    expect(wrong).toMatchObject({ code: 1, out: expect.stringContaining('a name on news.example.com') });
    const signedOnly = await sender.run([KEY, '--domain', 'example.com', '--master-file', '/x', '--newsletters', '--sign-only'], JSON.stringify(news), post, () => MASTER);
    expect(JSON.parse(JSON.parse(signedOnly.out).body)).toMatchObject({ site: KEY, domain: 'example.com', for: 'newsletters' });
    const r = await sender.run([KEY, '--domain', 'example.com', '--master-file', '/x', '--newsletters'], JSON.stringify(news), post, () => MASTER);
    expect(r).toEqual({ out: `Sent: the board has 4 newsletter records for ${KEY} (news.example.com).`, code: 0 });
    expect(JSON.parse(mailOf(KEY)!.news_records_json ?? '[]')).toHaveLength(4);
    expect(mailOf(KEY)!.records_json).toBe('[]');
    expect(mailOf(KEY)!.stalwart_at).toBeNull();
  });
});

// --- the owner's mail route -------------------------------------------------------------------------------------

describe('the owner’s mail route', () => {
  const post = (form: Record<string, string>, headers: Record<string, string> = { origin: BOARD }) =>
    ownerRoute.POST(new Request(`${BOARD}/api/publish/owner/mail`, { method: 'POST', headers, body: new URLSearchParams(form) }));
  const where = (res: Response) => res.headers.get('location') ?? '';
  beforeEach(() => {
    setSiteKey('showcase');
    setWebsite();
    vi.stubGlobal('fetch', dns(GOOGLE).impl);
  });

  it('saves the mail domain and looks it up at once', async () => {
    const res = await post({ site: KEY, action: 'save', domain: 'example.com' });
    expect(where(res)).toBe(`${BOARD}/admin?saved=${KEY}&site=${KEY}&did=mail_save#site-${KEY}`);
    expect(mailOf(KEY)?.mail_domain).toBe('example.com');
    expect(JSON.parse(mailOf(KEY)!.existing_json)).toMatchObject({ ok: true, mx: ['aspmx.l.google.com', 'alt1.aspmx.l.google.com'] });
  });

  it('refuses a domain that isn’t the website’s or above it, on that card', async () => {
    expect(where(await post({ site: KEY, action: 'save', domain: 'other.com' }))).toBe(`${BOARD}/admin?error=mail_not_parent&site=${KEY}&did=mail_save#site-${KEY}`);
    expect(mailRows()).toHaveLength(0);
  });

  it('the tick is stored with its date, and can be taken back', async () => {
    await post({ site: KEY, action: 'save', domain: 'example.com' });
    await post({ site: KEY, action: 'move' });
    const first = mailOf(KEY)!.move_ok_at;
    expect(first).toMatch(/^\d{4}-\d\d-\d\dT/);
    await post({ site: KEY, action: 'move' });
    expect(mailOf(KEY)!.move_ok_at).toBe(first);
    await post({ site: KEY, action: 'hold' });
    expect(mailOf(KEY)!.move_ok_at).toBeNull();
  });

  it('once the script has put the domain on the mail server, the tick can’t be taken back here', async () => {
    await post({ site: KEY, action: 'save', domain: 'example.com' });
    await post({ site: KEY, action: 'move' });
    const ticked = mailOf(KEY)!.move_ok_at;
    expect(await mail.storeScriptRecords(db(), KEY, 'example.com', RECORDS as never)).toBe('ok');
    expect(where(await post({ site: KEY, action: 'hold' }))).toBe(`${BOARD}/admin?error=mail_on_server&site=${KEY}&did=mail_hold#site-${KEY}`);
    expect(mailOf(KEY)!.move_ok_at).toBe(ticked);
    // Records alone (an older row with no stalwart date) or the date alone: either one means it is on the server.
    sqlite.prepare('UPDATE site_mail SET stalwart_at = NULL WHERE site = ?').run(KEY);
    expect(await mail.setMoveOk(db(), KEY, false)).toBe('mail_on_server');
    sqlite.prepare("UPDATE site_mail SET stalwart_at = '2026-12-10T10:00:00Z', records_json = '[]' WHERE site = ?").run(KEY);
    expect(await mail.setMoveOk(db(), KEY, false)).toBe('mail_on_server');
    expect(mailOf(KEY)!.move_ok_at).toBe(ticked);
    // Ticking again is still fine.
    expect(await mail.setMoveOk(db(), KEY, true)).toBeNull();
  });

  it('nobody else: signed out, another origin, not publiSH, not a board site', async () => {
    who.owner = false;
    expect(where(await post({ site: KEY, action: 'save', domain: 'example.com' }))).toBe(`${BOARD}/admin?error=signed_out`);
    who.owner = true;
    expect((await post({ site: KEY, action: 'save', domain: 'example.com' }, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await post({ site: KEY, action: 'save', domain: 'example.com' }, {})).status).toBe(403);
    expect(where(await post({ site: '4u3d', action: 'save', domain: 'example.com' }))).toBe(`${BOARD}/admin?error=mail_failed`);
    expect(where(await post({ site: KEY, action: 'records', domain: 'example.com' }))).toBe(`${BOARD}/admin?error=mail_failed`);
    setSiteKey('4u3d');
    expect((await post({ site: KEY, action: 'save', domain: 'example.com' })).status).toBe(404);
    expect(mailRows()).toHaveLength(0);
  });

  it('the owner route can’t write records: only the script can', async () => {
    await post({ site: KEY, action: 'save', domain: 'example.com', records_json: JSON.stringify(RECORDS) });
    expect(mailOf(KEY)!.records_json).toBe('[]');
  });

  it('the gate lets the owner’s POST through to the route (which checks the owner)', () => {
    expect(showcaseGate(new Request(`${BOARD}/api/publish/owner/mail`, { method: 'POST' }))).toBeNull();
    expect(showcaseGate(new Request(`${BOARD}/api/publish/owner/mail`))).not.toBeNull();
  });
});

// --- mail stays when the website domain goes -------------------------------------------------------------------------

describe('mail is kept apart from the website domain', () => {
  beforeEach(() => {
    setSiteKey('showcase');
    setWebsite();
    setMail(KEY, 'example.com', { records: RECORDS, move: '2026-12-10T12:00:00Z' });
  });

  it('removing the website domain on the board leaves the mailbox as it was', async () => {
    vi.stubEnv('CF_ZONE_ID', ZONE);
    vi.stubEnv('CF_CUSTOM_HOSTNAMES_TOKEN', 'test-token');
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: true, result: null })));
    const before = mailOf(KEY);
    const res = await domainRoute.POST(new Request(`${BOARD}/api/publish/owner/domain`, { method: 'POST', headers: { origin: BOARD }, body: new URLSearchParams({ site: KEY, action: 'remove' }) }));
    expect(res.headers.get('location')).toContain('did=domain_remove');
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM site_domains').all()[0]).toEqual({ n: 0 });
    expect(mailOf(KEY)).toEqual(before);
  });

  it('the daily re-check falling the website back leaves the mailbox as it was', async () => {
    sqlite.prepare("UPDATE site_domains SET checked_at = '2026-01-01T00:00:00Z', in_use_at = '2026-01-01T00:00:00Z'").run();
    const before = mailOf(KEY);
    const cf = vi.fn(async () => Response.json({ success: true, result: { id: 'cf-1', status: 'pending', ssl: { status: 'pending_validation' } } }));
    const { default: worker } = await import('../custom-worker.js');
    const waits: Promise<unknown>[] = [];
    vi.stubGlobal('fetch', cf);
    await worker.scheduled({}, { SITE: 'showcase', DB: db(), CF_ZONE_ID: ZONE, CF_CUSTOM_HOSTNAMES_TOKEN: 'test-token' }, { waitUntil: (p: Promise<unknown>) => void waits.push(p) });
    await Promise.allSettled(waits);
    expect((await readDomains(db())).get(KEY)?.status).toBe('pending');
    // The mailbox stays as it was: its domain, records and tick. (The same daily run also looks its DNS up again for the
    // newsletters' records-green check, so only the lookup and its time may change.)
    const kept = (m: ReturnType<typeof mailOf>) => (m ? { ...m, existing_json: null, checked_at: null } : m);
    expect(kept(mailOf(KEY))).toEqual(kept(before));
    // It was looked up again (fail closed here: the stub answers no DNS, so it isn't green).
    expect(before?.checked_at).toBeNull();
    expect(mailOf(KEY)?.checked_at).not.toBeNull();
    // And the board's own refresh, the same way.
    await refreshDomains(db(), { zoneId: ZONE, token: 't' }, await readDomains(db()), cf as unknown as typeof fetch, new Date('2027-01-01T00:00:00Z'));
    expect(kept(mailOf(KEY))).toEqual(kept(before));
  });
});

describe('the board load’s lookups', () => {
  it('two at a time, oldest first, none asked again within the minute', async () => {
    const now = new Date('2026-12-11T10:00:00Z');
    const at = (min: number) => new Date(now.getTime() - min * 60_000).toISOString();
    for (const [site, domain, checked] of [[KEY, 'a.example', at(5)], [OTHER, 'b.example', at(30)], ['tryout-m3', 'c.example', null], ['tryout-m4', 'd.example', at(0.5)]] as const)
      sqlite.prepare('INSERT INTO site_mail (site, mail_domain, checked_at) VALUES (?, ?, ?)').run(site, domain, checked);
    const d = dns({});
    expect(await mail.refreshMail(db(), await mail.readMail(db()), d.impl, now)).toBe(2);
    const asked = new Set(d.asked.map((q) => q.split(' ')[1].replace(/^_dmarc\./, '')));
    expect([...asked].sort()).toEqual(['b.example', 'c.example']);
  });
});

describe('the sender for the setup-call script (agreed with the LeftHandDev coordinator)', () => {
  beforeEach(() => {
    setSiteKey('showcase');
    vi.stubEnv('PUBLISH_MAIL_SECRET', MASTER);
    setMail(KEY, 'example.com');
  });

  it('--sign-only prints { url, headers, body } without posting, and that request is accepted once', async () => {
    const post = vi.fn();
    const r = await sender.run([KEY, '--domain', 'example.com', '--master-file', '/x', '--sign-only'], JSON.stringify(RECORDS), post, () => MASTER);
    expect(r.code).toBe(0);
    expect(post).not.toHaveBeenCalled();
    expect(r.out).not.toContain(MASTER);
    expect(r.out).not.toContain(await signed.siteMailKey(MASTER, KEY));
    const { url, headers, body } = JSON.parse(r.out) as { url: string; headers: Record<string, string>; body: string };
    expect(url).toBe(URL_);
    expect(headers['content-type']).toBe('application/json');
    const send = () => scriptRoute.POST(new Request(url, { method: 'POST', headers, body }));
    expect((await send()).status).toBe(200);
    expect((await send()).status).toBe(401);
  });

  it('reads the master from a pipe (process substitution), once', async () => {
    const { mkdtempSync, rmSync } = await import('node:fs');
    const { execFileSync, spawn } = await import('node:child_process');
    const { tmpdir } = await import('node:os');
    const dir = mkdtempSync(path.join(tmpdir(), 'mail-fifo-'));
    const fifo = path.join(dir, 'master');
    try {
      execFileSync('mkfifo', [fifo]);
      const writer = spawn('sh', ['-c', `printf '%s\\n' "$0" > "$1"`, MASTER, fifo]);
      const closed = new Promise((ok) => writer.on('close', ok));
      const r = await sender.run([KEY, '--domain', 'example.com', '--master-file', fifo, '--sign-only'], JSON.stringify(RECORDS));
      await closed;
      expect(r.code).toBe(0);
      const { url, headers, body } = JSON.parse(r.out) as { url: string; headers: Record<string, string>; body: string };
      expect((await scriptRoute.POST(new Request(url, { method: 'POST', headers, body }))).status).toBe(200);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
