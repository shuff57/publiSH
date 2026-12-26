// A client site's own domain on publiSH's owner board (lib/custom-domains.ts, app/api/publish/owner/domain): which domains
// it accepts, the Cloudflare calls (add, check, remove) with fetch mocked, the records it shows (only Cloudflare's), and
// that only the signed-in owner can press any of it. Every site and domain here is made up.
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
const domains = await import('@/lib/custom-domains');
const { FALLBACK_ORIGIN, addDomain, checkDomain, isClientHostname, markInUse, readDomains, readHostname, recordsFrom, refreshDomains, removeDomain, statusFrom, cfConfig } = domains;
const route = await import('@/app/api/publish/owner/domain/route');
const { showcaseGate } = await import('@/lib/showcase');

const ZONE = 'a'.repeat(32);
const TOKEN = 'cf-test-token-never-logged';
const CF = { zoneId: ZONE, token: TOKEN };
const KEY = 'tryout-d1';
const BOARD = 'https://publish.lefthanddev.com';
const API = `https://api.cloudflare.com/client/v4/zones/${ZONE}/custom_hostnames`;

function migrated(): DatabaseSync {
  const db = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) db.exec(readFileSync(path.join(dir, f), 'utf8'));
  return db;
}
const db = () => d1(sqlite);
const rows = () => sqlite.prepare("SELECT * FROM site_domains ORDER BY site").all() as { site: string; hostname: string; cf_id: string; status: string; records_json: string; verified_at: string | null; in_use_at: string | null; checked_at: string | null; problem: string }[];

/** Cloudflare's custom hostname, as its API answers (the parts read here). */
const hostname = (o: { id?: string; host?: string; active?: boolean; txt?: boolean; ssl?: string } = {}) => ({
  id: o.id ?? 'cf-1',
  hostname: o.host ?? 'www.example.com',
  status: o.active ? 'active' : 'pending',
  ...(o.txt === false ? {} : { ownership_verification: { type: 'txt', name: `_cf-custom-hostname.${o.host ?? 'www.example.com'}`, value: 'owner-proof-123' } }),
  ssl: { status: o.ssl ?? (o.active ? 'active' : 'pending_validation'), validation_records: [] as unknown[] },
});
type Call = { url: string; method: string; body: unknown; auth: string | null };
function cloudflare(answers: Array<{ status?: number; body: unknown }>) {
  const calls: Call[] = [];
  const impl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : null, auth: new Headers(init?.headers).get('authorization') });
    const a = answers.shift() ?? { status: 500, body: { success: false, errors: [] } };
    return new Response(JSON.stringify(a.body), { status: a.status ?? 200, headers: { 'content-type': 'application/json' } });
  });
  return { impl: impl as unknown as typeof fetch, calls };
}
const ok = (result: unknown) => ({ body: { success: true, result } });

beforeEach(() => {
  sqlite = migrated();
  // A site made without a build (scripts/provision-site.ts): the ledger lists it, its stage is the board's.
  sqlite.prepare("INSERT INTO hosted_sites (site_key, client, status) VALUES (?, 'Tryout Studio', 'preview')").run(KEY);
  who.owner = true;
});
afterEach(() => {
  setSiteKey(undefined);
  delete process.env.CF_ZONE_ID;
  delete process.env.CF_CUSTOM_HOSTNAMES_TOKEN;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('what the board accepts as a domain', () => {
  it('reads what is typed as meant', () => {
    for (const [typed, host] of [
      ['www.example.com', 'www.example.com'],
      ['  WWW.Example.COM  ', 'www.example.com'],
      ['https://www.example.com/shop?x=1', 'www.example.com'],
      ['www.example.com.', 'www.example.com'],
      ['http://example.com:443/', 'example.com'],
      ['shop.example.co.uk', 'shop.example.co.uk'],
      ['www.bücher.example', 'www.xn--bcher-kva.example'],
    ]) expect(readHostname(typed), typed).toEqual({ host });
  });

  it('refuses what is not a plain hostname', () => {
    for (const typed of ['', 'example', '*.example.com', '192.168.1.1', '[::1]', 'me@example.com', 'www example.com', '-bad.example.com', 'x'.repeat(64) + '.com', 'www.example.com\\evil', 'a..b.com'])
      expect(readHostname(typed), typed).toEqual({ refused: 'domain_bad' });
  });

  it('refuses our own addresses and the platforms’', () => {
    for (const typed of ['lefthanddev.com', 'www.lefthanddev.com', 'shop.lefthanddev.com', 'x.your-account.workers.dev', 'site.pages.dev', 'localhost.localhost', 'evil.LEFTHANDDEV.com.'])
      expect(readHostname(typed), typed).toEqual({ refused: 'domain_own' });
    // A look-alike is somebody else's domain, not ours.
    expect(readHostname('notlefthanddev.com')).toEqual({ host: 'notlefthanddev.com' });
  });

  it('isClientHostname takes only an already clean client hostname', () => {
    expect(isClientHostname('www.example.com')).toBe(true);
    for (const v of ['WWW.example.com', 'https://www.example.com', 'www.lefthanddev.com', '', null, 42]) expect(isClientHostname(v), String(v)).toBe(false);
  });
});

describe('the records shown are Cloudflare’s', () => {
  it('the CNAME to the fallback origin, then each TXT record Cloudflare returned', () => {
    const r = hostname();
    r.ssl.validation_records = [{ txt_name: '_acme-challenge.www.example.com', txt_value: 'cert-proof' }, { http_url: 'http://x/.well-known/y', http_body: 'z' }];
    expect(recordsFrom('www.example.com', r)).toEqual([
      { type: 'CNAME', name: 'www.example.com', value: FALLBACK_ORIGIN },
      { type: 'TXT', name: '_cf-custom-hostname.www.example.com', value: 'owner-proof-123' },
      { type: 'TXT', name: '_acme-challenge.www.example.com', value: 'cert-proof' },
    ]);
  });

  it('no TXT record is made up when Cloudflare gave none', () => {
    expect(recordsFrom('www.example.com', hostname({ txt: false }))).toEqual([{ type: 'CNAME', name: 'www.example.com', value: FALLBACK_ORIGIN }]);
    expect(recordsFrom('www.example.com', null)).toHaveLength(1);
  });

  it('verified only when the hostname and its certificate are both active', () => {
    expect(statusFrom(hostname({ active: true })).status).toBe('verified');
    expect(statusFrom({ ...hostname({ active: true }), ssl: { status: 'pending_validation' } }).status).toBe('pending');
    expect(statusFrom(hostname()).status).toBe('pending');
    expect(statusFrom({ ...hostname(), verification_errors: ['custom hostname does not CNAME to this zone.'] }).problem).toBe('custom hostname does not CNAME to this zone.');
  });

  it('needs both a zone id and a token', () => {
    expect(cfConfig({ CF_ZONE_ID: ZONE, CF_CUSTOM_HOSTNAMES_TOKEN: TOKEN })).toEqual(CF);
    expect(cfConfig({ CF_ZONE_ID: ZONE })).toBeNull();
    expect(cfConfig({ CF_CUSTOM_HOSTNAMES_TOKEN: TOKEN })).toBeNull();
    expect(cfConfig({ CF_ZONE_ID: 'not-a-zone', CF_CUSTOM_HOSTNAMES_TOKEN: TOKEN })).toBeNull();
  });
});

describe('add, check, remove', () => {
  it('add makes the custom hostname with HTTP validation and keeps its records', async () => {
    const cf = cloudflare([ok(hostname())]);
    expect(await addDomain(db(), CF, KEY, 'https://WWW.example.com/', cf.impl)).toBeNull();
    expect(cf.calls).toEqual([{ url: API, method: 'POST', body: { hostname: 'www.example.com', ssl: { method: 'http', type: 'dv' } }, auth: `Bearer ${TOKEN}` }]);
    const [r] = rows();
    expect(r).toMatchObject({ site: KEY, hostname: 'www.example.com', cf_id: 'cf-1', status: 'pending', verified_at: null });
    expect(JSON.parse(r.records_json)).toHaveLength(2);
  });

  it('a refused add leaves nothing behind, and says when Cloudflare already holds the domain', async () => {
    expect(await addDomain(db(), CF, KEY, 'www.example.com', cloudflare([{ status: 409, body: { success: false, errors: [{ code: 1406 }] } }]).impl)).toBe('domain_cloudflare');
    expect(rows()).toHaveLength(0);
    expect(await addDomain(db(), CF, KEY, 'www.example.com', cloudflare([{ status: 500, body: {} }]).impl)).toBe('domain_failed');
  });

  it('says what a refusal means: no answer, a refused address (400 1411), or a key without the permission', async () => {
    const { cfError } = await import('@/lib/custom-domains');
    expect(cfError({ status: 0, codes: [] })).toBe('domain_failed');
    expect(cfError({ status: 502, codes: [] })).toBe('domain_failed');
    expect(cfError({ status: 400, codes: [1411] })).toBe('domain_refused');
    expect(cfError({ status: 403, codes: [] })).toBe('domain_key');
    expect(cfError({ status: 400, codes: [10000] })).toBe('domain_key');
    expect(cfError({ status: 409, codes: [1406] })).toBe('domain_cloudflare');
    // Through Add: the reserved-name refusal Cloudflare gave on the live board (2026-12-10), and nothing is kept.
    expect(await addDomain(db(), CF, KEY, 'www.example.com', cloudflare([{ status: 400, body: { success: false, errors: [{ code: 1411 }] } }]).impl)).toBe('domain_refused');
    expect(await addDomain(db(), CF, KEY, 'www.example.com', cloudflare([{ status: 403, body: { success: false, errors: [{ code: 10000 }] } }]).impl)).toBe('domain_key');
    expect(rows()).toHaveLength(0);
  });

  it('one domain per site, one site per domain; bad input never reaches Cloudflare', async () => {
    sqlite.prepare("INSERT INTO hosted_sites (site_key, status) VALUES ('tryout-d2', 'preview')").run();
    await addDomain(db(), CF, KEY, 'www.example.com', cloudflare([ok(hostname())]).impl);
    const cf = cloudflare([]);
    expect(await addDomain(db(), CF, KEY, 'www.example.org', cf.impl)).toBe('domain_has');
    expect(await addDomain(db(), CF, 'tryout-d2', 'WWW.EXAMPLE.COM', cf.impl)).toBe('domain_taken');
    expect(await addDomain(db(), CF, 'tryout-d2', 'shop.lefthanddev.com', cf.impl)).toBe('domain_own');
    expect(await addDomain(db(), CF, 'tryout-d2', 'not a domain', cf.impl)).toBe('domain_bad');
    expect(cf.calls).toHaveLength(0);
  });

  it('check keeps what Cloudflare says: records filled in later, then verified once', async () => {
    await addDomain(db(), CF, KEY, 'www.example.com', cloudflare([ok(hostname({ txt: false }))]).impl);
    expect(JSON.parse(rows()[0].records_json)).toHaveLength(1);
    await checkDomain(db(), CF, KEY, cloudflare([ok(hostname())]).impl, new Date('2026-12-11T10:00:00Z'));
    expect(JSON.parse(rows()[0].records_json)).toHaveLength(2);
    await checkDomain(db(), CF, KEY, cloudflare([ok(hostname({ active: true }))]).impl, new Date('2026-12-11T10:05:00Z'));
    expect(rows()[0]).toMatchObject({ status: 'verified', verified_at: '2026-12-11T10:05:00.000Z' });
    await checkDomain(db(), CF, KEY, cloudflare([ok(hostname({ active: true }))]).impl, new Date('2026-12-11T11:00:00Z'));
    expect(rows()[0].verified_at).toBe('2026-12-11T10:05:00.000Z');
    const cf = cloudflare([ok(hostname({ active: true }))]);
    await checkDomain(db(), CF, KEY, cf.impl);
    expect(cf.calls[0]).toMatchObject({ url: `${API}/cf-1`, method: 'GET' });
  });

  it('remove takes it off Cloudflare first; a failed delete keeps the row', async () => {
    await addDomain(db(), CF, KEY, 'www.example.com', cloudflare([ok(hostname())]).impl);
    expect(await removeDomain(db(), CF, KEY, cloudflare([{ status: 500, body: { success: false } }]).impl)).toBe('domain_failed');
    expect(rows()).toHaveLength(1);
    const cf = cloudflare([{ status: 404, body: { success: false, errors: [{ code: 1436 }] } }]);
    expect(await removeDomain(db(), CF, KEY, cf.impl)).toBeNull();
    expect(cf.calls[0]).toMatchObject({ url: `${API}/cf-1`, method: 'DELETE' });
    expect(rows()).toHaveLength(0);
  });

  it('asks again about pending domains after a minute, verified ones after a day', async () => {
    await addDomain(db(), CF, KEY, 'www.example.com', cloudflare([ok(hostname())]).impl, new Date('2026-12-11T10:00:00Z'));
    const soon = cloudflare([ok(hostname({ active: true }))]);
    await refreshDomains(db(), CF, await readDomains(db()), soon.impl, new Date('2026-12-11T10:00:30Z'));
    expect(soon.calls).toHaveLength(0);
    const later = cloudflare([ok(hostname({ active: true }))]);
    await refreshDomains(db(), CF, await readDomains(db()), later.impl, new Date('2026-12-11T10:01:00Z'));
    expect(later.calls).toHaveLength(1);
    expect(rows()[0].status).toBe('verified');
    const none = cloudflare([]);
    await refreshDomains(db(), CF, await readDomains(db()), none.impl, new Date('2026-12-11T11:00:00Z'));
    await refreshDomains(db(), null, await readDomains(db()), none.impl, new Date('2026-12-11T11:00:00Z'));
    expect(none.calls).toHaveLength(0);
    // A day later the verified one is asked again; its records were removed, so it is pending again, with the reason.
    const daily = cloudflare([ok({ ...hostname(), verification_errors: ['custom hostname does not CNAME to this zone.'] })]);
    await refreshDomains(db(), CF, await readDomains(db()), daily.impl, new Date('2026-12-12T10:01:00Z'));
    expect(daily.calls).toHaveLength(1);
    expect(rows()[0]).toMatchObject({ status: 'pending', problem: 'custom hostname does not CNAME to this zone.' });
    // Its first verification date stays.
    expect(rows()[0].verified_at).toBe('2026-12-11T10:01:00.000Z');
  });

  it('in use from the first time the site is live after it verified (the owner’s decision 2)', async () => {
    await addDomain(db(), CF, KEY, 'www.example.com', cloudflare([ok(hostname())]).impl);
    await markInUse(db(), KEY, 'live');
    expect(rows()[0].in_use_at).toBeNull();
    await checkDomain(db(), CF, KEY, cloudflare([ok(hostname({ active: true }))]).impl);
    await markInUse(db(), KEY, 'trial');
    expect(rows()[0].in_use_at).toBeNull();
    await markInUse(db(), KEY, 'live', new Date('2026-12-12T00:00:00Z'));
    await markInUse(db(), KEY, 'live', new Date('2026-12-13T00:00:00Z'));
    expect(rows()[0].in_use_at).toBe('2026-12-12T00:00:00.000Z');
  });

  it('the token never reaches the logs', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    await addDomain(db(), CF, KEY, 'www.example.com', cloudflare([{ status: 403, body: { success: false, errors: [{ code: 10000, message: `bad token ${TOKEN}` }] } }]).impl);
    expect(logged).toHaveBeenCalled();
    expect(JSON.stringify(logged.mock.calls)).not.toContain(TOKEN);
  });
});

describe('the board route', () => {
  const post = (form: Record<string, string>, headers: Record<string, string> = { origin: BOARD }) =>
    route.POST(new Request(`${BOARD}/api/publish/owner/domain`, { method: 'POST', headers, body: new URLSearchParams(form) }));
  const where = (res: Response) => res.headers.get('location') ?? '';
  beforeEach(() => {
    setSiteKey('showcase');
    process.env.CF_ZONE_ID = ZONE;
    process.env.CF_CUSTOM_HOSTNAMES_TOKEN = TOKEN;
  });

  it('blocks external domain, search, mail and billing actions on a scoped board, even for a listed site', async () => {
    vi.stubEnv('PUBLISH_LOGIN_SITES', JSON.stringify({ [KEY]: 'https://staging.example' }));
    const network = vi.fn(async () => Response.json({ success: true, result: {} }));
    vi.stubGlobal('fetch', network);
    sqlite.prepare("INSERT INTO site_domains (site, hostname, cf_id) VALUES (?, 'shop.example', 'test-id')").run(KEY);
    const search = await import('@/app/api/publish/owner/search/route');
    const mail = await import('@/app/api/publish/owner/mail/route');
    const billing = await import('@/app/api/publish/owner/billing/route');
    const trial = await import('@/app/api/publish/owner/trial/route');
    const request = (endpoint: string, action: string) => new Request(`${BOARD}/api/publish/owner/${endpoint}`, {
      method: 'POST', headers: { origin: BOARD }, body: new URLSearchParams({ site: KEY, action }),
    });
    expect(where(await post({ site: KEY, action: 'remove' }))).toContain('error=domain_scoped');
    expect(where(await search.POST(request('search', 'start')))).toContain('error=search_scoped');
    expect(where(await mail.POST(request('mail', 'check')))).toContain('error=mail_scoped');
    expect(where(await billing.POST(request('billing', 'setup_invoice')))).toContain('error=billing_scoped');
    expect(where(await trial.POST(request('trial', 'takedown')))).toContain('error=trial_scoped');
    expect(network).not.toHaveBeenCalled();
    expect(rows()[0].cf_id).toBe('test-id');
  });

  it('the owner adds a domain and lands on that site’s card', async () => {
    vi.stubGlobal('fetch', cloudflare([ok(hostname())]).impl);
    const res = await post({ site: KEY, action: 'add', hostname: 'www.example.com' });
    expect(res.status).toBe(303);
    expect(where(res)).toBe(`${BOARD}/admin?saved=${KEY}&site=${KEY}&did=domain_add#site-${KEY}`);
    expect(rows()).toHaveLength(1);
  });

  it('nobody else: signed out, another origin, or not publiSH', async () => {
    const cf = cloudflare([ok(hostname())]);
    vi.stubGlobal('fetch', cf.impl);
    who.owner = false;
    expect(where(await post({ site: KEY, action: 'add', hostname: 'www.example.com' }))).toBe(`${BOARD}/admin?error=signed_out`);
    who.owner = true;
    expect((await post({ site: KEY, action: 'add', hostname: 'www.example.com' }, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await post({ site: KEY, action: 'add', hostname: 'www.example.com' }, {})).status).toBe(403);
    setSiteKey('4u3d');
    expect((await post({ site: KEY, action: 'add', hostname: 'www.example.com' })).status).toBe(404);
    expect(cf.calls).toHaveLength(0);
    expect(rows()).toHaveLength(0);
  });

  it('only a site on the board whose stage is the board’s, and a known button', async () => {
    const cf = cloudflare([]);
    vi.stubGlobal('fetch', cf.impl);
    expect(where(await post({ site: 'no-such-site', action: 'add', hostname: 'www.example.com' }))).toBe(`${BOARD}/admin?error=domain_failed`);
    // 4U3D: a built-in site whose stage is its own, not the board's.
    expect(where(await post({ site: '4u3d', action: 'add', hostname: 'www.example.com' }))).toBe(`${BOARD}/admin?error=domain_failed`);
    expect(where(await post({ site: KEY, action: 'delete-everything' }))).toBe(`${BOARD}/admin?error=domain_failed`);
    expect(cf.calls).toHaveLength(0);
  });

  it('says it isn’t set up without the token, on that card', async () => {
    delete process.env.CF_CUSTOM_HOSTNAMES_TOKEN;
    expect(where(await post({ site: KEY, action: 'add', hostname: 'www.example.com' }))).toBe(`${BOARD}/admin?error=domain_off&site=${KEY}&did=domain_add#site-${KEY}`);
  });

  it('a refused domain comes back as its reason, on that card', async () => {
    vi.stubGlobal('fetch', cloudflare([]).impl);
    expect(where(await post({ site: KEY, action: 'add', hostname: 'www.lefthanddev.com' }))).toBe(`${BOARD}/admin?error=domain_own&site=${KEY}&did=domain_add#site-${KEY}`);
  });

  it('a check on a live site that just verified makes the domain its address', async () => {
    vi.stubGlobal('fetch', cloudflare([ok(hostname()), ok(hostname({ active: true }))]).impl);
    await post({ site: KEY, action: 'add', hostname: 'www.example.com' });
    sqlite.prepare("UPDATE hosted_sites SET status = 'customer' WHERE site_key = ?").run(KEY);
    await post({ site: KEY, action: 'check' });
    expect(rows()[0].in_use_at).not.toBeNull();
  });

  it('the showcase gate lets the owner’s POST through to the route (which checks the owner)', () => {
    expect(showcaseGate(new Request(`${BOARD}/api/publish/owner/domain`, { method: 'POST' }))).toBeNull();
    expect(showcaseGate(new Request(`${BOARD}/api/publish/owner/domain`))).not.toBeNull();
  });
});

describe('publiSH’s daily cron', () => {
  it('asks Cloudflare again about a verified domain not checked for a day', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    sqlite.prepare("INSERT INTO site_domains (site, hostname, cf_id, status, verified_at, checked_at) VALUES (?, 'www.example.com', 'cf-1', 'verified', ?, ?)").run(KEY, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
    const cf = cloudflare([ok(hostname({ active: true }))]);
    vi.stubGlobal('fetch', cf.impl);
    const { default: worker } = await import('../custom-worker.js');
    const waits: Promise<unknown>[] = [];
    await worker.scheduled({}, { SITE: 'showcase', DB: db(), CF_ZONE_ID: ZONE, CF_CUSTOM_HOSTNAMES_TOKEN: TOKEN }, { waitUntil: (p: Promise<unknown>) => void waits.push(p) });
    await Promise.allSettled(waits);
    expect(cf.calls.filter((c) => c.url === `${API}/cf-1`)).toHaveLength(1);
    expect(rows()[0].checked_at).not.toBe('2026-01-01T00:00:00Z');
  });
});
