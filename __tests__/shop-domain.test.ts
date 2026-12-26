import { readFileSync, readdirSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import { siteHandoffSecret } from '@/lib/handoff-secret';
import { CLOUDFLARE_GONE } from '@/lib/custom-domains';
import { signDomainRequest, SHOP_DOMAIN_PATH } from '@/lib/shop-domain-auth';
import { answerDomainProbe } from '@/lib/shop-domain-probe';
import { shopDomainAddress } from '@/lib/shop-domain-dns';
import { CALLBACK_URL, CLOUDFLARE_DOMAIN_LAUNCH, cloudflareCallbackCookie } from '@/lib/shop-domain-cloudflare-oauth';
import { identifyDnsProvider } from '@/lib/shop-domain-providers';
import { runShopDomainChecks } from '@/lib/shop-domain-setup';
import * as searchConsole from '@/lib/search-console';
import * as publishOwner from '@/lib/publish-owner';
import type { DomainReply } from '@/lib/shop-domain-types';
import type { SiteDomainInfo } from '@/lib/site-domain';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (original) => ({ ...await original<typeof import('@/lib/db')>(), getD1: () => d1(sqlite) }));
const { TEST_SITES } = await import('./helpers/test-sites');
const { SITES } = await import('@/lib/sites');
const { setSiteKey } = await import('@/lib/site');
const { routeHost } = await import('@/lib/site-domain');
const trial = await import('@/app/api/publish/trial-status/route');
const central = await import('@/app/api/publish/shop-domain/route');
const cloudflareCallback = await import('@/app/api/publish/shop-domain/cloudflare/callback/route');
const cloudflareLaunch = await import('@/app/api/publish/shop-domain/cloudflare/start/route');
const connectReturn = await import('@/app/api/publish/domain-connect/return/[ticket]/route');
const routing = await import('@/app/api/publish/domain-site/route');
const { showcaseGate } = await import('@/lib/showcase');
const { buildCsp } = await import('@/lib/security-headers');

const HOST = 'www.example.com';
const APEX = 'example.com';
const HOME = 'current.example';
const FIRST = 'domain-shop-a';
const SECOND = 'domain-shop-b';
const MASTER = 'domain-tests-use-a-synthetic-master-value';
const SAAS = 'a'.repeat(32);
const DNS_ZONE = 'b'.repeat(32);
const BROWSER = 'c'.repeat(64);
const SHOP_ORIGIN = `https://${FIRST}-staging.your-account.workers.dev`;
type CfRecord = { name: string; type: string; content: string; proxied?: boolean; comment?: string; meta?: object };

function fixture() {
  const state = {
    proof: '', lostReply: false, existing: false, expired: false, active: true,
    probe: 'unreachable' as 'unreachable' | 'direct' | 'wrong-shop',
    requests: [] as string[], probeRequests: 0, dnsRequests: 0,
    nameserver: 'ns42.domaincontrol.com.', oldAlias: 'website.example.net.', delegated: false, delegatedAlias: false,
    oauth: [] as string[], customerDns: [] as CfRecord[], writes: [] as CfRecord[], verifier: '', loseWrite: false,
    validation: false, grantedScopes: 'zone.read dns.write',
    nsLookupFails: false, publicAddress: '', delegationQueries: [] as string[], notYetPublic: false,
    host: HOST, publicMx: '', publicAliases: [] as string[], publicHops: {} as Record<string, string>, moved: false as boolean | 'deleted', patchFails: 0,
  };
  const cf = (result: unknown) => Response.json({ success: true, result });
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = new URL(input);
    if (url.hostname === 'dash.cloudflare.com') {
      expect(init?.redirect).toBe('manual');
      expect(init?.method).toBe('POST');
      const form = new URLSearchParams(String(init?.body));
      expect(form.get('client_id')).toBe('test-client');
      expect(form.get('client_secret')).toBe('test-secret');
      state.oauth.push(url.pathname);
      if (url.pathname === '/oauth2/token') {
        expect(form.get('redirect_uri')).toBe(CALLBACK_URL);
        expect(form.get('grant_type')).toBe('authorization_code');
        expect(form.get('code')).toBe('one-use-code');
        state.verifier = form.get('code_verifier') ?? '';
        return Response.json({ access_token: 'oauth-test', token_type: 'Bearer', scope: state.grantedScopes, expires_in: 60 });
      }
      expect(url.pathname).toBe('/oauth2/revoke');
      expect(form.get('token')).toBe('oauth-test');
      expect(form.get('token_type_hint')).toBe('access_token');
      return new Response(null, { status: 200 });
    }
    if (url.hostname === 'cloudflare-dns.com') {
      state.dnsRequests++;
      const name = url.searchParams.get('name');
      const type = url.searchParams.get('type');
      if (type === 'NS' && name === state.host && state.nsLookupFails) return Response.json({ Status: 2 });
      const answers = type === 'TXT' && state.proof && !state.notYetPublic && name === `_publish.${state.host}` ? [{ type: 16, data: JSON.stringify(state.proof) }]
        : type === 'NS' && name === 'example.com' ? [{ type: 2, data: state.nameserver }]
        : type === 'NS' && state.delegated && name === 'shop.example.com' ? [{ type: 2, data: 'alice.ns.cloudflare.com.' }]
        : type === 'CNAME' && name === state.host && state.host !== APEX && state.oldAlias ? [{ type: 5, data: state.oldAlias }]
        : type === 'A' && name === state.host && state.publicAddress ? [{ type: 1, data: state.publicAddress }]
        : type === 'MX' && name === state.host && state.publicMx ? [{ type: 15, data: `10 ${state.publicMx}.` }]
        : type === 'CNAME' && state.publicAliases.includes(name!) ? [{ type: 5, data: `${state.host}.` }]
        : type === 'CNAME' && state.publicHops[name!] ? [{ type: 5, data: `${state.publicHops[name!]}.` }] : [];
      const Authority = type === 'NS' && name === state.host && state.oldAlias === 'sites.lefthanddev.com.'
        ? [{ name: 'lefthanddev.com.', type: 6, data: '' }]
        : type === 'NS' && name === 'www.shop.example.com' && state.delegated
          ? [{ name: state.delegatedAlias ? 'lefthanddev.com.' : 'shop.example.com.', type: 6, data: '' }] : [];
      return Response.json({ Status: 0, Authority, Answer: answers.map((answer) => ({ name: `${name}.`, ...answer })) });
    }
    if (url.hostname === state.host) {
      state.probeRequests++;
      expect(init?.redirect).toBe('manual');
      if (state.probe === 'unreachable') return new Response(null, { status: 302, headers: { location: `https://${HOME}/` } });
      expect(await lookup(state.host)).toEqual({ site: FIRST });
      const info = await trialInfo();
      const binding = state.probe === 'wrong-shop' ? SECOND : FIRST;
      return answerDomainProbe(new Request(url), { domain: info.domain ?? null, waiting: info.waiting ?? null, serving: info.serving },
        await siteHandoffSecret(MASTER, binding));
    }
    if (url.hostname !== 'api.cloudflare.com') throw new Error('Unexpected network request');
    const method = init?.method ?? 'GET';
    if (new Headers(init?.headers).get('authorization') === 'Bearer oauth-test') {
      expect(init?.redirect).toBe('manual');
      if (url.pathname.endsWith('/zones')) {
        expect(url.searchParams.get('name')).toBe('example.com');
        return cf([{ id: DNS_ZONE, name: 'example.com', status: 'active', type: 'full' }]);
      }
      expect(url.pathname).toBe(`/client/v4/zones/${DNS_ZONE}/dns_records`);
      if (method === 'GET') {
        const shadow = url.searchParams.get('shadowing_name');
        if (shadow) {
          state.delegationQueries.push(shadow);
          return cf(state.customerDns.filter((r) => r.type === 'NS' && (r.name === shadow || shadow.endsWith(`.${r.name}`))));
        }
        const type = url.searchParams.get('type');
        if (type) return cf(state.customerDns.filter((r) => r.type === type));
        if (url.searchParams.get('name.startswith') === '*.') return cf(state.customerDns.filter((r) => r.name.startsWith('*.')));
        return cf(state.customerDns.filter((r) => r.name === url.searchParams.get('name.exact')));
      }
      expect(method).toBe('POST');
      const record = JSON.parse(String(init?.body)) as CfRecord;
      state.writes.push(record);
      state.customerDns.push(record);
      if (record.name === `_publish.${state.host}`) state.proof = JSON.parse(record.content);
      if (record.type === 'CNAME') state.oldAlias = record.content;
      if (state.loseWrite) throw new Error('DNS create reply lost');
      return cf(record);
    }
    state.requests.push(`${method} ${url.pathname}`);
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer saas-test');
    if (url.pathname.endsWith('/custom_hostnames') && method === 'POST') {
      state.existing = true;
      if (state.lostReply) throw new Error('response lost');
      return cf({ id: 'cf-domain', hostname: state.host, status: 'pending', ssl: { status: 'pending_validation' },
        ...(state.validation && { ownership_verification: { type: 'txt', name: `_cf-custom-hostname.${state.host}`, value: 'saas-proof' },
          // An unrelated name in a provider reply is never written by this flow.
          ssl: { status: 'pending_validation', validation_records: [{ txt_name: '_dmarc.example.com', txt_value: 'unsafe-test' }] },
        }),
      });
    }
    if (url.pathname.endsWith('/custom_hostnames') && method === 'GET') {
      return cf(state.existing ? [{ hostname: state.host, id: 'cf-domain' }] : []);
    }
    if (state.expired) return Response.json({ success: false, errors: [{ code: 1436 }] }, { status: 404 });
    if (method === 'PATCH') {
      if (state.patchFails) return Response.json({ success: false, errors: [] }, { status: state.patchFails });
      expect(JSON.parse(String(init?.body))).toEqual({ ssl: { method: 'http', type: 'dv' } });
      state.moved = false;
    }
    const status = state.moved ? (state.moved === true ? 'moved' : state.moved) : state.active ? 'active' : 'pending';
    return cf({ hostname: state.host, status, ssl: { status },
      ...(state.validation && !state.active && { ownership_verification: { type: 'txt', name: `_cf-custom-hostname.${state.host}`, value: 'saas-proof' } }),
    });
  }));
  return state;
}

async function signed(input: object, key = FIRST, secret?: string) {
  const body = JSON.stringify(input);
  const headers = await signDomainRequest(secret ?? await siteHandoffSecret(MASTER, key), key, body);
  return new Request(`https://publishing.example${SHOP_DOMAIN_PATH}`, { method: 'POST', body, headers });
}
const run = async (input: object, key = FIRST): Promise<DomainReply> => {
  const res = await central.POST(await signed(input, key));
  expect(res.status).toBe(200);
  return res.json();
};
const start = (key = FIRST) => run({ action: 'start', hostname: HOST }, key);
const check = () => run({ action: 'check' });
const remove = () => run({ action: 'remove', confirmed: true });
const backdateChecks = () => sqlite.exec("UPDATE site_domains SET checked_at = '2026-01-01'");
const settleRouting = () => sqlite.exec("UPDATE site_domains SET verified_at = '2026-01-01'");
const lookup = async (host: string) =>
  await (await routing.GET(new Request(`https://publishing.example/api/publish/domain-site?host=${host}`))).json();
const trialInfo = async () =>
  await (await trial.GET(new Request(`https://publishing.example/api/publish/trial-status?site=${FIRST}`))).json() as Partial<SiteDomainInfo>;

beforeEach(() => {
  sqlite = openMemoryDb();
  for (const name of readdirSync('migrations').filter((f) => f.endsWith('.sql')).sort()) sqlite.exec(readFileSync(`migrations/${name}`, 'utf8'));
  for (const key of [FIRST, SECOND]) sqlite.prepare("INSERT INTO hosted_sites (site_key, client, status) VALUES (?, ?, 'customer')").run(key, key);
  setSiteKey('showcase');
  vi.stubEnv('PUBLISH_HANDOFF_SECRET', MASTER);
  vi.stubEnv('CF_ZONE_ID', SAAS);
  vi.stubEnv('CF_CUSTOM_HOSTNAMES_TOKEN', 'saas-test');
});
afterEach(() => {
  sqlite.close();
  setSiteKey(undefined);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('rejects tampering, stale/reused requests and another shop’s credential', async () => {
  const f = fixture();
  expect((await central.POST(await signed({ action: 'status' }, SECOND, await siteHandoffSecret(MASTER, FIRST)))).status).toBe(401);
  const req = await signed({ action: 'start', hostname: HOST });
  expect((await central.POST(new Request(req.url, { method: 'POST', headers: req.headers, body: '{"action":"status"}' }))).status).toBe(401);
  const stale = new Headers(req.headers);
  stale.set('x-publish-ts', '1234567890');
  expect((await central.POST(new Request(req.url, { method: 'POST', headers: stale, body: '{}' }))).status).toBe(401);
  const retry = new Request(req.url, { method: req.method, headers: req.headers, body: await req.clone().text() });
  expect((await central.POST(req)).status).toBe(200);
  expect((await central.POST(retry)).status).toBe(429);
  expect((await run({ action: 'status', site: FIRST }, SECOND)).view?.domain).toBeUndefined();
  await run({ action: 'remove', site: FIRST, confirmed: true }, SECOND);
  expect((await run({ action: 'status' })).view?.domain?.phase).toBe('proof');
  expect(f.requests).toEqual([]);
});

it('proves ownership before reserving a hostname and checks both HTTPS and the intended shop before redirecting', async () => {
  const f = fixture();
  const draft = await start();
  expect(draft.view?.domain).toMatchObject({ hostname: HOST, bare: 'example.com', dns: { provider: 'godaddy' } });
  expect(await showcaseGate(await signed({ action: 'status' }))).toBeNull();
  expect((await check()).view?.domain?.phase).toBe('proof');
  expect(f.requests).toEqual([]);
  f.proof = draft.view!.domain!.proof!;
  expect((await check()).view?.domain).toMatchObject({ phase: 'securing', dns: {
    records: expect.arrayContaining([{ name: HOST, type: 'CNAME', value: 'sites.lefthanddev.com', state: 'missing' }]),
    conflicts: [{ name: HOST, type: 'CNAME', value: 'website.example.net' }],
  } });
  f.oldAlias = 'sites.lefthanddev.com.';
  expect(await lookup(HOST)).toEqual({ site: null });
  backdateChecks();
  expect((await check()).view?.domain).toMatchObject({ phase: 'securing', dns: { provider: 'godaddy' } });
  expect(f.probeRequests).toBe(0);
  expect(await lookup(HOST)).toEqual({ site: FIRST });

  const waiting = { domain: null, waiting: null, serving: HOST };
  expect(await trialInfo()).toMatchObject({ serving: HOST });
  expect((await trialInfo()).waiting).toBeUndefined();
  expect(routeHost(new Request(`https://${HOME}/products`), HOME, waiting)).toBeNull();
  expect(routeHost(new Request(`https://${HOST}/products`), HOME, waiting)).toBeNull();
  expect(routeHost(new Request(`https://${HOST}/admin`), HOME, waiting)?.headers.get('location')).toBe(`https://${HOME}/admin`);
  settleRouting();
  expect((await check()).view?.domain?.phase).toBe('securing');
  f.probe = 'wrong-shop';
  expect((await check()).view?.domain?.phase).toBe('securing');
  expect((await trialInfo()).domain).toBeUndefined();
  f.probe = 'direct';
  expect((await check()).view?.domain?.phase).toBe('connected');
  expect(await trialInfo()).toMatchObject({ domain: HOST });
  const current = { domain: HOST, waiting: null };
  expect(routeHost(new Request(`https://${HOME}/products`), HOME, current)?.headers.get('location')).toBe(`https://${HOST}/products`);
  // Even a worker holding the earlier status serves the page rather than redirecting home.
  expect(routeHost(new Request(`https://${HOST}/products`), HOME, waiting)).toBeNull();

  f.active = false;
  backdateChecks();
  await check();
  expect(await lookup(HOST)).toEqual({ site: null });
  expect((await trialInfo()).domain).toBeUndefined();
  f.active = true;
  backdateChecks();
  f.probe = 'unreachable';
  await check();
  expect(await trialInfo()).toMatchObject({ serving: HOST });
  expect((await trialInfo()).domain).toBeUndefined();
});

it('rejects a connection request from a site with a fixed platform domain', async () => {
  fixture();
  // A made-up site that may otherwise connect a domain (its stage is chosen on the board), with a fixed address on
  // publiSH's own zone. Only that address can be what refuses it.
  const sites = SITES as Record<string, (typeof TEST_SITES)['testclub']>;
  sites.testfixed = { ...TEST_SITES.testclub, key: 'testfixed', publicDomain: 'lefthanddev.com' };
  try {
    expect((await central.POST(await signed({ action: 'start', hostname: HOST }, 'testfixed'))).status).toBe(403);
    expect(sqlite.prepare('SELECT * FROM shop_domain_setup').all()).toEqual([]);
    delete sites.testfixed.publicDomain;
    expect((await central.POST(await signed({ action: 'status' }, 'testfixed'))).status).toBe(200);
  } finally {
    delete sites.testfixed;
  }
});

it('keeps an audit trail and permits local removal after a create reply is lost', async () => {
  const f = fixture();
  f.lostReply = true;
  f.proof = (await start()).view!.domain!.proof!;
  expect((await check()).error).toMatch(/interrupted/);
  expect((await check()).error).toMatch(/check the Cloudflare audit log/);
  expect(f.requests.filter((call) => call.startsWith('POST'))).toHaveLength(1);
  const removed = await remove();
  expect(removed.view?.domain).toBeUndefined();
  expect(removed.error).toMatch(/audit log/);
  expect(f.requests.some((call) => call.startsWith('DELETE'))).toBe(false);
  expect(sqlite.prepare('SELECT hostname FROM shop_domain_create_attempts').all()).toEqual([{ hostname: HOST }]);
});

it('removes an expired domain even without a DNS answer and leaves another site’s earlier domain row intact', async () => {
  const f = fixture();
  sqlite.exec("INSERT INTO site_domains (site, hostname, cf_id, status, in_use_at) VALUES ('testdiner', 'diner.example', 'existing', 'verified', '2026-01-01')");
  const legacy = sqlite.prepare("SELECT * FROM site_domains WHERE site = 'testdiner'").all();
  expect((await run({ action: 'status' }, 'testdiner')).view?.domain?.phase).toBe('connected');
  f.proof = (await start()).view!.domain!.proof!;
  await check();
  f.expired = true;
  const dnsRequests = f.dnsRequests;
  expect((await remove()).view?.domain).toBeUndefined();
  expect(f.dnsRequests).toBe(dnsRequests);
  expect(f.requests.some((call) => call.startsWith('DELETE'))).toBe(true);
  expect(sqlite.prepare("SELECT * FROM site_domains WHERE site = 'testdiner'").all()).toEqual(legacy);
});

it('defaults to www at a registrable domain and preserves a named subdomain', () => {
  expect(shopDomainAddress('https://example.co.uk/contact')).toEqual({ hostname: 'www.example.co.uk', bare: 'example.co.uk', typedBare: true });
  expect(shopDomainAddress('www.example.com')).toEqual({ hostname: HOST, bare: 'example.com' });
  expect(shopDomainAddress('store.example.com')).toEqual({ hostname: 'store.example.com', bare: undefined });
  expect(shopDomainAddress('mail.lefthanddev.com')).toBeNull();
});

it('recognizes DNS providers from nameserver suffixes without guessing shared names', () => {
  expect(identifyDnsProvider(['ns18.domaincontrol.com.'])).toBe('godaddy');
  expect(identifyDnsProvider(['alex.ns.cloudflare.com.'])).toBe('cloudflare');
  expect(identifyDnsProvider(['dns1.registrar-servers.com.'])).toBe('namecheap');
  expect(identifyDnsProvider(['ns1.squarespacedns.com.'])).toBe('squarespace');
  expect(identifyDnsProvider(['ns1045.ui-dns.org.', 'ns1020.ui-dns.de.'])).toBe('ionos');
  expect(identifyDnsProvider(['dns1.p01.nsone.net.'])).toBeUndefined();
  expect(identifyDnsProvider(['ns18.domaincontrol.com.', 'ns1.example.com.'])).toBeUndefined();
});

it('steers a delegated apex to www and still finds the delegated zone after cutover', async () => {
  const f = fixture();
  f.delegated = true;
  const refused = await run({ action: 'start', hostname: 'shop.example.com' });
  expect(refused.error).toMatch(/Use www\.shop\.example\.com instead/);
  expect(refused.view?.domain).toBeUndefined();
  const accepted = await run({ action: 'start', hostname: 'www.shop.example.com' });
  expect(accepted.view?.domain).toMatchObject({ dns: { zone: 'shop.example.com', provider: 'cloudflare' } });
  f.delegatedAlias = true;
  expect((await check()).view?.domain).toMatchObject({ dns: { zone: 'shop.example.com', provider: 'cloudflare' } });
  expect(f.requests).toEqual([]);
});

it('withdraws the redirect before deleting a live hostname and survives a failed external cleanup', async () => {
  const f = fixture();
  f.proof = (await start()).view!.domain!.proof!;
  await check();
  backdateChecks();
  await check();
  settleRouting();
  f.probe = 'direct';
  await check();
  expect((await trialInfo()).domain).toBe(HOST);

  const cleanup = vi.spyOn(searchConsole, 'releaseSearch').mockRejectedValueOnce(new Error('cleanup failed'));
  expect((await remove()).view?.domain?.phase).toBe('removing');
  expect((await trialInfo()).domain).toBeUndefined();
  expect((await trialInfo()).serving).toBe(HOST);
  expect(await lookup(HOST)).toEqual({ site: FIRST });
  expect(f.requests.some((call) => call.startsWith('DELETE'))).toBe(false);
  expect((await check()).view?.domain?.phase).toBe('removing');
  sqlite.exec("UPDATE site_domains SET withdrawn_at = '2026-01-01'");
  const removed = await check();
  expect(removed.view?.domain).toBeUndefined();
  expect(removed.error).toMatch(/finish releasing Search Console/);
  expect(cleanup).toHaveBeenCalledOnce();
  expect((await check()).view?.domain).toBeUndefined();
  expect(f.requests.filter((call) => call.startsWith('POST'))).toHaveLength(1);
  expect(f.requests.filter((call) => call.startsWith('DELETE'))).toHaveLength(1);
});

it('checks with the browser closed and emails only the ledger contact once across reconnects', async () => {
  const f = fixture();
  const send = vi.fn().mockResolvedValue(undefined);
  const env = { PUBLISH_HANDOFF_SECRET: MASTER, CF_ZONE_ID: SAAS, CF_CUSTOM_HOSTNAMES_TOKEN: 'saas-test', EMAIL: { send } };
  const db = d1(sqlite);
  vi.spyOn(publishOwner, 'ownerEnv').mockReturnValue(env);
  const draft = () => run({ action: 'start', hostname: HOST, notifyEmail: 'injected@example.com' });
  expect((await draft()).view?.domain?.emailOnConnect).toBe(false);
  await remove();
  sqlite.prepare('UPDATE hosted_sites SET editor_email = ? WHERE site_key = ?').run('owner@example.com', FIRST);
  const connect = async (emailOnConnect: boolean) => {
    const started = await draft();
    expect(started.view?.domain?.emailOnConnect).toBe(emailOnConnect);
    f.proof = started.view!.domain!.proof!;
    await runShopDomainChecks(db, env);
    backdateChecks();
    await runShopDomainChecks(db, env);
    settleRouting();
    f.probe = 'direct';
    await runShopDomainChecks(db, env);
    expect((await run({ action: 'status' })).view?.domain?.phase).toBe('connected');
  };
  await connect(true);
  await remove();
  sqlite.exec("UPDATE site_domains SET withdrawn_at = '2026-01-01'");
  await runShopDomainChecks(db, env);
  await connect(false);
  expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ to: 'owner@example.com', text: expect.stringContaining(HOST) }));
});

const ENDED = '/api/publish/shop-domain/cloudflare/callback?ended=1#ended';
type Launch = NonNullable<DomainReply['cloudflareAuthorization']>;
const startCloudflare = async () => (await run({ action: 'cloudflare_start', origin: SHOP_ORIGIN, browserBinding: BROWSER })).cloudflareAuthorization!;
const postLaunch = ({ action, ticket }: Launch, origin: string | null = SHOP_ORIGIN) => cloudflareLaunch.POST(new Request(action, {
  method: 'POST', body: new URLSearchParams({ ticket }).toString(),
  headers: { 'content-type': 'application/x-www-form-urlencoded', ...(origin === null ? {} : { origin }) },
}));
async function beginCloudflare() {
  const launch = await startCloudflare();
  expect(launch.action).toBe(new URL(CLOUDFLARE_DOMAIN_LAUNCH, CALLBACK_URL).href);
  const page = await postLaunch(launch);
  expect(page.status).toBe(200);
  expect(page.headers.get('referrer-policy')).toBe('no-referrer');
  const auth = new URL(/content="0;url=([^"]+)"/.exec(await page.text())![1].replace(/&amp;/g, '&'));
  return { auth, state: auth.searchParams.get('state')!, cookie: page.headers.get('set-cookie')!.split(';')[0], launch };
}
const cloudflareFinish = (state: string, browserBinding = BROWSER, site = FIRST) =>
  run({ action: 'cloudflare_finish', state, browserBinding }, site);
const cloudflareReturn = ({ state, cookie }: { state: string; cookie?: string }, denied = false) => cloudflareCallback.GET(new Request(
  `${CALLBACK_URL}?${new URLSearchParams({ state, ...(denied ? { error: 'access_denied' } : { code: 'one-use-code' }),
    return_to: 'https://untrusted.example' })}`, { headers: cookie ? { cookie } : {} }));

function configureCloudflare() {
  vi.stubEnv('CF_DOMAIN_OAUTH_CLIENT_ID', 'test-client');
  vi.stubEnv('CF_DOMAIN_OAUTH_CLIENT_SECRET', 'test-secret');
  const f = fixture();
  f.nameserver = 'alice.ns.cloudflare.com.';
  f.oldAlias = '';
  return f;
}

it('adds only the connection records from an authenticated return, then leaves activation to the regular checks', async () => {
  const f = configureCloudflare();
  f.validation = true;
  expect((await start()).view?.domain?.cloudflare).toBe(true);
  await start(SECOND);
  const approval = await beginCloudflare();
  const { auth, state } = approval;
  expect((await postLaunch(approval.launch)).status).toBe(400);
  expect(auth.origin + auth.pathname).toBe('https://dash.cloudflare.com/oauth2/auth');
  expect(auth.searchParams.get('scope')).toBe('zone.read dns.write');
  expect(auth.searchParams.get('code_challenge_method')).toBe('S256');
  expect(auth.searchParams.get('client_secret')).toBeNull();

  expect((await cloudflareFinish(state)).error).toMatch(/expired/);
  const callback = await cloudflareReturn(approval);
  expect(callback.status).toBe(303);
  expect(callback.headers.get('location')).toBe(`${SHOP_ORIGIN}/admin/domain#cloudflare=${state}`);
  expect(callback.headers.get('referrer-policy')).toBe('no-referrer');
  // Reloading the return page is refused without undoing the approval that is already staged.
  expect((await cloudflareReturn(approval)).headers.get('location')).toBe(ENDED);
  expect((await cloudflareReturn({ state })).headers.get('location')).toBe(ENDED);
  expect((await cloudflareFinish(state, 'd'.repeat(64))).error).toMatch(/expired/);
  expect((await cloudflareFinish(state, BROWSER, SECOND)).error).toMatch(/expired/);
  expect(f.oauth).toEqual([]);
  expect(f.writes).toEqual([]);

  const finished = await cloudflareFinish(state);
  expect(finished.error).toBeUndefined();
  expect(finished.view?.domain?.phase).toBe('securing');
  expect(f.oauth).toEqual(['/oauth2/token', '/oauth2/revoke']);
  const challenge = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(f.verifier))).toString('base64url');
  expect(auth.searchParams.get('code_challenge')).toBe(challenge);
  expect(f.writes.map(({ name, type }) => [name, type])).toEqual([
    [`_publish.${HOST}`, 'TXT'], [HOST, 'CNAME'], [`_cf-custom-hostname.${HOST}`, 'TXT'],
  ]);
  expect(f.writes[1]).toMatchObject({ content: 'sites.lefthanddev.com', proxied: false });
  expect((await trialInfo()).domain).toBeUndefined();
  expect((await cloudflareFinish(state)).error).toMatch(/expired/);
  expect(sqlite.prepare('SELECT * FROM shop_domain_cloudflare_oauth').all()).toHaveLength(0);
  const removed = await remove();
  expect(removed.view?.cloudflareCleanup?.records).toHaveLength(3);
  expect(f.writes.every(({ comment }) => comment === removed.view?.cloudflareCleanup?.comment)).toBe(true);
});

it('shows exact existing addresses and revokes the token before falling back to the manual flow', async () => {
  const f = configureCloudflare();
  const existing = [
    { name: HOST, type: 'A', content: '192.0.2.2', proxied: true },
    { name: HOST, type: 'AAAA', content: '2001:db8::1' },
    { name: HOST, type: 'CNAME', content: 'sites.lefthanddev.com', proxied: true },
  ];
  f.customerDns.push(...existing);
  await start();
  const approval = await beginCloudflare();
  await cloudflareReturn(approval);
  const result = await cloudflareFinish(approval.state);
  expect(result.cloudflareConflicts).toEqual(existing.map(({ name, type, content }) => ({ name, type, value: content })));
  expect(result.view?.domain?.phase).toBe('proof');
  expect(result.error).toMatch(/steps below/);
  expect(f.writes).toEqual([]);
  expect(f.oauth).toEqual(['/oauth2/token', '/oauth2/revoke']);
});

it('does not attribute existing DNS records to publiSH and recovers after an interrupted create', async () => {
  const f = configureCloudflare();
  f.customerDns.push({ name: HOST, type: 'CNAME', content: 'sites.lefthanddev.com', proxied: false },
    { name: 'example.com', type: 'MX', content: 'mail.example.com' });
  await start();
  f.loseWrite = true;
  const approval = await beginCloudflare();
  await cloudflareReturn(approval);
  const partial = await cloudflareFinish(approval.state);
  expect(partial.error).toMatch(/couldn’t finish/);
  expect(partial.view?.domain?.cloudflareAdded).toBeUndefined();
  f.loseWrite = false;
  const retry = await beginCloudflare();
  await cloudflareReturn(retry);
  expect((await cloudflareFinish(retry.state)).error).toBeUndefined();
  expect(f.writes.map((r) => r.name)).toEqual([`_publish.${HOST}`]);
  expect((await remove()).view?.cloudflareCleanup?.records.map((r) => r.name)).toEqual([`_publish.${HOST}`]);
});

it('keeps manual setup available when unconfigured, expired, canceled, or granted incomplete permissions', async () => {
  const f = configureCloudflare();
  vi.stubEnv('CF_DOMAIN_OAUTH_CLIENT_SECRET', '');
  expect((await start()).view?.domain?.cloudflare).toBe(false);
  vi.stubEnv('CF_DOMAIN_OAUTH_CLIENT_SECRET', 'test-secret');
  const old = await beginCloudflare();
  sqlite.exec('UPDATE shop_domain_cloudflare_oauth SET expires_at = 0');
  expect((await cloudflareReturn(old)).headers.get('location')).toBe(ENDED);
  const canceled = await beginCloudflare();
  expect((await cloudflareReturn(canceled, true)).status).toBe(303);
  expect((await cloudflareFinish(canceled.state)).error).toMatch(/canceled/);
  expect(f.oauth).toEqual([]);

  f.grantedScopes = 'zone.read';
  const missing = await beginCloudflare();
  await cloudflareReturn(missing);
  expect((await cloudflareFinish(missing.state)).error).toMatch(/steps below/);
  expect(f.oauth).toEqual(['/oauth2/token', '/oauth2/revoke']);
  expect(f.writes).toEqual([]);
});

it('starts only from a form on that shop’s own page, with no link anyone could pass on', async () => {
  configureCloudflare();
  await start();
  const launch = await startCloudflare();
  expect(new URL(launch.action).search).toBe('');
  expect('GET' in cloudflareLaunch).toBe(false);
  expect(showcaseGate(new Request(`${launch.action}?ticket=${launch.ticket}`))).not.toBeNull();
  expect(showcaseGate(new Request(launch.action, { method: 'POST' }))).toBeNull();
  for (const origin of [null, 'null', `https://${SECOND}-staging.your-account.workers.dev`, 'https://publish.lefthanddev.com']) {
    const refused = await postLaunch(launch, origin);
    expect(refused.status, String(origin)).toBe(400);
    expect(refused.headers.get('set-cookie')).toBeNull();
    expect(await refused.text()).toContain(`<a href="${SHOP_ORIGIN}/admin/domain">Back to your Domain page</a>`);
  }
  // None of those used the ticket up. The shop's own page still can, once, and its policy lets the form leave.
  expect((await postLaunch(launch)).status).toBe(200);
  const used = await postLaunch(launch);
  expect(used.status).toBe(400);
  expect(await used.text()).not.toContain('<a ');
  expect(buildCsp(false)).toMatch(/form-action [^;]*https:\/\/publish\.lefthanddev\.com/);
});

it.each(['no cookie', 'another browser’s cookie'])('ends the attempt when the approval comes back with %s', async (kind) => {
  const f = configureCloudflare();
  await start();
  const approval = await beginCloudflare();
  const { state } = approval;
  const elsewhere = await cloudflareReturn({ state,
    ...(kind === 'no cookie' ? {} : { cookie: `${cloudflareCallbackCookie(state)}=${'d'.repeat(64)}` }) });
  expect(elsewhere.status).toBe(303);
  expect(elsewhere.headers.get('location')).toBe(ENDED);
  // Sending that return address back to the browser that started the sign-in gets nothing.
  expect((await cloudflareReturn(approval)).headers.get('location')).toBe(ENDED);
  expect((await cloudflareFinish(state)).error).toMatch(/expired/);
  expect(f.oauth).toEqual([]);
  expect(f.writes).toEqual([]);
});

it('leaves no code in the address bar of a return it cannot match', async () => {
  configureCloudflare();
  await start();
  await beginCloudflare();
  // A sign-in link with its state changed, or one asking for the answer in the fragment (which never reaches a server).
  for (const address of [`${CALLBACK_URL}?${new URLSearchParams({ state: 'e'.repeat(64), code: 'one-use-code' })}`,
    `${CALLBACK_URL}?state=nonsense&code=one-use-code`, CALLBACK_URL]) {
    const res = await cloudflareCallback.GET(new Request(address));
    expect(res.status, address).toBe(303);
    expect(res.headers.get('location'), address).toBe(ENDED);
  }
  expect((await cloudflareCallback.GET(new Request(new URL(ENDED, CALLBACK_URL)))).status).toBe(400);
});

it.each([
  ['wildcard CNAME', { name: '*.example.com', type: 'CNAME', content: 'website.example.net' }, /catch-all/],
  ['wildcard MX', { name: '*.example.com', type: 'MX', content: 'mail.example.net' }, /catch-all/],
  ['mail record at the address', { name: HOST, type: 'MX', content: 'mail.example.net' }, /already has records.*email/],
  ['text record at the address', { name: HOST, type: 'TXT', content: '"v=spf1 -all"' }, /already has records/],
])('writes nothing when there is a %s', async (_kind, record, message) => {
  const f = configureCloudflare();
  f.customerDns.push(record);
  await start();
  const approval = await beginCloudflare();
  await cloudflareReturn(approval);
  const result = await cloudflareFinish(approval.state);
  expect(result.cloudflareConflicts).toEqual([{ name: record.name, type: record.type, value: record.content }]);
  expect(result.error).toMatch(message);
  // Never in the list the guided steps ask the owner to remove.
  expect(result.view?.domain?.dns?.conflicts).toEqual([]);
  expect(f.writes).toEqual([]);
  expect(f.oauth).toEqual(['/oauth2/token', '/oauth2/revoke']);
});

it('says the records are added while public DNS still remembers there were none', async () => {
  const f = configureCloudflare();
  f.notYetPublic = true;
  await start();
  const approval = await beginCloudflare();
  await cloudflareReturn(approval);
  const added = await cloudflareFinish(approval.state);
  expect(added.error).toBeUndefined();
  expect(added.view?.domain).toMatchObject({ phase: 'proof', cloudflareAdded: true, cloudflare: false });
  expect((await check()).view?.domain).toMatchObject({ phase: 'proof', cloudflareAdded: true });
  // Far longer than a resolver holds it: something else is wrong, so the steps and the button come back.
  sqlite.prepare('UPDATE shop_domain_setup SET cloudflare_added_at = ?').run(Date.now() - 46 * 60_000);
  expect((await run({ action: 'status' })).view?.domain).toMatchObject({ phase: 'proof', cloudflare: true });
  expect((await run({ action: 'status' })).view?.domain?.cloudflareAdded).toBeUndefined();
  sqlite.prepare('UPDATE shop_domain_setup SET cloudflare_added_at = ?').run(Date.now());
  f.notYetPublic = false;
  expect((await check()).view?.domain).toMatchObject({ phase: 'securing', cloudflareAdded: true, cloudflare: false });
  backdateChecks();
  await check();
  settleRouting();
  f.probe = 'direct';
  const live = (await check()).view?.domain;
  expect(live?.phase).toBe('connected');
  expect(live?.cloudflareAdded).toBeUndefined();
});

it('trusts an empty zone over a public resolver still holding the old parking address', async () => {
  const f = configureCloudflare();
  f.publicAddress = '192.0.2.3';
  await start();
  const approval = await beginCloudflare();
  await cloudflareReturn(approval);
  const result = await cloudflareFinish(approval.state);
  expect(result.error).toBeUndefined();
  expect(result.cloudflareConflicts).toBeUndefined();
  expect(f.writes.map(({ name, type }) => [name, type])).toEqual([[`_publish.${HOST}`, 'TXT'], [HOST, 'CNAME']]);
});

it.each(['failed NS lookup', 'delegated record'])('falls back before writes when DNS has a %s', async (kind) => {
  const f = configureCloudflare();
  await start();
  const approval = await beginCloudflare();
  await cloudflareReturn(approval);
  if (kind === 'failed NS lookup') f.nsLookupFails = true;
  else f.customerDns.push({ name: `_publish.${HOST}`, type: 'NS', content: 'delegated.example.net' });
  const result = await cloudflareFinish(approval.state);
  expect(result.error).toMatch(/steps below/);
  if (kind === 'failed NS lookup') {
    expect(result.view?.domain?.dns?.zone).toBeUndefined();
    expect(f.delegationQueries).toEqual([]);
  } else {
    expect(f.delegationQueries).toContain(`_publish.${HOST}`);
    expect(result.error).toMatch(/separate DNS/);
  }
  expect(f.writes).toEqual([]);
});

it('leaves the staged Cloudflare approval available if a scheduled check owns the lock', async () => {
  const f = configureCloudflare();
  await start();
  const approval = await beginCloudflare();
  await cloudflareReturn(approval);
  sqlite.prepare('INSERT INTO shop_domain_locks (site, lease, expires_at) VALUES (?, ?, ?)').run(FIRST, 'check-lease', Date.now() + 30_000);
  expect((await cloudflareFinish(approval.state)).retryCloudflare).toBe(true);
  expect(f.oauth).toEqual([]);
  sqlite.exec('DELETE FROM shop_domain_locks');
  // Nor does a failure before the approval is used.
  sqlite.exec('ALTER TABLE shop_domain_cloudflare_oauth RENAME TO oauth_away');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  expect((await cloudflareFinish(approval.state)).retryCloudflare).toBe(true);
  sqlite.exec('ALTER TABLE oauth_away RENAME TO shop_domain_cloudflare_oauth');
  expect((await cloudflareFinish(approval.state)).error).toBeUndefined();
  expect(f.oauth).toEqual(['/oauth2/token', '/oauth2/revoke']);
});

it('keeps DNS cleanup available after the scheduled removal until that shop dismisses it', async () => {
  const f = configureCloudflare();
  await start();
  const approval = await beginCloudflare();
  await cloudflareReturn(approval);
  await cloudflareFinish(approval.state);
  backdateChecks();
  await check();
  settleRouting();
  f.probe = 'direct';
  await check();
  expect((await remove()).view?.domain?.phase).toBe('removing');
  sqlite.exec("UPDATE site_domains SET withdrawn_at = '2026-01-01'");
  await runShopDomainChecks(d1(sqlite), { PUBLISH_HANDOFF_SECRET: MASTER, CF_ZONE_ID: SAAS, CF_CUSTOM_HOSTNAMES_TOKEN: 'saas-test' });
  const removed = (await run({ action: 'status' })).view;
  expect(removed?.domain).toBeUndefined();
  const cleanup = removed?.cloudflareCleanup;
  expect(cleanup?.records.map((r) => r.name)).toEqual([`_publish.${HOST}`, HOST]);
  await run({ action: 'cloudflare_dismiss', cleanupId: cleanup?.id }, SECOND);
  expect((await run({ action: 'status' })).view?.cloudflareCleanup).toEqual(cleanup);
  expect((await start()).view?.cloudflareCleanup).toEqual(cleanup);
  expect((await run({ action: 'cloudflare_dismiss', cleanupId: cleanup?.id })).view?.cloudflareCleanup).toBeUndefined();
});

/** A domain whose DNS is at Cloudflare, typed without www: the fixture then answers for the bare name. */
function configureApex() {
  const f = configureCloudflare();
  f.host = APEX;
  return f;
}
const startApex = () => run({ action: 'start', hostname: APEX });
async function connect() {
  const approval = await beginCloudflare();
  await cloudflareReturn(approval);
  return cloudflareFinish(approval.state);
}
const setups = () => sqlite.prepare('SELECT site, hostname, bare_hostname FROM shop_domain_setup').all();

it('connects a bare domain itself at Cloudflare, beside its mail, text, NS and CAA records', async () => {
  const f = configureApex();
  f.validation = true;
  f.customerDns.push(
    { name: APEX, type: 'MX', content: 'mail.example.net' }, { name: APEX, type: 'TXT', content: '"v=spf1 -all"' },
    { name: APEX, type: 'NS', content: 'ns.example.net' }, { name: APEX, type: 'CAA', content: '0 issue "ca.example"' },
    { name: `www.${APEX}`, type: 'CNAME', content: APEX },
    // A catch-all covers names under the domain, never the domain itself.
    { name: `*.${APEX}`, type: 'A', content: '192.0.2.9' },
  );
  const started = (await startApex()).view!.domain!;
  expect(started).toMatchObject({ hostname: APEX, apex: true, cloudflare: true, phase: 'proof',
    dns: { provider: 'cloudflare', zone: APEX } });
  expect(started.bare).toBeUndefined();
  expect(setups()).toEqual([{ site: FIRST, hostname: APEX, bare_hostname: null }]);
  const finished = await connect();
  expect(finished.error).toBeUndefined();
  expect(finished.view?.domain?.phase).toBe('securing');
  expect(f.writes.map(({ name, type, proxied }) => [name, type, proxied])).toEqual([
    [`_publish.${APEX}`, 'TXT', undefined], [APEX, 'CNAME', false], [`_cf-custom-hostname.${APEX}`, 'TXT', undefined],
  ]);
  backdateChecks();
  // A flattened CNAME can't be seen from outside, so the page doesn't claim it is missing.
  expect((await check()).view?.domain?.dns?.records.find((r) => r.type === 'CNAME')?.state).toBe('unknown');
  settleRouting();
  f.probe = 'direct';
  expect((await check()).view?.domain).toMatchObject({ phase: 'connected', hostname: APEX, apex: true });
  expect(await trialInfo()).toMatchObject({ domain: APEX });
});

it('keeps www for a www address typed out, and for a bare one with its DNS anywhere else', async () => {
  configureCloudflare();
  expect((await start()).view?.domain).toMatchObject({ hostname: HOST, bare: APEX });
  await remove();
  fixture();
  expect((await run({ action: 'start', hostname: APEX })).view?.domain).toMatchObject({ hostname: HOST, bare: APEX });
});

it('saves nothing when it cannot tell who runs a bare domain’s DNS', async () => {
  const f = configureApex();
  f.nsLookupFails = true;
  const reply = await startApex();
  expect(reply.error).toMatch(/couldn’t look up/);
  expect(setups()).toEqual([]);
});

it.each([
  ['A', '192.0.2.2'], ['AAAA', '2001:db8::1'], ['CNAME', 'website.example.net'], ['CNAME', 'sites.lefthanddev.com'],
])('leaves an existing %s record to %s at the bare domain alone', async (type, content) => {
  const f = configureApex();
  f.customerDns.push({ name: APEX, type, content, proxied: true }, { name: APEX, type: 'MX', content: 'mail.example.net' });
  await startApex();
  const reply = await connect();
  expect(reply.cloudflareConflicts).toEqual([{ name: APEX, type, value: content }]);
  expect(reply.error).toMatch(/already points to a website.*enter www\.example\.com instead/);
  expect(f.writes).toEqual([]);
});

it.each([
  ['a Worker’s read-only record', { type: 'AAAA', content: '100::', proxied: true, meta: { read_only: true } }, /Cloudflare Worker.*Settings → Domains & Routes/],
  ['a Worker placeholder address', { type: 'AAAA', content: '100::', proxied: true }, /Cloudflare Worker.*Settings → Domains & Routes/],
  ['a Pages project', { type: 'CNAME', content: 'shop.pages.dev', proxied: true }, /Cloudflare Pages.*Custom domains/],
])('says how to free an address held by %s', async (_kind, record, message) => {
  for (const host of [APEX, HOST]) {
    const f = configureCloudflare();
    f.host = host;
    f.customerDns.push({ name: host, ...record });
    await run({ action: 'start', hostname: host });
    const reply = await connect();
    expect(reply.error).toMatch(message);
    expect(f.writes).toEqual([]);
    await remove();
  }
});

it('stops for a delegation below the bare domain', async () => {
  const f = configureApex();
  f.customerDns.push({ name: `_publish.${APEX}`, type: 'NS', content: 'delegated.example.net' });
  await startApex();
  expect((await connect()).error).toMatch(/separate DNS/);
  expect(f.writes).toEqual([]);
});

/** What publiSH's board leaves behind: the hostname at Cloudflare, waiting for records, and no setup. */
function addFromBoard(status = 'pending', host = APEX) {
  sqlite.prepare(`INSERT INTO site_domains (site, hostname, cf_id, status, records_json) VALUES (?, ?, 'cf-domain', ?, ?)`)
    .run(FIRST, host, status, JSON.stringify([{ type: 'CNAME', name: host, value: 'sites.lefthanddev.com' },
      { type: 'TXT', name: `_cf-custom-hostname.${host}`, value: 'saas-proof' }]));
}
const boardRow = () => sqlite.prepare('SELECT site, hostname, cf_id, shop_route_ready FROM site_domains').all();

it.each(['status', 'check'])('gives the shop the button for a domain added from the board, on %s', async (action) => {
  const f = configureApex();
  f.validation = true;
  f.active = false;
  addFromBoard();
  const before = boardRow();
  expect((await run({ action: 'status' }, SECOND)).view?.domain).toBeUndefined();
  expect((await run({ action: 'check' }, SECOND)).view?.domain).toBeUndefined();
  const otherOrigin = SHOP_ORIGIN.replace(FIRST, SECOND);
  expect((await run({ action: 'cloudflare_start', origin: otherOrigin, browserBinding: BROWSER }, SECOND)).cloudflareAuthorization).toBeUndefined();
  expect(setups()).toEqual([]);

  const view = (await run({ action })).view!.domain!;
  expect(view).toMatchObject({ hostname: APEX, apex: true, cloudflare: true, phase: 'securing', emailOnConnect: false });
  expect(view.proof).toBeUndefined();
  expect(view.records.map((r) => r.name)).toEqual([APEX, `_cf-custom-hostname.${APEX}`]);
  expect((await connect()).error).toBeUndefined();
  expect(f.writes.map(({ name, type }) => [name, type])).toEqual([
    [`_publish.${APEX}`, 'TXT'], [APEX, 'CNAME'], [`_cf-custom-hostname.${APEX}`, 'TXT'],
  ]);
  // The board's hostname is used as it is: never created, replaced or deleted at Cloudflare for SaaS.
  expect(boardRow()).toEqual(before);
  expect(f.requests.filter((call) => !call.startsWith('GET'))).toEqual([`PATCH /client/v4/zones/${SAAS}/custom_hostnames/cf-domain`]);
});

it.each([
  ['its DNS is elsewhere', 'pending', 'ns42.domaincontrol.com.'],
  ['it is already verified', 'verified', 'alice.ns.cloudflare.com.'],
])('leaves a board domain without a setup when %s', async (_why, status, nameserver) => {
  const f = configureApex();
  f.nameserver = nameserver;
  addFromBoard(status);
  const view = (await run({ action: 'status' })).view?.domain;
  expect(view?.cloudflare).toBe(false);
  await check();
  expect(setups()).toEqual([]);
});


it.each([
  ['an MX naming the domain', [{ name: APEX, type: 'MX', content: APEX }], /Email or file transfer/],
  ['an MX naming an alias of the domain', [{ name: APEX, type: 'MX', content: `mx.${APEX}` }, { name: `mx.${APEX}`, type: 'CNAME', content: APEX }], /Email or file transfer/],
  ['a mail name that is an alias of the domain', [{ name: `mail.${APEX}`, type: 'CNAME', content: APEX }], /Other names for this domain/],
  ['an ftp name that is an alias of the domain', [{ name: `ftp.${APEX}`, type: 'CNAME', content: APEX }], /Other names for this domain/],
])('writes nothing over an address that %s depends on, even once the old record is gone', async (_why, mail, message) => {
  const f = configureApex();
  const website = { name: APEX, type: 'A', content: '192.0.2.2' };
  f.customerDns.push(website, ...mail);
  await startApex();
  for (const address of [true, false]) {
    if (!address) f.customerDns.splice(0, 1);
    const reply = await connect();
    expect(reply.error).toMatch(message);
    expect(reply.error).toMatch(/enter www\.example\.com instead/);
    expect(reply.cloudflareConflicts?.map((r) => r.type)).toContain(mail[0].type);
    expect(reply.view?.domain?.cloudflareAdded).toBeUndefined();
    expect(f.writes).toEqual([]);
  }
});

it.each([
  ['the domain', APEX, [], [`MX ${APEX} → ${APEX}`]],
  ['an alias of the domain', `mail.${APEX}`, [`mail.${APEX}`], [`MX ${APEX} → mail.${APEX}`, `CNAME mail.${APEX} → ${APEX}`]],
  ['another server', 'mail.example.net', [], undefined],
])('warns in the guided steps from public DNS when mail goes to %s', async (_why, mx, aliases, expected) => {
  const f = configureApex();
  Object.assign(f, { publicMx: mx, publicAliases: aliases });
  expect((await startApex()).view?.domain?.dns?.mail).toEqual(expected);
});

it('offers no button and writes nothing once Cloudflare has lost a board domain', async () => {
  for (const marked of [true, false]) {
    const f = configureApex();
    f.expired = true;
    addFromBoard();
    if (marked) sqlite.prepare('UPDATE site_domains SET problem = ?').run(CLOUDFLARE_GONE);
    const view = (await run({ action: 'status' })).view!.domain!;
    expect(view.cloudflare).toBe(false);
    expect(setups()).toEqual([]);
    expect(sqlite.prepare('SELECT problem FROM site_domains').all()).toEqual([{ problem: CLOUDFLARE_GONE }]);
    sqlite.exec('DELETE FROM site_domains');
  }
});

it('writes nothing when the hostname goes between the page loading and the approval coming back', async () => {
  const f = configureApex();
  f.active = false;
  addFromBoard();
  expect((await run({ action: 'status' })).view?.domain?.cloudflare).toBe(true);
  const approval = await beginCloudflare();
  await cloudflareReturn(approval);
  f.expired = true;
  const reply = await cloudflareFinish(approval.state);
  expect(reply.error).toMatch(/no longer has this domain/);
  expect(reply.view?.domain?.cloudflare).toBe(false);
  expect(f.writes).toEqual([]);
  expect((await run({ action: 'cloudflare_start', origin: SHOP_ORIGIN, browserBinding: BROWSER })).cloudflareAuthorization).toBeUndefined();
});

it.each([
  ['never been live', null, 1],
  ['been live', '2026-01-01', 0],
])('restarts validation of a Moved hostname that has %s: %s', async (_why, inUse, patches) => {
  const f = configureApex();
  f.moved = true;
  addFromBoard();
  sqlite.prepare('UPDATE site_domains SET in_use_at = ?').run(inUse);
  await check();
  expect(f.requests.filter((call) => call.startsWith('PATCH'))).toHaveLength(patches);
});

it('brings the button back after a press that stops part way', async () => {
  const f = configureApex();
  f.active = false;
  await startApex();
  expect((await connect()).view?.domain?.cloudflareAdded).toBe(true);
  // A second tab, still showing the button, after the records were cleared at Cloudflare.
  f.customerDns.length = 0;
  f.loseWrite = true;
  const reply = await connect();
  expect(reply.error).toMatch(/couldn’t finish/);
  expect(reply.view?.domain?.cloudflare).toBe(true);
  expect(reply.view?.domain?.cloudflareAdded).toBeUndefined();
});

it.each(['mail', 'ftp'])('leaves mail at another server out of it when only the %s name uses the address', async (label) => {
  const f = configureApex();
  f.customerDns.push({ name: APEX, type: 'MX', content: 'mail.example.net' }, { name: `${label}.${APEX}`, type: 'CNAME', content: APEX });
  await startApex();
  const reply = await connect();
  expect(reply.error).toMatch(/Other names for this domain.*delete them.*enter www\.example\.com instead/);
  expect(reply.error).not.toMatch(/MX|email/i);
  expect(reply.cloudflareConflicts?.map((r) => r.name)).toEqual([`${label}.${APEX}`]);
  expect(f.writes).toEqual([]);
  f.customerDns.splice(1, 1);
  expect((await connect()).error).toBeUndefined();
  expect(f.writes.map((r) => r.type)).toEqual(['TXT', 'CNAME']);
});

const wildcard = { name: `*.${APEX}`, type: 'CNAME', content: APEX };
const mxAt = (content: string) => ({ name: APEX, type: 'MX', content });

it.each([
  ['a name only the wildcard answers', [wildcard, mxAt(`mail.${APEX}`)]],
  ['a name several labels down', [wildcard, mxAt(`in.mail.${APEX}`)]],
  ['an alias of a name the wildcard answers', [wildcard, mxAt(`mx.${APEX}`), { name: `mx.${APEX}`, type: 'CNAME', content: `relay.${APEX}` }]],
  ['a wildcard alias of another alias', [{ ...wildcard, content: `web.${APEX}` }, { name: `web.${APEX}`, type: 'CNAME', content: APEX }, mxAt(`mail.${APEX}`)]],
])('keeps the address for mail that goes to %s, on the first press and after', async (_why, records) => {
  const f = configureApex();
  f.customerDns.push({ name: APEX, type: 'A', content: '192.0.2.2' }, ...records);
  await startApex();
  for (const address of [true, false]) {
    if (!address) f.customerDns.splice(0, 1);
    const reply = await connect();
    expect(reply.error).toMatch(/Email or file transfer/);
    expect(reply.cloudflareConflicts?.map((r) => r.type)).toContain('MX');
    expect(f.writes).toEqual([]);
  }
});

it.each([
  ['has a record of its own', [wildcard, mxAt(`mail.${APEX}`), { name: `mail.${APEX}`, type: 'A', content: '192.0.2.5' }]],
  ['is answered by a closer wildcard', [wildcard, mxAt(`in.mail.${APEX}`), { name: `*.mail.${APEX}`, type: 'A', content: '192.0.2.5' }]],
  ['is at another server', [wildcard, mxAt('mail.example.net')]],
])('connects beside a wildcard alias when the mail server %s', async (_why, records) => {
  const f = configureApex();
  f.customerDns.push(...records);
  await startApex();
  expect((await connect()).error).toBeUndefined();
  expect(f.writes.map((r) => r.type)).toContain('CNAME');
});

it('follows a chain of aliases in the guided steps’ mail warning', async () => {
  const f = configureApex();
  Object.assign(f, { publicMx: `mx.${APEX}`, publicHops: { [`mx.${APEX}`]: `relay.${APEX}`, [`relay.${APEX}`]: APEX } });
  expect((await startApex()).view?.domain?.dns?.mail).toEqual([`MX ${APEX} → mx.${APEX}`]);
});

/** A board domain whose button is showing, before Cloudflare says anything has happened to its hostname. */
async function boardButton(inUse: string | null = null) {
  const f = configureApex();
  f.active = false;
  addFromBoard();
  expect((await run({ action: 'status' })).view?.domain?.cloudflare).toBe(true);
  sqlite.prepare('UPDATE site_domains SET in_use_at = ?').run(inUse);
  return f;
}
const patches = (f: ReturnType<typeof fixture>) => f.requests.filter((call) => call.startsWith('PATCH'));

it.each([
  ['moved', 500, null, /hasn’t added anything\. Try again/],
  ['deleted', 500, null, /hasn’t added anything\. Try again/],
  ['moved', 500, '2026-01-01', /hasn’t added anything\. Try again/],
  ['deleted', 404, null, /no longer has this domain/],
] as const)('writes nothing and claims nothing when a %s hostname can’t be restarted (%s, in use %s)', async (state, status, inUse, message) => {
  const f = await boardButton(inUse);
  f.moved = state === 'moved' || state;
  f.patchFails = status;
  const reply = await connect();
  expect(reply.error).toMatch(message);
  expect(reply.view?.domain?.cloudflareAdded).toBeUndefined();
  expect(f.writes).toEqual([]);
});

it.each([
  ['a live domain that moved, before writing', true, '2026-01-01', 1],
  ['a live domain still pending, not at all', false, '2026-01-01', 0],
  ['a domain never live and still pending, for a head start', false, null, 1],
] as const)('restarts validation from the sign-in for %s', async (_why, moved, inUse, count) => {
  const f = await boardButton(inUse);
  f.moved = moved;
  expect((await connect()).view?.domain?.cloudflareAdded).toBe(true);
  expect(patches(f)).toHaveLength(count);
});

it.each([
  ['another server', 'mail.example.net', undefined],
  ['a name the wildcard answers', `mail.${APEX}`, [`MX ${APEX} → mail.${APEX}`]],
])('lists no names a wildcard merely answers for, with mail at %s', async (_why, mx, expected) => {
  const f = configureApex();
  Object.assign(f, { publicMx: mx, publicAliases: [`publish-wildcard-check.${APEX}`, `mail.${APEX}`, `ftp.${APEX}`] });
  expect((await startApex()).view?.domain?.dns?.mail).toEqual(expected);
});

it('stops saying the records are added once Cloudflare has lost the hostname', async () => {
  const f = configureApex();
  f.active = false;
  await startApex();
  expect((await connect()).view?.domain?.cloudflareAdded).toBe(true);
  f.expired = true;
  backdateChecks();
  expect((await check()).view?.domain?.cloudflareAdded).toBeUndefined();
});

it('returns the signed approval flow to its own shop and still waits for public ownership proof', async () => {
  const f = fixture();
  f.nameserver = 'seller.ns.cloudflare.com.';
  const dns = vi.mocked(fetch).getMockImplementation()!;
  const api = 'https://api.cloudflare.com/client/v4/dns/domainconnect';
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    if (url.hostname === 'cloudflare-dns.com' && url.searchParams.get('name') === '_domainconnect.example.com') {
      return Response.json({ Status: 0, Answer: [{ name: '_domainconnect.example.com.', type: 16, data: '"api.cloudflare.com/client/v4/dns/domainconnect"' }] });
    }
    if (url.href === `${api}/v2/example.com/settings`) return Response.json({ providerId: 'cloudflare.com', urlAPI: api, urlSyncUX: 'https://dash.cloudflare.com/domainconnect' });
    if (url.href === `${api}/v2/domainTemplates/providers/lefthanddev.com/services/publish-shop`) return new Response(null, { status: 200 });
    return dns(input, init);
  }));
  const keys = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const der = await crypto.subtle.exportKey('pkcs8', keys.privateKey);
  vi.stubEnv('DOMAIN_CONNECT_PRIVATE_KEY', btoa(String.fromCharCode(...new Uint8Array(der))));
  vi.stubEnv('DOMAIN_CONNECT_KEY_LABEL', '_dcpubkeyv1');
  vi.stubEnv('DOMAIN_CONNECT_APPROVED_PROVIDERS', 'cloudflare');

  const draft = await start();
  expect(draft.view?.domain?.domainConnectAvailable).toBe(true);
  expect((await run({ action: 'connect-options', site: FIRST }, SECOND)).connect).toBeUndefined();
  expect((await run({ action: 'connect-options' })).connect).toEqual({ provider: 'Cloudflare' });
  const apply = await run({ action: 'connect', redirect_uri: 'https://unlisted.example' });
  const returnUri = new URL(new URL(apply.connect!.url!).searchParams.get('redirect_uri')!);
  expect(await showcaseGate(new Request(returnUri))).toBeNull();
  const ticket = returnUri.pathname.split('/').at(-1)!;
  returnUri.searchParams.set('redirect_uri', 'https://unlisted.example');
  const returned = await connectReturn.GET(new Request(returnUri), { params: Promise.resolve({ ticket }) });
  expect(returned.status).toBe(303);
  expect(returned.headers.get('location')).toBe(`https://${FIRST}-staging.your-account.workers.dev/admin/domain?domain-connect=return`);
  expect((await check()).view?.domain?.phase).toBe('proof');
  expect(f.requests).toEqual([]);
  f.proof = draft.view!.domain!.proof!;
  expect((await check()).view?.domain?.phase).toBe('securing');
});

it('offers only the Cloudflare sign-in when that and Domain Connect could both connect the address', async () => {
  const f = fixture();
  f.nameserver = 'seller.ns.cloudflare.com.';
  vi.stubEnv('CF_DOMAIN_OAUTH_CLIENT_ID', 'test-client');
  vi.stubEnv('CF_DOMAIN_OAUTH_CLIENT_SECRET', 'test-secret');
  vi.stubEnv('DOMAIN_CONNECT_PRIVATE_KEY', 'unused');
  vi.stubEnv('DOMAIN_CONNECT_KEY_LABEL', '_dcpubkeyv1');
  vi.stubEnv('DOMAIN_CONNECT_APPROVED_PROVIDERS', 'cloudflare');

  const draft = await start();
  expect(draft.view?.domain?.cloudflare).toBe(true);
  expect(draft.view?.domain?.domainConnectAvailable).toBe(false);
});
