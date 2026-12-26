// Google Search Console for client sites (SEO gaps item 4, flow (b)): publiSH's service account (a key generated here,
// never a real one), the steps in order and only when needed, the TXT checked in DNS, the property and sitemap a site
// gets, the board's owner route and panel, and that nothing ever adds owners (it gives no access).
// Every site, domain and key here is made up; Google, DNS and the sitemap are stubbed.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));

const ga = await import('@/lib/google-auth');
const sc = await import('@/lib/search-console');
const { setSiteKey } = await import('@/lib/site');
const { showcaseGate } = await import('@/lib/showcase');
const owner = await import('@/lib/publish-owner');
const route = await import('@/app/api/publish/owner/search/route');
const { default: SearchPanel } = await import('@/components/owner/SearchPanel');
const { HOSTING_TERMS } = await import('@/lib/hosting-terms');

const db = () => d1(sqlite);
const BOARD = 'https://publish.lefthanddev.com';
const SESSION = 's'.repeat(48);
const TOKEN = 'google-site-verification=AbCdEfGhIjKlMnOp_123-xyz';
const ACCESS = 'ya29.made-up-access-token';
const EMAIL = 'search-robot@made-up-project.iam.gserviceaccount.com';

// A throwaway RSA key for the made-up service account, and its public half to check signatures with.
const pair = (await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
const PEM = `-----BEGIN ${'PRIVATE'} KEY-----\n${btoa(String.fromCharCode(...der)).replace(/(.{64})/g, '$1\n')}\n-----END PRIVATE KEY-----\n`;
const KEY_JSON = JSON.stringify({ type: 'service_account', client_email: EMAIL, private_key: PEM });
const account = ga.searchAccount({ GOOGLE_SEARCH_KEY: KEY_JSON })!;

type Call = { method: string; url: string; body: string; auth: string | null };
/** A stubbed internet: Google's token address and APIs, Cloudflare's DNS over HTTPS and the site's sitemap. */
function net(o: { txt?: string[] | 'fail'; sitemap?: number; google?: Partial<Record<'token' | 'gettoken' | 'verify' | 'add' | 'sitemap' | 'owners', number>>; tokenValue?: string; owners?: string[] } = {}) {
  const calls: Call[] = [];
  const owners = { list: o.owners ?? [EMAIL] };
  const f = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? init.body : '';
    const auth = new Headers(init?.headers).get('authorization');
    calls.push({ method, url, body, auth });
    const status = (k: keyof NonNullable<typeof o.google>) => o.google?.[k] ?? 200;
    if (url === ga.GOOGLE_TOKEN_URL) return status('token') === 200 ? Response.json({ access_token: ACCESS, expires_in: 3600 }) : new Response('no', { status: status('token') });
    if (url.startsWith('https://cloudflare-dns.com/dns-query')) {
      if (o.txt === 'fail') return new Response('down', { status: 502 });
      return Response.json({ Status: 0, Answer: (o.txt ?? []).map((v) => ({ type: 16, data: `"${v}"` })) });
    }
    if (url === 'https://www.googleapis.com/siteVerification/v1/token') return status('gettoken') === 200 ? Response.json({ method: 'DNS_TXT', token: o.tokenValue ?? TOKEN }) : new Response('{}', { status: status('gettoken') });
    if (url.startsWith('https://www.googleapis.com/siteVerification/v1/webResource?')) return status('verify') === 200 ? Response.json({ id: 'dns://x', owners: [EMAIL] }) : new Response('{}', { status: status('verify') });
    if (/^https:\/\/www\.googleapis\.com\/siteVerification\/v1\/webResource\/[^?]+$/.test(url)) {
      if (status('owners') !== 200) return new Response('{}', { status: status('owners') });
      if (method === 'PUT') owners.list = (JSON.parse(body) as { owners: string[] }).owners;
      return Response.json({ id: decodeURIComponent(url.split('/webResource/')[1]), owners: owners.list });
    }
    if (/^https:\/\/www\.googleapis\.com\/webmasters\/v3\/sites\/[^/]+$/.test(url)) return new Response(null, { status: status('add') === 200 ? 204 : status('add') });
    if (/^https:\/\/www\.googleapis\.com\/webmasters\/v3\/sites\/[^/]+\/sitemaps\//.test(url)) return new Response(null, { status: status('sitemap') === 200 ? 204 : status('sitemap') });
    if (url.endsWith('/sitemap.xml')) return new Response('<urlset/>', { status: o.sitemap ?? 200 });
    return new Response('unexpected', { status: 599 });
  });
  return { f: f as unknown as typeof fetch, calls, owners, google: () => calls.filter((c) => c.url.startsWith('https://www.googleapis.com/')) };
}
/**
 * The owners API is how the client gets in (0667b160's lab), and it is only ever used on `property`'s own resource:
 * a GET and a PUT of dns://<property>, never another resource, never PATCH or DELETE. Without `property`, never at all.
 */
const ownersOnly = (calls: Call[], property?: string) => {
  for (const c of calls.filter((x) => /siteVerification\/v1\/webResource\/[^?]/.test(x.url))) {
    expect(property, c.url).toBeDefined();
    expect(c.url).toBe(`https://www.googleapis.com/siteVerification/v1/webResource/${encodeURIComponent(`dns://${property}`)}`);
    expect(['GET', 'PUT']).toContain(c.method);
  }
  for (const c of calls) expect(['PATCH', 'DELETE']).not.toContain(c.method);
};
const noOwners = (calls: Call[]) => ownersOnly(calls);

/**
 * Google takes the owners PUT but the answer is lost (`put`: its status), and every owners GET after it fails (`after`:
 * its status, or 200 to answer). Calls before the PUT go to `n` as usual.
 */
function lossy(n: ReturnType<typeof net>, put = 504, after = 500) {
  let putSeen = false;
  return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const owners = url.includes('/siteVerification/v1/webResource/');
    if (owners && putSeen && after !== 200) return new Response('{}', { status: after });
    const res = await (n.f as unknown as (i: string | URL | Request, x?: RequestInit) => Promise<Response>)(input, init);
    if (owners && init?.method === 'PUT') {
      putSeen = true;
      return new Response('{}', { status: put });
    }
    return res;
  }) as unknown as typeof fetch;
}

const LHD = { key: 'tryout-g1', url: 'https://tryout-g1.lefthanddev.com', own: null, status: 'trial' };
const row = async (key = LHD.key) => (await sc.readSearch(db())).get(key);

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  ga.forgetSearchToken();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  setSiteKey(undefined);
});

describe('the service account', () => {
  it('reads only a service account key from GOOGLE_SEARCH_KEY', () => {
    expect(account).toEqual({ clientEmail: EMAIL, privateKey: PEM });
    for (const bad of [undefined, '', 'not json', JSON.stringify({ type: 'authorized_user', client_email: EMAIL, private_key: PEM }), JSON.stringify({ type: 'service_account', client_email: 'someone@gmail.com', private_key: PEM }), JSON.stringify({ type: 'service_account', client_email: EMAIL, private_key: 'nope' })])
      expect(ga.searchAccount({ GOOGLE_SEARCH_KEY: bad }), String(bad)).toBeNull();
  });

  it('signs an RS256 JWT for exactly the two scopes, for an hour, to Google’s token address', async () => {
    const jwt = await ga.searchJwt(account, 1_800_000_000);
    const [h, c, s] = jwt.split('.');
    const dec = (x: string) => JSON.parse(atob(x.replace(/-/g, '+').replace(/_/g, '/')));
    expect(dec(h)).toEqual({ alg: 'RS256', typ: 'JWT' });
    expect(dec(c)).toEqual({ iss: EMAIL, scope: 'https://www.googleapis.com/auth/siteverification https://www.googleapis.com/auth/webmasters', aud: 'https://oauth2.googleapis.com/token', iat: 1_800_000_000, exp: 1_800_003_600 });
    const sig = Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (ch) => ch.charCodeAt(0));
    expect(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', pair.publicKey, sig, new TextEncoder().encode(`${h}.${c}`))).toBe(true);
  });

  it('trades it for a token, keeps it until a minute before it runs out, and says no on a refusal', async () => {
    const n = net();
    expect(await ga.searchToken(account, n.f, 0)).toBe(ACCESS);
    const sent = new URLSearchParams(n.calls[0].body);
    expect(sent.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
    expect(sent.get('assertion')?.split('.')).toHaveLength(3);
    await ga.searchToken(account, n.f, 3_500_000);
    expect(n.calls).toHaveLength(1);
    await ga.searchToken(account, n.f, 3_541_000);
    expect(n.calls).toHaveLength(2);
    ga.forgetSearchToken();
    // Google's own refusal, with its status (a 4xx reads as "Google said no" on the board, not a hiccup).
    await expect(ga.searchToken(account, net({ google: { token: 400 } }).f)).rejects.toMatchObject({ status: 400, step: 'token' });
  });
});

describe('which property a site gets', () => {
  it('its own domain once in use (one property for www and the bare name), else its lefthanddev.com address; never workers.dev', () => {
    expect(sc.propertyFor('https://tryout-g1.lefthanddev.com', null)).toEqual({ property: 'tryout-g1.lefthanddev.com', sitemap: 'https://tryout-g1.lefthanddev.com/sitemap.xml' });
    expect(sc.propertyFor('https://tryout-g1.lefthanddev.com', { hostname: 'www.candles.example', inUseAt: '2026-12-01' })).toEqual({ property: 'candles.example', sitemap: 'https://www.candles.example/sitemap.xml' });
    expect(sc.propertyFor('https://tryout-g1.lefthanddev.com', { hostname: 'www.candles.example', inUseAt: null })?.property).toBe('tryout-g1.lefthanddev.com');
    // The exact host the site uses, only a leading www. left off: never the domain above it.
    expect(sc.propertyFor('https://shop.candles.co.uk', { hostname: 'shop.candles.co.uk', inUseAt: '2026-12-01' })?.property).toBe('shop.candles.co.uk');
    expect(sc.propertyFor('https://x', { hostname: 'www.candles.co.uk', inUseAt: '2026-12-01' })?.property).toBe('candles.co.uk');
    expect(sc.propertyFor('https://x', { hostname: 'boosters.school.example', inUseAt: '2026-12-01' })).toEqual({ property: 'boosters.school.example', sitemap: 'https://boosters.school.example/sitemap.xml' });
    // Only www.<registrable domain> loses its www; a deeper www is kept exact, and www.<public suffix> is never one.
    expect(sc.propertyFor('https://x', { hostname: 'www.boosters.school.example', inUseAt: '2026-12-01' })?.property).toBe('www.boosters.school.example');
    expect(sc.ownProperty('www.shop.school.example')).toBe('www.shop.school.example');
    expect(sc.ownProperty('WWW.Candles.Example.')).toBe('candles.example');
    for (const h of ['www.com', 'www.co.uk', 'www.example']) expect(sc.ownProperty(h), h).toBeNull();
    for (const h of ['www.com', 'www.co.uk', 'localhost', 'shop.localhost']) expect(sc.propertyFor('https://x', { hostname: h, inUseAt: '2026-12-01' }), h).toBeNull();
    expect(sc.propertyFor('https://tryout-g1-staging.your-account.workers.dev', null)).toBeNull();
    expect(sc.propertyFor('https://lefthanddev.com', null)).toBeNull();
    expect(sc.propertyFor('https://a.b.lefthanddev.com', null)).toBeNull();
    // An own domain that is, or sits under, ours or a shared host is never a property (checked after orgDomain).
    for (const hostname of ['lefthanddev.com', 'www.lefthanddev.com', 'shop.candles.lefthanddev.com', 'x.workers.dev', 'y.pages.dev', 'workers.dev'])
      expect(sc.propertyFor('https://tryout-g1.lefthanddev.com', { hostname, inUseAt: '2026-12-01' }), hostname).toBeNull();
    expect(sc.scSite('candles.example')).toBe('sc-domain:candles.example');
  });
});

describe('the steps', () => {
  it('asks Google nothing without a key, for a site not open to search, or one only at workers.dev', async () => {
    const n = net();
    expect(await sc.startSearch(db(), null, LHD, n.f)).toBe('search_off');
    for (const status of ['preview', 'paused', 'taken_down']) expect(await sc.startSearch(db(), account, { ...LHD, status }, n.f), status).toBe('search_closed');
    expect(await sc.startSearch(db(), account, { ...LHD, url: 'https://tryout-g1-staging.your-account.workers.dev' }, n.f)).toBe('search_no_domain');
    expect(await sc.advanceSearch(db(), account, { ...LHD, status: 'preview' }, n.f)).toBe('search_closed');
    expect(n.calls).toHaveLength(0);
    expect(await row()).toBeUndefined();
  });

  it('gets the record once, for the property, with the service account’s token', async () => {
    const n = net();
    expect(await sc.startSearch(db(), account, { ...LHD, status: 'customer' }, n.f, new Date('2026-12-12T10:00:00Z'))).toBeNull();
    const asked = n.google();
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ method: 'POST', url: 'https://www.googleapis.com/siteVerification/v1/token', auth: `Bearer ${ACCESS}` });
    expect(JSON.parse(asked[0].body)).toEqual({ site: { type: 'INET_DOMAIN', identifier: 'tryout-g1.lefthanddev.com' }, verificationMethod: 'DNS_TXT' });
    expect(await row()).toMatchObject({ property: 'tryout-g1.lefthanddev.com', token: TOKEN, tokenAt: '2026-12-12T10:00:00.000Z', error: '' });
    // Asking again for the same domain asks Google nothing.
    expect(await sc.startSearch(db(), account, LHD, n.f)).toBeNull();
    expect(n.google()).toHaveLength(1);
  });

  it('refuses an answer that isn’t a verification value, and keeps Google’s refusal as a code', async () => {
    expect(await sc.startSearch(db(), account, LHD, net({ tokenValue: 'v=spf1 include:evil.example ~all' }).f)).toBe('search_failed');
    expect((await row())?.token).toBe('');
    expect(await sc.startSearch(db(), account, LHD, net({ google: { gettoken: 403 } }).f)).toBe('search_refused');
    expect(await row()).toMatchObject({ token: '', error: 'search_refused' });
    expect(await sc.startSearch(db(), account, LHD, net({ google: { gettoken: 503 } }).f)).toBe('search_failed');
  });

  it('waits for the TXT in DNS, then verifies, adds the Domain property and sends the sitemap, in order', async () => {
    await sc.startSearch(db(), account, LHD, net().f);
    expect(await sc.advanceSearch(db(), account, LHD, net({ txt: ['v=spf1 -all'] }).f)).toBe('search_no_txt');
    expect(await row()).toMatchObject({ txtSeenAt: null, verifiedAt: null, error: 'search_no_txt' });
    expect(await sc.advanceSearch(db(), account, LHD, net({ txt: 'fail' }).f)).toBe('search_dns');
    const n = net({ txt: ['v=spf1 -all', TOKEN] });
    expect(await sc.advanceSearch(db(), account, LHD, n.f, new Date('2026-12-13T10:00:00Z'))).toBeNull();
    expect(n.google().map((c) => [c.method, c.url])).toEqual([
      ['POST', 'https://www.googleapis.com/siteVerification/v1/webResource?verificationMethod=DNS_TXT'],
      ['PUT', 'https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Atryout-g1.lefthanddev.com'],
      ['PUT', 'https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Atryout-g1.lefthanddev.com/sitemaps/https%3A%2F%2Ftryout-g1.lefthanddev.com%2Fsitemap.xml'],
    ]);
    expect(JSON.parse(n.google()[0].body)).toEqual({ site: { type: 'INET_DOMAIN', identifier: 'tryout-g1.lefthanddev.com' } });
    const at = '2026-12-13T10:00:00.000Z';
    expect(await row()).toMatchObject({ txtSeenAt: at, verifiedAt: at, addedAt: at, sitemapAt: at, error: '', resourceId: 'dns://tryout-g1.lefthanddev.com', clientGoogle: '' });
    // Done: checking again only looks at DNS.
    const again = net({ txt: [TOKEN] });
    expect(await sc.advanceSearch(db(), account, LHD, again.f)).toBeNull();
    expect(again.google()).toHaveLength(0);
    noOwners([...n.calls, ...again.calls]);
  });

  it('stops at a sitemap that doesn’t answer, keeping the steps before it; a refusal keeps what went through', async () => {
    await sc.startSearch(db(), account, LHD, net().f);
    expect(await sc.advanceSearch(db(), account, LHD, net({ txt: [TOKEN], sitemap: 404 }).f)).toBe('search_sitemap');
    expect(await row()).toMatchObject({ verifiedAt: expect.any(String), addedAt: expect.any(String), sitemapAt: null, error: 'search_sitemap' });
    const n = net({ txt: [TOKEN] });
    expect(await sc.advanceSearch(db(), account, LHD, n.f)).toBeNull();
    expect(n.google().map((c) => c.url)).toEqual([expect.stringContaining('/sitemaps/')]);

    sqlite.exec('DELETE FROM site_search');
    await sc.startSearch(db(), account, LHD, net().f);
    expect(await sc.advanceSearch(db(), account, LHD, net({ txt: [TOKEN], google: { add: 403 } }).f)).toBe('search_refused');
    expect(await row()).toMatchObject({ verifiedAt: expect.any(String), addedAt: null, error: 'search_refused' });
    expect(await sc.advanceSearch(db(), account, LHD, net({ txt: [TOKEN], google: { verify: 400 } }).f)).toBe(null);
  });

  it('starts again for a new property when the site’s own domain comes into use', async () => {
    await sc.startSearch(db(), account, LHD, net().f);
    const own = { ...LHD, own: { hostname: 'www.candles.example', inUseAt: '2026-12-20' } };
    expect(await sc.advanceSearch(db(), account, own, net({ txt: [TOKEN] }).f)).toBe('search_no_record');
    const n = net({ tokenValue: 'google-site-verification=SecondTokenFor_Own-domain' });
    expect(await sc.startSearch(db(), account, own, n.f)).toBeNull();
    expect(JSON.parse(n.google()[0].body).site.identifier).toBe('candles.example');
    expect(await row()).toMatchObject({ property: 'candles.example', token: 'google-site-verification=SecondTokenFor_Own-domain', verifiedAt: null });
    const m = net({ txt: ['google-site-verification=SecondTokenFor_Own-domain'] });
    expect(await sc.advanceSearch(db(), account, own, m.f)).toBeNull();
    expect(m.calls.some((c) => c.url === 'https://www.candles.example/sitemap.xml')).toBe(true);
    expect(m.calls.some((c) => c.url.includes('dns-query?name=candles.example&type=TXT'))).toBe(true);
  });

  it('never logs the key, the JWT, the access token or the TXT value', async () => {
    const logged: unknown[] = [];
    vi.spyOn(console, 'error').mockImplementation((...a) => void logged.push(a));
    vi.spyOn(console, 'log').mockImplementation((...a) => void logged.push(a));
    await sc.startSearch(db(), account, LHD, net().f);
    await sc.advanceSearch(db(), account, LHD, net({ txt: [TOKEN], google: { add: 500 } }).f);
    ga.forgetSearchToken();
    await sc.startSearch(db(), account, { ...LHD, key: 'tryout-g2' }, net({ google: { token: 401 } }).f);
    const text = JSON.stringify(logged);
    expect(logged.length).toBeGreaterThan(0);
    for (const secret of [ACCESS, TOKEN, 'PRIVATE KEY', 'eyJ']) expect(text).not.toContain(secret);
  });
});

describe('the client’s own Search Console (the owners step)', () => {
  const OWN = { ...LHD, own: { hostname: 'www.candles.example', inUseAt: '2026-12-01' } };
  const verified = async () => {
    await sc.startSearch(db(), account, OWN, net().f);
    await sc.advanceSearch(db(), account, OWN, net({ txt: [TOKEN] }).f);
  };

  it('Google’s list is read without regard to letter case: an address already there is not added twice', async () => {
    await verified();
    const n = net({ owners: [EMAIL.toUpperCase(), 'Client@Gmail.Example'] });
    expect(await sc.setSearchOwner(db(), account, OWN, 'client@gmail.example', n.f)).toBeNull();
    expect(n.google().map((c) => c.method)).toEqual(['GET']);
    expect(await row()).toMatchObject({ clientGoogle: 'client@gmail.example', clientWasOwner: true });
  });

  it('a client address is added only on the site’s current address, never the old one', async () => {
    await sc.startSearch(db(), account, LHD, net().f);
    await sc.advanceSearch(db(), account, LHD, net({ txt: [TOKEN] }).f);
    const n = net();
    expect(await sc.setSearchOwner(db(), account, OWN, 'client@gmail.example', n.f)).toBe('search_not_verified');
    expect(n.calls).toHaveLength(0);
  });

  it('a change Google refused, with its list still readable: the old address stays unsure, the new one unconfirmed', async () => {
    await verified();
    const n = net();
    expect(await sc.setSearchOwner(db(), account, OWN, 'a@gmail.example', n.f)).toBeNull();
    const failPut = vi.fn(async (input: string | URL | Request, init?: RequestInit) =>
      init?.method === 'PUT' && String(input).includes('/webResource/') ? new Response('{}', { status: 500 }) : (n.f as unknown as (i: string | URL | Request, x?: RequestInit) => Promise<Response>)(input, init)
    ) as unknown as typeof fetch;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await sc.setSearchOwner(db(), account, OWN, 'b@gmail.example', failPut)).toBe('search_failed');
    expect(n.owners.list).toEqual([EMAIL, 'a@gmail.example']);
    expect(await row()).toMatchObject({ clientGoogle: 'b@gmail.example', ownerAt: null, ownerUnsure: 'a@gmail.example' });
  });

  it('the row moved before the intent was saved: nothing is sent to Google, and the moved row is untouched', async () => {
    await verified();
    const n = net();
    let once = true;
    const racing = {
      prepare: (sql: string) => {
        if (once && sql.startsWith('UPDATE site_search SET resource_id')) {
          once = false;
          sqlite.exec("UPDATE site_search SET property = 'elsewhere.example' WHERE site = 'tryout-g1'");
        }
        return d1(sqlite).prepare(sql);
      },
      batch: (stmts: unknown[]) => d1(sqlite).batch(stmts as never),
    } as unknown as D1Database;
    expect(await sc.setSearchOwner(racing, account, OWN, 'c@gmail.example', n.f)).toBe('search_changed');
    expect(n.google().filter((c) => c.method === 'PUT')).toHaveLength(0);
    expect(await row()).toMatchObject({ property: 'elsewhere.example', clientGoogle: '' });
  });

  it('a release never deletes a row a client address landed on meanwhile, and says so', async () => {
    await verified();
    const racing = {
      prepare: (sql: string) => {
        if (sql.startsWith('DELETE FROM site_search')) sqlite.exec("UPDATE site_search SET client_google = 'late@gmail.example' WHERE site = 'tryout-g1'");
        return d1(sqlite).prepare(sql);
      },
      batch: (stmts: unknown[]) => d1(sqlite).batch(stmts as never),
    } as unknown as D1Database;
    expect(await sc.releaseSearch(racing, 'tryout-g1', 'www.candles.example')).toBe(false);
    expect(await row()).toMatchObject({ clientGoogle: 'late@gmail.example' });
  });

  /** `n` with one more action run in the middle of the first owners GET it answers (another owner pressing a button). */
  const between = (n: ReturnType<typeof net>, other: () => Promise<unknown>) => {
    let done = false;
    return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (!done && String(input).includes('/siteVerification/v1/webResource/') && (init?.method ?? 'GET') === 'GET') {
        done = true;
        await other();
      }
      return (n.f as unknown as (i: string | URL | Request, x?: RequestInit) => Promise<Response>)(input, init);
    }) as unknown as typeof fetch;
  };

  /** `n` with one more action run in the middle of the first owners PUT it answers (before Google takes it). */
  const duringPut = (n: ReturnType<typeof net>, other: () => Promise<unknown>) => {
    let done = false;
    return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (!done && String(input).includes('/siteVerification/v1/webResource/') && init?.method === 'PUT') {
        done = true;
        await other();
      }
      return (n.f as unknown as (i: string | URL | Request, x?: RequestInit) => Promise<Response>)(input, init);
    }) as unknown as typeof fetch;
  };

  it('S10a: a Save while a Clear waits on Google is turned away: one owners action at a time', async () => {
    await verified();
    const n = net();
    expect(await sc.setSearchOwner(db(), account, OWN, 'a@gmail.example', n.f)).toBeNull();
    let saveB: unknown;
    const clear = await sc.setSearchOwner(db(), account, OWN, '', between(n, async () => (saveB = await sc.setSearchOwner(db(), account, OWN, 'b@gmail.example', n.f))));
    expect(saveB).toBe('search_owner_busy');
    expect(clear).toBeNull();
    expect(n.owners.list).toEqual([EMAIL]);
    expect(await row()).toMatchObject({ clientGoogle: '', ownerUnsure: '' });
  });

  it('S10b: a second Save while the first waits on Google is turned away, and sends nothing', async () => {
    await verified();
    const n = net();
    let saveA: unknown;
    const saveB = await sc.setSearchOwner(db(), account, OWN, 'b@gmail.example', between(n, async () => (saveA = await sc.setSearchOwner(db(), account, OWN, 'a@gmail.example', n.f))));
    expect(saveA).toBe('search_owner_busy');
    expect(saveB).toBeNull();
    expect(n.owners.list).toEqual([EMAIL, 'b@gmail.example']);
    expect(await row()).toMatchObject({ clientGoogle: 'b@gmail.example', ownerAt: expect.any(String) });
  });

  for (const [name, first, second] of [
    ['R1: a Clear while Save X’s PUT is in flight', 'x@gmail.example', ''],
    ['R2: a Save Y while Save X’s PUT is in flight', 'x@gmail.example', 'y@gmail.example'],
    ['R3: a Save while a Clear’s PUT is in flight', '', 'y@gmail.example'],
  ] as const) {
    it(`${name} is turned away; the first lands and is recorded`, async () => {
      await verified();
      const n = net();
      if (!first) expect(await sc.setSearchOwner(db(), account, OWN, 'x@gmail.example', n.f)).toBeNull();
      let other: unknown;
      const res = await sc.setSearchOwner(db(), account, OWN, first, duringPut(n, async () => (other = await sc.setSearchOwner(db(), account, OWN, second, n.f))));
      expect(other).toBe('search_owner_busy');
      expect(res).toBeNull();
      expect(n.owners.list).toEqual(first ? [EMAIL, first] : [EMAIL]);
      expect(await row()).toMatchObject({ clientGoogle: first, ownerUnsure: '', ...(first ? { ownerAt: expect.any(String) } : {}) });
      // Nothing holds the lease afterwards.
      expect(sqlite.prepare("SELECT owner_busy_until FROM site_search WHERE site = 'tryout-g1'").all()).toEqual([{ owner_busy_until: null }]);
    });
  }

  it('R6: a Forget while Save X’s PUT is in flight is turned away, and X stays recorded (so the domain stays held)', async () => {
    await verified();
    const n = net({ txt: [] });
    let forgot: unknown;
    expect(await sc.setSearchOwner(db(), account, OWN, 'x@gmail.example', duringPut(n, async () => (forgot = await sc.forgetSearchOwner(db(), account, OWN, n.f))))).toBeNull();
    expect(forgot).toBe('search_owner_busy');
    expect(await row()).toMatchObject({ clientGoogle: 'x@gmail.example', ownerAt: expect.any(String) });
    expect(await sc.searchHoldsDomain(db(), 'tryout-g1', 'www.candles.example')).toBe(true);
  });

  it('a lease that ran out (the action died) is taken over, and Check again settles the intent it left', async () => {
    await verified();
    const n = net();
    // Save X died after its intent and its PUT: the intent stands, the lease is old.
    sqlite.exec("UPDATE site_search SET client_google = 'x@gmail.example', owner_at = NULL, owner_history = 'x@gmail.example', owner_busy_until = '2026-12-01T00:00:00.000Z#dead' WHERE site = 'tryout-g1'");
    n.owners.list = [EMAIL, 'x@gmail.example'];
    // Still held: turned away.
    expect(await sc.recheckSearchOwner(db(), account, OWN, n.f, new Date('2026-11-30T23:59:00Z'))).toBe('search_owner_busy');
    expect(await sc.recheckSearchOwner(db(), account, OWN, n.f, new Date('2026-12-13T10:00:00Z'))).toBeNull();
    expect(await row()).toMatchObject({ clientGoogle: 'x@gmail.example', ownerAt: '2026-12-13T10:00:00.000Z', clientWasOwner: false });
    expect(n.calls.some((c) => c.method === 'PUT')).toBe(false);
  });

  it('Check again always asks Google, even when the board thinks it is settled', async () => {
    await verified();
    const n = net();
    expect(await sc.setSearchOwner(db(), account, OWN, 'x@gmail.example', n.f)).toBeNull();
    // Someone took X off at Google by hand: Check again puts it back (the board's recorded address).
    n.owners.list = [EMAIL];
    const before = n.calls.length;
    expect(await sc.recheckSearchOwner(db(), account, OWN, n.f)).toBeNull();
    expect(n.calls.slice(before).some((c) => c.method === 'GET' && c.url.includes('/webResource/'))).toBe(true);
    expect(n.owners.list).toEqual([EMAIL, 'x@gmail.example']);
  });

  it('R5: an address our account added once is never "an owner before", even after a lost save', async () => {
    await verified();
    const n = net();
    // The board lost its record of X (only the history kept it), while Google still lists X.
    sqlite.exec("UPDATE site_search SET client_google = '', owner_at = NULL, owner_unsure = '', owner_history = 'x@gmail.example' WHERE site = 'tryout-g1'");
    n.owners.list = [EMAIL, 'x@gmail.example'];
    expect(await sc.setSearchOwner(db(), account, OWN, 'x@gmail.example', n.f)).toBeNull();
    expect(await row()).toMatchObject({ clientGoogle: 'x@gmail.example', clientWasOwner: false });
    // So Clear takes it off.
    expect(await sc.setSearchOwner(db(), account, OWN, '', n.f)).toBeNull();
    expect(n.owners.list).toEqual([EMAIL]);
  });

  it('the version is a second line behind the lease: a save that changed the row meanwhile wins', async () => {
    await verified();
    const n = net();
    const bump = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).includes('/webResource/') && (init?.method ?? 'GET') === 'GET') sqlite.exec("UPDATE site_search SET owner_version = owner_version + 1 WHERE site = 'tryout-g1'");
      return (n.f as unknown as (i: string | URL | Request, x?: RequestInit) => Promise<Response>)(input, init);
    }) as unknown as typeof fetch;
    expect(await sc.setSearchOwner(db(), account, OWN, 'x@gmail.example', bump)).toBe('search_changed');
    expect(n.calls.some((c) => c.method === 'PUT')).toBe(false);
  });

  it('the version guards the save with no PUT too (Check again on a settled address)', async () => {
    await verified();
    const n = net();
    expect(await sc.setSearchOwner(db(), account, OWN, 'x@gmail.example', n.f)).toBeNull();
    const bump = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).includes('/webResource/') && (init?.method ?? 'GET') === 'GET') sqlite.exec("UPDATE site_search SET owner_version = owner_version + 1, client_google = 'z@gmail.example' WHERE site = 'tryout-g1'");
      return (n.f as unknown as (i: string | URL | Request, x?: RequestInit) => Promise<Response>)(input, init);
    }) as unknown as typeof fetch;
    expect(await sc.recheckSearchOwner(db(), account, OWN, bump)).toBe('search_changed');
    expect(await row()).toMatchObject({ clientGoogle: 'z@gmail.example' });
  });

  it('an action decides from the row as it is once it holds the lease, not as first read', async () => {
    await verified();
    const n = net();
    // Another owners save lands between the first read and the claim: the action reads again and goes on from it.
    let once = true;
    const late = {
      prepare: (sql: string) => {
        if (once && sql.startsWith('UPDATE site_search SET owner_busy_until = ? WHERE')) {
          once = false;
          sqlite.exec("UPDATE site_search SET owner_version = owner_version + 1 WHERE site = 'tryout-g1'");
        }
        return d1(sqlite).prepare(sql);
      },
      batch: (stmts: unknown[]) => d1(sqlite).batch(stmts as never),
    } as unknown as D1Database;
    expect(await sc.setSearchOwner(late, account, OWN, 'x@gmail.example', n.f)).toBeNull();
    expect(await row()).toMatchObject({ clientGoogle: 'x@gmail.example', ownerAt: expect.any(String), ownerHistory: 'x@gmail.example' });
  });

  it('an action whose lease ran out and was taken over never frees the new holder’s lease', async () => {
    await verified();
    const n = net();
    const other = '2099-01-01T00:00:00.000Z#other';
    const takeover = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).includes('/webResource/') && init?.method === 'PUT') sqlite.exec(`UPDATE site_search SET owner_busy_until = '${other}' WHERE site = 'tryout-g1'`);
      return (n.f as unknown as (i: string | URL | Request, x?: RequestInit) => Promise<Response>)(input, init);
    }) as unknown as typeof fetch;
    await sc.setSearchOwner(db(), account, OWN, 'x@gmail.example', takeover);
    expect(sqlite.prepare("SELECT owner_busy_until FROM site_search WHERE site = 'tryout-g1'").all()).toEqual([{ owner_busy_until: other }]);
  });

  /** Google gets the first owners PUT but only applies it on `land()`; our side sees a timeout, and the owners GETs fail until `answer()`. */
  const late = (n: ReturnType<typeof net>) => {
    let held: string[] | null = null;
    let answering = false;
    const f = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const owners = String(input).includes('/siteVerification/v1/webResource/');
      if (owners && init?.method === 'PUT' && !held) {
        held = (JSON.parse(String(init.body)) as { owners: string[] }).owners;
        return new Response('{}', { status: 504 });
      }
      if (owners && held && !answering && (init?.method ?? 'GET') === 'GET') return new Response('{}', { status: 500 });
      return (n.f as unknown as (i: string | URL | Request, x?: RequestInit) => Promise<Response>)(input, init);
    });
    return {
      f: f as unknown as typeof fetch,
      land: () => {
        if (held) n.owners.list = held;
      },
      answer: () => {
        answering = true;
      },
    };
  };

  it('P1a: Save X times out, a Clear sees Google without X, then X lands: X stays unsure, the domain stays held, Check again takes it off', async () => {
    await verified();
    const n = net();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const l = late(n);
    expect(await sc.setSearchOwner(db(), account, OWN, 'x@gmail.example', l.f)).toBe('search_failed');
    expect(await row()).toMatchObject({ clientGoogle: 'x@gmail.example', ownerAt: null, ownerHistory: '' });
    l.answer();
    // The Clear sees [us] (the PUT hasn't landed): nothing to send, but X stays unsure (it may still land).
    expect(await sc.setSearchOwner(db(), account, OWN, '', l.f)).toBeNull();
    expect(await row()).toMatchObject({ clientGoogle: '', ownerUnsure: 'x@gmail.example' });
    l.land();
    expect(n.owners.list).toEqual([EMAIL, 'x@gmail.example']);
    expect(await sc.searchHoldsDomain(db(), 'tryout-g1', 'www.candles.example')).toBe(true);
    expect(await sc.releaseSearch(db(), 'tryout-g1', 'www.candles.example')).toBe(false);
    expect(await sc.recheckSearchOwner(db(), account, OWN, n.f)).toBeNull();
    expect(n.owners.list).toEqual([EMAIL]);
    expect(await row()).toMatchObject({ ownerUnsure: '' });
    expect(await sc.searchHoldsDomain(db(), 'tryout-g1', 'www.candles.example')).toBe(false);
  });

  it('P1b: within our PUT’s time a read without X keeps it unsure; after it, a read without X settles it', async () => {
    await verified();
    const n = net();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const l = late(n);
    const t0 = new Date('2026-12-13T10:00:00Z');
    expect(await sc.setSearchOwner(db(), account, OWN, 'x@gmail.example', l.f, t0)).toBe('search_failed');
    l.answer();
    expect(await sc.setSearchOwner(db(), account, OWN, '', l.f, new Date(t0.getTime() + 30_000))).toBeNull();
    expect(await row()).toMatchObject({ ownerUnsure: 'x@gmail.example' });
    // Still within the time (counted from the PUT at t0; the Clear sent none): still unsure.
    expect(await sc.recheckSearchOwner(db(), account, OWN, n.f, new Date(t0.getTime() + 60_000))).toBeNull();
    expect(await row()).toMatchObject({ ownerUnsure: 'x@gmail.example' });
    // After it (Google applies a PUT well within it): settled, nothing held.
    expect(await sc.recheckSearchOwner(db(), account, OWN, n.f, new Date(t0.getTime() + 120_000))).toBeNull();
    expect(await row()).toMatchObject({ ownerUnsure: '' });
    expect(await sc.searchHoldsDomain(db(), 'tryout-g1', 'www.candles.example')).toBe(false);
    expect(n.calls.some((c) => c.method === 'PUT')).toBe(false);
  });

  it('P2: Save X times out, Save Y goes through, then X’s PUT lands over it: Check again puts Y back and takes X off', async () => {
    await verified();
    const n = net();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const l = late(n);
    expect(await sc.setSearchOwner(db(), account, OWN, 'x@gmail.example', l.f)).toBe('search_failed');
    l.answer();
    expect(await sc.setSearchOwner(db(), account, OWN, 'y@gmail.example', l.f)).toBeNull();
    expect(await row()).toMatchObject({ clientGoogle: 'y@gmail.example', ownerUnsure: 'x@gmail.example' });
    l.land();
    expect(n.owners.list).toEqual([EMAIL, 'x@gmail.example']);
    expect(await sc.recheckSearchOwner(db(), account, OWN, n.f)).toBeNull();
    expect(n.owners.list).toEqual([EMAIL, 'y@gmail.example']);
    expect(await row()).toMatchObject({ clientGoogle: 'y@gmail.example', ownerUnsure: '', ownerAt: expect.any(String) });
  });

  it('an address in our history is never "an owner before", even if the record says so', async () => {
    await verified();
    const n = net();
    sqlite.exec("UPDATE site_search SET client_google = 'x@gmail.example', client_was_owner = 1, owner_at = '2026-12-01', owner_history = 'x@gmail.example' WHERE site = 'tryout-g1'");
    n.owners.list = [EMAIL, 'x@gmail.example'];
    expect(await sc.recheckSearchOwner(db(), account, OWN, n.f)).toBeNull();
    expect(await row()).toMatchObject({ clientWasOwner: false });
    expect(await sc.setSearchOwner(db(), account, OWN, '', n.f)).toBeNull();
    expect(n.owners.list).toEqual([EMAIL]);
  });

  it('every address our account added that Google lists is ours: Clear and Check again take it off after a lost record', async () => {
    await verified();
    const n = net();
    sqlite.exec("UPDATE site_search SET client_google = '', owner_unsure = '', owner_history = 'x@gmail.example' WHERE site = 'tryout-g1'");
    n.owners.list = [EMAIL, 'x@gmail.example', 'by-hand@example.com'];
    expect(await sc.setSearchOwner(db(), account, OWN, '', n.f)).toBeNull();
    expect(n.owners.list).toEqual([EMAIL, 'by-hand@example.com']);
  });

  it('history is written only once Google has the address, and a release waits for a read after our last PUT', async () => {
    await verified();
    const n = net();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    // Refused outright (not applied), Google answers the GET after it: nothing added to history.
    const refuse = vi.fn(async (input: string | URL | Request, init?: RequestInit) =>
      String(input).includes('/webResource/') && init?.method === 'PUT' ? new Response('{}', { status: 503 }) : (n.f as unknown as (i: string | URL | Request, x?: RequestInit) => Promise<Response>)(input, init)
    ) as unknown as typeof fetch;
    expect(await sc.setSearchOwner(db(), account, OWN, 'x@gmail.example', refuse)).toBe('search_failed');
    expect(await row()).toMatchObject({ ownerHistory: '' });
    expect(await sc.setSearchOwner(db(), account, OWN, 'x@gmail.example', n.f)).toBeNull();
    expect(await row()).toMatchObject({ ownerHistory: 'x@gmail.example' });
    expect(await sc.setSearchOwner(db(), account, OWN, '', n.f)).toBeNull();
    expect(await sc.searchHoldsDomain(db(), 'tryout-g1', 'www.candles.example')).toBe(false);
    // A PUT with no read after it holds the property, through the board's cleanup too.
    sqlite.exec("UPDATE site_search SET owner_put_at = '2026-11-02T00:00:00.000Z', owner_read_at = '2026-11-01T00:00:00.000Z' WHERE site = 'tryout-g1'");
    expect(await sc.searchHoldsDomain(db(), 'tryout-g1', 'www.candles.example')).toBe(true);
    expect(await sc.releaseSearch(db(), 'tryout-g1', 'www.candles.example')).toBe(false);
    expect(await sc.releaseOrphans(db())).toBe(0);
    expect(await sc.startSearch(db(), account, { ...OWN, own: { hostname: 'www.newcandles.example', inUseAt: '2026-12-20' } }, net().f)).toBe('search_owner_first');
    expect(await sc.recheckSearchOwner(db(), account, OWN, n.f)).toBeNull();
    expect(await sc.searchHoldsDomain(db(), 'tryout-g1', 'www.candles.example')).toBe(false);
  });

  it('Forget: only after search_not_ours; DNS unreadable says so and changes nothing; the history stays', async () => {
    await verified();
    const n = net();
    expect(await sc.setSearchOwner(db(), account, OWN, 'x@gmail.example', n.f)).toBeNull();
    expect(await sc.forgetSearchOwner(db(), account, OWN, net({ txt: [], google: { owners: 403 } }).f)).toBe('search_forget_not_now');
    sqlite.exec("UPDATE site_search SET owner_error = 'search_not_ours' WHERE site = 'tryout-g1'");
    expect(await sc.forgetSearchOwner(db(), account, OWN, net({ txt: 'fail', google: { owners: 403 } }).f)).toBe('search_dns');
    expect(await row()).toMatchObject({ clientGoogle: 'x@gmail.example' });
    // Google still shows us its owners: we still verify it, whatever DNS says.
    expect(await sc.forgetSearchOwner(db(), account, OWN, net({ txt: [] }).f)).toBe('search_still_verified');
    expect(await sc.forgetSearchOwner(db(), account, OWN, net({ txt: [], google: { owners: 403 } }).f)).toBeNull();
    expect(await row()).toMatchObject({ clientGoogle: '', ownerHistory: 'x@gmail.example', verifiedAt: null });
    expect(await sc.searchHoldsDomain(db(), 'tryout-g1', 'www.candles.example')).toBe(false);
  });

  it('Check now never touches the owners’ error, and never brings back a verification Forget cleared meanwhile', async () => {
    await verified();
    sqlite.exec("UPDATE site_search SET owner_error = 'search_not_ours' WHERE site = 'tryout-g1'");
    const n = net({ txt: [TOKEN] });
    const forgetting = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).startsWith('https://cloudflare-dns.com/')) sqlite.exec("UPDATE site_search SET verified_at = NULL WHERE site = 'tryout-g1'");
      return (n.f as unknown as (i: string | URL | Request, x?: RequestInit) => Promise<Response>)(input, init);
    }) as unknown as typeof fetch;
    await sc.advanceSearch(db(), account, OWN, forgetting);
    expect(await row()).toMatchObject({ verifiedAt: null, ownerError: 'search_not_ours' });
  });

  it('an action on a row that moved before its claim says it changed, not that it is busy', async () => {
    await verified();
    const moving = {
      prepare: (sql: string) => {
        if (sql.startsWith('UPDATE site_search SET owner_busy_until = ? WHERE')) sqlite.exec("UPDATE site_search SET property = 'elsewhere.example' WHERE site = 'tryout-g1'");
        return d1(sqlite).prepare(sql);
      },
      batch: (stmts: unknown[]) => d1(sqlite).batch(stmts as never),
    } as unknown as D1Database;
    expect(await sc.setSearchOwner(moving, account, OWN, 'x@gmail.example', net().f)).toBe('search_changed');
  });

  it('Clear takes off every owner added since the first add, on its own domain; owners from before stay', async () => {
    await verified();
    const n = net({ owners: [EMAIL, 'before@example.com'] });
    expect(await sc.setSearchOwner(db(), account, OWN, 'a@gmail.example', n.f)).toBeNull();
    expect(await row()).toMatchObject({ ownerBaseline: [EMAIL.toLowerCase(), 'before@example.com'] });
    // The client, now an owner, adds a second account of their own.
    n.owners.list = [...n.owners.list, 'second@gmail.example'];
    // Changing the address doesn't move the baseline.
    expect(await sc.setSearchOwner(db(), account, OWN, 'b@gmail.example', n.f)).toBeNull();
    expect(await row()).toMatchObject({ ownerBaseline: [EMAIL.toLowerCase(), 'before@example.com'] });
    expect(await sc.setSearchOwner(db(), account, OWN, '', n.f)).toBeNull();
    expect(n.owners.list).toEqual([EMAIL, 'before@example.com']);
    expect(await row()).toMatchObject({ clientGoogle: '', ownerUnsure: '' });
  });

  it('on a lefthanddev.com address we own the zone: the baseline is only us, and Clear takes every other owner off', async () => {
    await sc.startSearch(db(), account, LHD, net().f);
    await sc.advanceSearch(db(), account, LHD, net({ txt: [TOKEN] }).f);
    // A former client (and their second account) still listed, from before a "Release anyway".
    const n = net({ owners: [EMAIL, 'former@gmail.example', 'former2@gmail.example'] });
    expect(await sc.setSearchOwner(db(), account, LHD, 'a@gmail.example', n.f)).toBeNull();
    expect(await row()).toMatchObject({ ownerBaseline: [EMAIL.toLowerCase()], clientWasOwner: false });
    n.owners.list = [...n.owners.list, 'second@gmail.example'];
    expect(await sc.setSearchOwner(db(), account, LHD, '', n.f)).toBeNull();
    expect(n.owners.list).toEqual([EMAIL]);
  });


  it('an address that was an owner before our first add is left on by Clear; one the client added is taken off', async () => {
    await verified();
    const n = net({ owners: [EMAIL, 'client@gmail.example'] });
    expect(await sc.setSearchOwner(db(), account, OWN, 'client@gmail.example', n.f)).toBeNull();
    expect(await row()).toMatchObject({ clientWasOwner: true });
    n.owners.list = [...n.owners.list, 'extra@gmail.example'];
    expect(await sc.setSearchOwner(db(), account, OWN, '', n.f)).toBeNull();
    expect(n.owners.list).toEqual([EMAIL, 'client@gmail.example']);
  });

  it('P2 (window): an older timed-out PUT still counts after a newer one lands; X stays unsure until a read after its time', async () => {
    await verified();
    const n = net();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    // Every owners PUT is held back (504 to us) until land(i); owners GETs after a held PUT fail until answer().
    const held: string[][] = [];
    let answering = false;
    const slow = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const owners = String(input).includes('/siteVerification/v1/webResource/');
      if (owners && init?.method === 'PUT') {
        held.push((JSON.parse(String(init.body)) as { owners: string[] }).owners);
        answering = false;
        return new Response('{}', { status: 504 });
      }
      if (owners && held.length && !answering) return new Response('{}', { status: 500 });
      return (n.f as unknown as (i: string | URL | Request, x?: RequestInit) => Promise<Response>)(input, init);
    }) as unknown as typeof fetch;
    const t0 = new Date('2026-12-13T10:00:00Z');
    expect(await sc.setSearchOwner(db(), account, OWN, 'x@gmail.example', slow, t0)).toBe('search_failed');
    answering = true;
    expect(await sc.setSearchOwner(db(), account, OWN, 'y@gmail.example', slow, new Date(t0.getTime() + 30_000))).toBe('search_failed');
    // Y lands; Check again at t+45 confirms Y and keeps X unsure (X's older PUT may still land).
    n.owners.list = held[1];
    answering = true;
    expect(await sc.recheckSearchOwner(db(), account, OWN, n.f, new Date(t0.getTime() + 45_000))).toBeNull();
    expect(await row()).toMatchObject({ clientGoogle: 'y@gmail.example', ownerAt: expect.any(String), ownerUnsure: 'x@gmail.example' });
    expect(await sc.searchHoldsDomain(db(), 'tryout-g1', 'www.candles.example')).toBe(true);
    // X's older full-list PUT lands; a Clear takes X (and Y) off.
    n.owners.list = held[0];
    expect(await sc.setSearchOwner(db(), account, OWN, '', n.f, new Date(t0.getTime() + 60_000))).toBeNull();
    expect(n.owners.list).toEqual([EMAIL]);
  });

  it('our PUT’s time is when it is sent, not when the action began', async () => {
    await verified();
    const n = net();
    let t = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => t);
    const slowGet = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).includes('/webResource/') && (init?.method ?? 'GET') === 'GET') t += 40_000;
      return (n.f as unknown as (i: string | URL | Request, x?: RequestInit) => Promise<Response>)(input, init);
    }) as unknown as typeof fetch;
    const at = new Date('2026-12-13T10:00:00Z');
    expect(await sc.setSearchOwner(db(), account, OWN, 'x@gmail.example', slowGet, at)).toBeNull();
    expect(await row()).toMatchObject({ ownerPutAt: '2026-12-13T10:00:40.000Z' });
  });

  it('a successful change counts as read after its own PUT, however long it took: nothing stays held', async () => {
    await verified();
    const n = net();
    let t = 5_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => (t += 7));
    expect(await sc.setSearchOwner(db(), account, OWN, 'x@gmail.example', n.f)).toBeNull();
    expect(await sc.setSearchOwner(db(), account, OWN, '', n.f)).toBeNull();
    const r = (await row())!;
    expect(r.ownerReadAt! >= r.ownerPutAt!).toBe(true);
    expect(await sc.searchHoldsDomain(db(), 'tryout-g1', 'www.candles.example')).toBe(false);
  });

  it('a successful PUT is recorded from Google’s answer when it lists the owners', async () => {
    await verified();
    const n = net();
    expect(await sc.setSearchOwner(db(), account, OWN, 'a@gmail.example', n.f)).toBeNull();
    // Google answers the Clear's PUT with a list that still has a@ (it didn't take it out): a@ stays unsure.
    const stubborn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).includes('/webResource/') && init?.method === 'PUT') return Response.json({ owners: [EMAIL, 'a@gmail.example'] });
      return (n.f as unknown as (i: string | URL | Request, x?: RequestInit) => Promise<Response>)(input, init);
    }) as unknown as typeof fetch;
    expect(await sc.setSearchOwner(db(), account, OWN, '', stubborn)).toBeNull();
    expect(await row()).toMatchObject({ clientGoogle: '', ownerUnsure: 'a@gmail.example' });
  });

  it('the checks run again under the lease: a verification cleared before the claim stops the add', async () => {
    await verified();
    const n = net();
    const late = {
      prepare: (sql: string) => {
        if (sql.startsWith('UPDATE site_search SET owner_busy_until = ? WHERE')) sqlite.exec("UPDATE site_search SET verified_at = NULL WHERE site = 'tryout-g1'");
        return d1(sqlite).prepare(sql);
      },
      batch: (stmts: unknown[]) => d1(sqlite).batch(stmts as never),
    } as unknown as D1Database;
    expect(await sc.setSearchOwner(late, account, OWN, 'x@gmail.example', n.f)).toBe('search_not_verified');
    expect(n.calls.some((c) => c.url.includes('/webResource/'))).toBe(false);
  });

  it('Release anyway: only with the confirm; the row goes, what was left is kept, the domain can go', async () => {
    await verified();
    expect(await sc.setSearchOwner(db(), account, OWN, 'a@gmail.example', net().f)).toBeNull();
    expect(await sc.releaseSearchAnyway(db(), null, OWN, false)).toBe('search_release_confirm');
    // Without a key, never for a site still open to search.
    expect(await sc.releaseSearchAnyway(db(), null, OWN, true)).toBe('search_release_not_now');
    expect(await row()).toMatchObject({ clientGoogle: 'a@gmail.example' });
    expect(await sc.releaseSearchAnyway(db(), null, { ...OWN, status: 'taken_down' }, true, fetch, new Date('2026-12-14T00:00:00Z'))).toBeNull();
    expect(await row()).toBeUndefined();
    expect(sqlite.prepare('SELECT site, property, left_behind, released_at FROM site_search_released').all()).toEqual([
      { site: 'tryout-g1', property: 'candles.example', left_behind: 'a@gmail.example', released_at: '2026-12-14T00:00:00.000Z' },
    ]);
    expect(await sc.searchHoldsDomain(db(), 'tryout-g1', 'www.candles.example')).toBe(false);
  });

  it('saving another address keeps owners the client added; only Clear takes them off', async () => {
    await verified();
    const n = net();
    expect(await sc.setSearchOwner(db(), account, OWN, 'a@gmail.example', n.f)).toBeNull();
    n.owners.list = [...n.owners.list, 'colleague@gmail.example'];
    expect(await sc.setSearchOwner(db(), account, OWN, 'b@gmail.example', n.f)).toBeNull();
    expect(n.owners.list).toEqual([EMAIL, 'colleague@gmail.example', 'b@gmail.example']);
  });

  it('the baseline is taken only at the first add, not by an earlier Check again or Clear', async () => {
    await verified();
    const n = net();
    sqlite.exec("UPDATE site_search SET owner_history = 'old@gmail.example' WHERE site = 'tryout-g1'");
    expect(await sc.recheckSearchOwner(db(), account, OWN, n.f)).toBeNull();
    expect(await row()).toMatchObject({ ownerBaseline: null });
    // An owner added by hand before our first add is in the baseline, so Clear leaves it.
    n.owners.list = [EMAIL, 'by-hand@example.com'];
    expect(await sc.setSearchOwner(db(), account, OWN, 'a@gmail.example', n.f)).toBeNull();
    expect(await sc.setSearchOwner(db(), account, OWN, '', n.f)).toBeNull();
    expect(n.owners.list).toEqual([EMAIL, 'by-hand@example.com']);
  });

  it('a Check again on a fresh row takes no baseline: an owner added by hand before the first add stays', async () => {
    await verified();
    const n = net();
    expect(await sc.recheckSearchOwner(db(), account, OWN, n.f)).toBeNull();
    expect(await row()).toMatchObject({ ownerBaseline: null });
    n.owners.list = [EMAIL, 'by-hand@example.com'];
    expect(await sc.setSearchOwner(db(), account, OWN, 'a@gmail.example', n.f)).toBeNull();
    expect(await sc.setSearchOwner(db(), account, OWN, '', n.f)).toBeNull();
    expect(n.owners.list).toEqual([EMAIL, 'by-hand@example.com']);
  });

  it('Forget is refused while our record is still in DNS, even if Google refuses us, and on any other Google answer', async () => {
    await verified();
    expect(await sc.setSearchOwner(db(), account, OWN, 'a@gmail.example', net().f)).toBeNull();
    sqlite.exec("UPDATE site_search SET owner_error = 'search_not_ours' WHERE site = 'tryout-g1'");
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await sc.forgetSearchOwner(db(), account, OWN, net({ txt: [TOKEN], google: { owners: 403 } }).f)).toBe('search_still_verified');
    expect(await sc.forgetSearchOwner(db(), account, OWN, net({ txt: [], google: { owners: 500 } }).f)).toBe('search_failed');
    expect(await row()).toMatchObject({ clientGoogle: 'a@gmail.example' });
  });

  it('B: an own domain given to another site after "Release anyway": what was left behind is never "before"', async () => {
    await verified();
    const n = net();
    expect(await sc.setSearchOwner(db(), account, OWN, 'former@gmail.example', n.f)).toBeNull();
    n.owners.list = [...n.owners.list, 'former2@gmail.example'];
    // Our key is now another account's: Google lists the owners without us.
    sqlite.exec("UPDATE site_search SET owner_error = 'search_not_ours' WHERE site = 'tryout-g1'");
    const other = net({ owners: ['former@gmail.example', 'former2@gmail.example'] });
    expect(await sc.releaseSearchAnyway(db(), account, OWN, true, other.f)).toBeNull();
    expect(sqlite.prepare('SELECT left_behind, owners_read FROM site_search_released').all()).toEqual([{ left_behind: 'former@gmail.example former2@gmail.example', owners_read: 1 }]);
    // A new site gets the domain; its first add reads Google with the former client still there.
    sqlite.prepare("INSERT INTO hosted_sites (site_key, client, status) VALUES ('tryout-g2', 'Next', 'trial')").run();
    const NEXT = { ...OWN, key: 'tryout-g2', url: 'https://tryout-g2.lefthanddev.com' };
    await sc.startSearch(db(), account, NEXT, net().f);
    await sc.advanceSearch(db(), account, NEXT, net({ txt: [TOKEN] }).f);
    const m = net({ owners: [EMAIL, 'former@gmail.example', 'former2@gmail.example'] });
    expect(await sc.setSearchOwner(db(), account, NEXT, 'new@gmail.example', m.f)).toBeNull();
    expect(await row('tryout-g2')).toMatchObject({ ownerBaseline: [EMAIL.toLowerCase()] });
    expect(await sc.setSearchOwner(db(), account, NEXT, '', m.f)).toBeNull();
    expect(m.owners.list).toEqual([EMAIL]);
  });

  it('E: no baseline is taken on a row that already has a client address or history', async () => {
    await verified();
    const n = net({ owners: [EMAIL, 'x@gmail.example', 'x2@gmail.example'] });
    sqlite.exec("UPDATE site_search SET client_google = 'x@gmail.example', owner_at = '2026-12-01' WHERE site = 'tryout-g1'");
    expect(await sc.recheckSearchOwner(db(), account, OWN, n.f)).toBeNull();
    expect(await row()).toMatchObject({ ownerBaseline: null, clientWasOwner: false });
    expect(await sc.setSearchOwner(db(), account, OWN, '', n.f)).toBeNull();
    expect(n.owners.list).not.toContain('x@gmail.example');
  });

  it('A: Release anyway is refused while Google can be asked for us', async () => {
    await verified();
    expect(await sc.setSearchOwner(db(), account, OWN, 'a@gmail.example', net().f)).toBeNull();
    expect(await sc.releaseSearchAnyway(db(), account, OWN, true, net().f)).toBe('search_release_not_now');
    sqlite.exec("UPDATE site_search SET owner_error = 'search_not_ours' WHERE site = 'tryout-g1'");
    // Google shows us its owners after all: Clear is the way.
    expect(await sc.releaseSearchAnyway(db(), account, OWN, true, net().f)).toBe('search_still_verified');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await sc.releaseSearchAnyway(db(), account, OWN, true, net({ google: { owners: 500 } }).f)).toBe('search_failed');
    expect(await row()).toMatchObject({ clientGoogle: 'a@gmail.example' });
    expect(await sc.releaseSearchAnyway(db(), account, OWN, true, net({ google: { owners: 403 } }).f)).toBeNull();
    expect(await row()).toBeUndefined();
  });

  it('F: Release anyway writes its record and drops the row together, or neither', async () => {
    await verified();
    expect(await sc.setSearchOwner(db(), account, OWN, 'a@gmail.example', net().f)).toBeNull();
    const failing = {
      prepare: (sql: string) => (sql.startsWith('DELETE FROM site_search WHERE') ? d1(sqlite).prepare('DELETE FROM no_such_table') : d1(sqlite).prepare(sql)),
      batch: (stmts: unknown[]) => d1(sqlite).batch(stmts as never),
    } as unknown as D1Database;
    await expect(sc.releaseSearchAnyway(failing, null, { ...OWN, status: 'taken_down' }, true)).rejects.toThrow();
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM site_search_released').all()).toEqual([{ n: 0 }]);
    expect(await row()).toMatchObject({ clientGoogle: 'a@gmail.example' });
  });

  it('release records are kept two years', async () => {
    sqlite.prepare("INSERT INTO site_search_released (site, property, left_behind, released_at) VALUES ('a', 'p', 'x', '2024-12-01T00:00:00.000Z'), ('b', 'p', 'y', '2025-12-20T00:00:00.000Z')").run();
    expect(await sc.purgeSearchReleased(db(), new Date('2026-12-13T00:00:00Z'))).toBe(1);
    expect(sqlite.prepare('SELECT site FROM site_search_released').all()).toEqual([{ site: 'b' }]);
  });

  it('C: Google refuses (400) to drop an owner the client added: ours come off in the same Clear, it is reported as stuck and tried again', async () => {
    await verified();
    const n = net();
    expect(await sc.setSearchOwner(db(), account, OWN, 'a@gmail.example', n.f)).toBeNull();
    n.owners.list = [...n.owners.list, 'self-verified@gmail.example'];
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const refusing = vi.fn(async (input: string | URL | Request, init?: RequestInit) =>
      String(input).includes('/webResource/') && init?.method === 'PUT' && !(JSON.parse(String(init.body)) as { owners: string[] }).owners.includes('self-verified@gmail.example')
        ? new Response('{}', { status: 400 })
        : (n.f as unknown as (i: string | URL | Request, x?: RequestInit) => Promise<Response>)(input, init)
    ) as unknown as typeof fetch;
    // One Clear: Google refuses the change with it (400), so the change goes again without it; ours comes off.
    expect(await sc.setSearchOwner(db(), account, OWN, '', refusing)).toBeNull();
    expect(n.owners.list).toEqual([EMAIL, 'self-verified@gmail.example']);
    expect(await row()).toMatchObject({ clientGoogle: '', ownerUnsure: '', ownerStuck: 'self-verified@gmail.example' });
    expect(await sc.searchHoldsDomain(db(), 'tryout-g1', 'www.candles.example')).toBe(false);
    // Tried again on the next Clear: when Google lets it go, it is no longer stuck.
    expect(await sc.setSearchOwner(db(), account, OWN, '', n.f)).toBeNull();
    expect(n.owners.list).toEqual([EMAIL]);
    expect(await row()).toMatchObject({ ownerStuck: '' });
    n.owners.list = [EMAIL, 'self-verified@gmail.example'];
    sqlite.exec("UPDATE site_search SET owner_stuck = 'self-verified@gmail.example' WHERE site = 'tryout-g1'");
    const html = renderToStaticMarkup(<SearchPanel siteKey="tryout-g1" name="Tryout Candles" view={{ row: (await row())!, property: 'candles.example', open: true, ready: true }} error={null} />);
    expect(html).toContain('Google keeps self-verified@gmail.example as an owner of candles.example');
  });

  it('C2: Google answers 200 but keeps an owner the client added: stuck at once, nothing held', async () => {
    await verified();
    const n = net();
    expect(await sc.setSearchOwner(db(), account, OWN, 'a@gmail.example', n.f)).toBeNull();
    n.owners.list = [...n.owners.list, 'self-verified@gmail.example'];
    const keeps = vi.fn(async (input: string | URL | Request, init?: RequestInit) =>
      String(input).includes('/webResource/') && init?.method === 'PUT' ? Response.json({ owners: [EMAIL, 'self-verified@gmail.example'] }) : (n.f as unknown as (i: string | URL | Request, x?: RequestInit) => Promise<Response>)(input, init)
    ) as unknown as typeof fetch;
    expect(await sc.setSearchOwner(db(), account, OWN, '', keeps)).toBeNull();
    expect(await row()).toMatchObject({ clientGoogle: '', ownerUnsure: '', ownerStuck: 'self-verified@gmail.example' });
    expect(await sc.searchHoldsDomain(db(), 'tryout-g1', 'www.candles.example')).toBe(false);
  });

  it('D: Google stores a Gmail address another way: the board records Google’s form, so Clear takes it off', async () => {
    await verified();
    const n = net();
    const normalising = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).includes('/webResource/') && init?.method === 'PUT') {
        const owners = (JSON.parse(String(init.body)) as { owners: string[] }).owners.map((o) => (o === 'first.last@googlemail.com' ? 'firstlast@gmail.com' : o));
        n.owners.list = owners;
        return Response.json({ owners });
      }
      return (n.f as unknown as (i: string | URL | Request, x?: RequestInit) => Promise<Response>)(input, init);
    }) as unknown as typeof fetch;
    expect(await sc.setSearchOwner(db(), account, OWN, 'first.last@googlemail.com', normalising)).toBeNull();
    expect(await row()).toMatchObject({ clientGoogle: 'firstlast@gmail.com', ownerAt: expect.any(String), ownerHistory: 'firstlast@gmail.com' });
    expect(await sc.setSearchOwner(db(), account, OWN, '', normalising)).toBeNull();
    expect(n.owners.list).toEqual([EMAIL]);
  });

  it('G: taking a site down runs the Clear for it (not a pause), and the daily job retries it', async () => {
    const { clearTakenDown } = await import('@/lib/search-takedown');
    await verified();
    const n = net();
    expect(await sc.setSearchOwner(db(), account, OWN, 'a@gmail.example', n.f)).toBeNull();
    setSiteKey('showcase');
    sqlite.prepare("INSERT OR REPLACE INTO hosted_sites (site_key, client, status) VALUES ('tryout-g1', 'Tryout Candles', 'paused')").run();
    expect(await clearTakenDown(db(), { GOOGLE_SEARCH_KEY: KEY_JSON }, undefined, n.f)).toEqual({ cleared: 0, failed: 0 });
    expect(n.owners.list).toContain('a@gmail.example');
    sqlite.exec("UPDATE hosted_sites SET status = 'taken_down' WHERE site_key = 'tryout-g1'");
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await clearTakenDown(db(), { GOOGLE_SEARCH_KEY: KEY_JSON }, undefined, net({ google: { owners: 503 } }).f)).toEqual({ cleared: 0, failed: 1 });
    expect(await clearTakenDown(db(), { GOOGLE_SEARCH_KEY: KEY_JSON }, undefined, n.f)).toEqual({ cleared: 1, failed: 0 });
    expect(n.owners.list).toEqual([EMAIL]);
    // Nothing held now: the next night asks nothing.
    expect(await clearTakenDown(db(), { GOOGLE_SEARCH_KEY: KEY_JSON }, undefined, n.f)).toEqual({ cleared: 0, failed: 0 });
    expect(await clearTakenDown(db(), {}, undefined, n.f)).toMatchObject({ reason: 'GOOGLE_SEARCH_KEY not set' });
  });

  it('NEW-1: the first add on a lefthanddev.com address takes former owners off at once', async () => {
    await sc.startSearch(db(), account, LHD, net().f);
    await sc.advanceSearch(db(), account, LHD, net({ txt: [TOKEN] }).f);
    const n = net({ owners: [EMAIL, 'former@gmail.example'] });
    expect(await sc.setSearchOwner(db(), account, LHD, 'new@gmail.example', n.f)).toBeNull();
    expect(n.owners.list).toEqual([EMAIL, 'new@gmail.example']);
  });

  it('NEW-1: on an own domain the first add takes off what an earlier release left behind, and keeps owners from before', async () => {
    await verified();
    sqlite.prepare("INSERT INTO site_search_released (site, property, left_behind, owners_read, released_at) VALUES ('tryout-old', 'candles.example', 'former@gmail.example', 1, '2026-12-01')").run();
    const n = net({ owners: [EMAIL, 'former@gmail.example', 'before@example.com'] });
    expect(await sc.setSearchOwner(db(), account, OWN, 'new@gmail.example', n.f)).toBeNull();
    expect(n.owners.list).toEqual([EMAIL, 'before@example.com', 'new@gmail.example']);
  });

  it('NEW-5: after a release that couldn’t read Google’s owners, the next first add keeps nobody but us', async () => {
    await verified();
    sqlite.prepare("INSERT INTO site_search_released (site, property, left_behind, owners_read, released_at) VALUES ('tryout-old', 'candles.example', 'former@gmail.example', 0, '2026-12-01')").run();
    const n = net({ owners: [EMAIL, 'former@gmail.example', 'unknown@gmail.example'] });
    expect(await sc.setSearchOwner(db(), account, OWN, 'new@gmail.example', n.f)).toBeNull();
    expect(n.owners.list).toEqual([EMAIL, 'new@gmail.example']);
    // And a release without a key records that it read nothing.
    expect(await sc.releaseSearchAnyway(db(), null, { ...OWN, status: 'taken_down' }, true)).toBeNull();
    expect(sqlite.prepare("SELECT owners_read FROM site_search_released WHERE site = 'tryout-g1'").all()).toEqual([{ owners_read: 0 }]);
  });

  it('NEW-2: a 403 (it can be a quota) never makes an owner stuck: it stays ours and the next Clear takes it off', async () => {
    await verified();
    const n = net();
    expect(await sc.setSearchOwner(db(), account, OWN, 'a@gmail.example', n.f)).toBeNull();
    n.owners.list = [...n.owners.list, 'second@gmail.example'];
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const quota = vi.fn(async (input: string | URL | Request, init?: RequestInit) =>
      String(input).includes('/webResource/') && init?.method === 'PUT' ? new Response('{}', { status: 403 }) : (n.f as unknown as (i: string | URL | Request, x?: RequestInit) => Promise<Response>)(input, init)
    ) as unknown as typeof fetch;
    expect(await sc.setSearchOwner(db(), account, OWN, '', quota)).toBe('search_refused');
    expect(await row()).toMatchObject({ ownerStuck: '' });
    expect(await sc.searchHoldsDomain(db(), 'tryout-g1', 'www.candles.example')).toBe(true);
    expect(await sc.setSearchOwner(db(), account, OWN, '', n.f)).toBeNull();
    expect(n.owners.list).toEqual([EMAIL]);
  });

  it('the nightly clean-up skips a taken-down site whose verification lapsed (Forget), instead of failing each night', async () => {
    const { clearTakenDown } = await import('@/lib/search-takedown');
    await verified();
    sqlite.exec("UPDATE site_search SET verified_at = NULL, owner_stuck = 'kept@gmail.example' WHERE site = 'tryout-g1'");
    sqlite.prepare("INSERT OR REPLACE INTO hosted_sites (site_key, client, status) VALUES ('tryout-g1', 'Tryout Candles', 'taken_down')").run();
    setSiteKey('showcase');
    const n = net();
    expect(await clearTakenDown(db(), { GOOGLE_SEARCH_KEY: KEY_JSON }, undefined, n.f)).toEqual({ cleared: 0, failed: 0 });
    expect(n.calls).toHaveLength(0);
  });

  it('NEW-2: a taken-down site’s stuck owners are tried again each night', async () => {
    const { clearTakenDown } = await import('@/lib/search-takedown');
    await verified();
    const n = net();
    expect(await sc.setSearchOwner(db(), account, OWN, 'a@gmail.example', n.f)).toBeNull();
    expect(await sc.setSearchOwner(db(), account, OWN, '', n.f)).toBeNull();
    n.owners.list = [EMAIL, 'kept@gmail.example'];
    sqlite.exec("UPDATE site_search SET owner_stuck = 'kept@gmail.example' WHERE site = 'tryout-g1'");
    sqlite.prepare("INSERT OR REPLACE INTO hosted_sites (site_key, client, status) VALUES ('tryout-g1', 'Tryout Candles', 'taken_down')").run();
    setSiteKey('showcase');
    expect(await clearTakenDown(db(), { GOOGLE_SEARCH_KEY: KEY_JSON }, undefined, n.f)).toEqual({ cleared: 1, failed: 0 });
    expect(n.owners.list).toEqual([EMAIL]);
    expect(await row()).toMatchObject({ ownerStuck: '' });
  });

  it('a Clear with only owners Google kept (nothing else recorded) still asks Google, and takes them off when it can', async () => {
    await sc.startSearch(db(), account, LHD, net().f);
    await sc.advanceSearch(db(), account, LHD, net({ txt: [TOKEN] }).f);
    sqlite.exec("UPDATE site_search SET owner_stuck = 'kept@gmail.example' WHERE site = 'tryout-g1'");
    const n = net({ owners: [EMAIL, 'kept@gmail.example'] });
    expect(await sc.setSearchOwner(db(), account, LHD, '', n.f)).toBeNull();
    expect(n.owners.list).toEqual([EMAIL]);
    expect(await row()).toMatchObject({ ownerStuck: '' });
  });

  it('both changes refused with a 400: the owners the client added weren’t the cause, so they stay ours (unsure, held), not stuck', async () => {
    await verified();
    const n = net();
    expect(await sc.setSearchOwner(db(), account, OWN, 'a@gmail.example', n.f)).toBeNull();
    n.owners.list = [...n.owners.list, 'self-verified@gmail.example'];
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const no = vi.fn(async (input: string | URL | Request, init?: RequestInit) =>
      String(input).includes('/webResource/') && init?.method === 'PUT' ? new Response('{}', { status: 400 }) : (n.f as unknown as (i: string | URL | Request, x?: RequestInit) => Promise<Response>)(input, init)
    ) as unknown as typeof fetch;
    expect(await sc.setSearchOwner(db(), account, OWN, '', no)).toBe('search_refused');
    expect(await row()).toMatchObject({ ownerStuck: '' });
    expect(sc.unsureOf((await row())!).sort()).toEqual(['a@gmail.example', 'self-verified@gmail.example']);
    expect(await sc.searchHoldsDomain(db(), 'tryout-g1', 'www.candles.example')).toBe(true);
    // Tried again: the next Clear takes both off.
    expect(await sc.setSearchOwner(db(), account, OWN, '', n.f)).toBeNull();
    expect(n.owners.list).toEqual([EMAIL]);
  });

  it('a typo refused by Google on a reused address leaves the former owner ours, so the right address replaces both', async () => {
    await sc.startSearch(db(), account, LHD, net().f);
    await sc.advanceSearch(db(), account, LHD, net({ txt: [TOKEN] }).f);
    const n = net({ owners: [EMAIL, 'former@gmail.example'] });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const refuseTypo = vi.fn(async (input: string | URL | Request, init?: RequestInit) =>
      String(input).includes('/webResource/') && init?.method === 'PUT' && String(init.body).includes('typo@gmial.example')
        ? new Response('{}', { status: 400 })
        : (n.f as unknown as (i: string | URL | Request, x?: RequestInit) => Promise<Response>)(input, init)
    ) as unknown as typeof fetch;
    expect(await sc.setSearchOwner(db(), account, LHD, 'typo@gmial.example', refuseTypo)).toBe('search_refused');
    expect(await row()).toMatchObject({ ownerStuck: '', ownerUnsure: 'former@gmail.example' });
    expect(await sc.setSearchOwner(db(), account, LHD, 'right@gmail.example', refuseTypo)).toBeNull();
    expect(n.owners.list).toEqual([EMAIL, 'right@gmail.example']);
  });

  it('a 403 never takes the fallback: the owner the client added isn’t made stuck by a passing refusal', async () => {
    await verified();
    const n = net();
    expect(await sc.setSearchOwner(db(), account, OWN, 'a@gmail.example', n.f)).toBeNull();
    n.owners.list = [...n.owners.list, 'second@gmail.example'];
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let first = true;
    const once = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (first && String(input).includes('/webResource/') && init?.method === 'PUT') {
        first = false;
        return new Response('{}', { status: 403 });
      }
      return (n.f as unknown as (i: string | URL | Request, x?: RequestInit) => Promise<Response>)(input, init);
    }) as unknown as typeof fetch;
    expect(await sc.setSearchOwner(db(), account, OWN, '', once)).toBe('search_refused');
    expect(await row()).toMatchObject({ ownerStuck: '' });
    expect(await sc.setSearchOwner(db(), account, OWN, '', n.f)).toBeNull();
    expect(n.owners.list).toEqual([EMAIL]);
  });

  it('NEW-3: owners Google kept are written down when the row is released or moved, never lost', async () => {
    await verified();
    const n = net();
    expect(await sc.setSearchOwner(db(), account, OWN, 'a@gmail.example', n.f)).toBeNull();
    expect(await sc.setSearchOwner(db(), account, OWN, '', n.f)).toBeNull();
    sqlite.exec("UPDATE site_search SET owner_stuck = 'kept@gmail.example' WHERE site = 'tryout-g1'");
    // A move to a new address.
    expect(await sc.startSearch(db(), account, { ...OWN, own: { hostname: 'www.newcandles.example', inUseAt: '2026-12-20' } }, net().f)).toBeNull();
    // With the addresses our account added (history), so a later site never counts them as "before".
    expect(sqlite.prepare('SELECT site, property, left_behind, owners_read FROM site_search_released').all()).toEqual([{ site: 'tryout-g1', property: 'candles.example', left_behind: 'kept@gmail.example a@gmail.example', owners_read: 1 }]);
    expect(await row()).toMatchObject({ property: 'newcandles.example', ownerStuck: '' });
    // A release.
    sqlite.exec("UPDATE site_search SET owner_stuck = 'kept2@gmail.example' WHERE site = 'tryout-g1'");
    expect(await sc.releaseSearch(db(), 'tryout-g1', 'www.newcandles.example')).toBe(true);
    expect(sqlite.prepare("SELECT left_behind FROM site_search_released WHERE property = 'newcandles.example'").all()).toEqual([{ left_behind: 'kept2@gmail.example' }]);
  });

  it('the nightly clean-up runs after the lapse check, in the same chain', () => {
    const w = readFileSync(path.join(process.cwd(), 'custom-worker.js'), 'utf8');
    expect(w).toMatch(/runLapseCheck\(env\.DB\)[\s\S]{0,600}\.then\(\(\) => dailySearchCleanup\(env\.DB, env\)\)/);
    expect(w.match(/dailySearchCleanup\(/g)).toHaveLength(1);
  });

  it('a refusal stamped on the card never lands on a row saved since', async () => {
    await verified();
    const bump = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).includes('/webResource/')) {
        sqlite.exec("UPDATE site_search SET owner_version = owner_version + 1 WHERE site = 'tryout-g1'");
        return new Response('{}', { status: 400 });
      }
      return (net().f as unknown as (i: string | URL | Request, x?: RequestInit) => Promise<Response>)(input, init);
    }) as unknown as typeof fetch;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await sc.setSearchOwner(db(), account, OWN, 'x@gmail.example', bump)).toBe('search_refused');
    expect(await row()).toMatchObject({ error: '', ownerError: '' });
  });

  it('too many requests (429) is a hiccup to try again, not Google saying no', async () => {
    await verified();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await sc.setSearchOwner(db(), account, OWN, 'x@gmail.example', net({ google: { owners: 429 } }).f)).toBe('search_failed');
  });

  it('every owners save goes up one version; a move resets the owners and goes up too', async () => {
    await verified();
    expect(await row()).toMatchObject({ ownerVersion: 0 });
    expect(await sc.setSearchOwner(db(), account, OWN, 'a@gmail.example', net().f)).toBeNull();
    // The intent and the final save.
    expect(await row()).toMatchObject({ ownerVersion: 2 });
    expect(await sc.setSearchOwner(db(), account, OWN, '', net().f)).toBeNull();
    const v = (await row())!.ownerVersion;
    await sc.startSearch(db(), account, { ...OWN, own: { hostname: 'www.newcandles.example', inUseAt: '2026-12-20' } }, net().f);
    expect(await row()).toMatchObject({ property: 'newcandles.example', ownerVersion: v + 1 });
  });

  describe('our verification lapsed (the client left and took the record out)', () => {
    const owned = async () => {
      await verified();
      const n = net();
      expect(await sc.setSearchOwner(db(), account, OWN, 'a@gmail.example', n.f)).toBeNull();
      vi.spyOn(console, 'error').mockImplementation(() => {});
      return n;
    };
    for (const how of ['403', '404', 'without us'] as const) {
      it(`Google ${how === 'without us' ? 'lists the owners without us' : `answers ${how}`}: with the TXT gone, Clear forgets the address; with it still there, nothing changes`, async () => {
        const n = await owned();
        const refusal = (txt: string[] | 'fail') => {
          const m = net({ txt, owners: how === 'without us' ? ['a@gmail.example', 'someone@example.com'] : undefined, google: how === 'without us' ? {} : { owners: Number(how) } });
          return m;
        };
        // Still in DNS: a key or scope refusal, not a lapse. The record stays, and the card offers Forget.
        let m = refusal([TOKEN]);
        expect(await sc.setSearchOwner(db(), account, OWN, '', m.f)).toBe('search_not_ours');
        expect(await row()).toMatchObject({ ownerError: 'search_not_ours' });
        expect(await row()).toMatchObject({ clientGoogle: 'a@gmail.example', verifiedAt: expect.any(String) });
        expect(m.calls.some((c) => c.method === 'PUT')).toBe(false);
        // DNS can't be asked: the same.
        m = refusal('fail');
        expect(await sc.setSearchOwner(db(), account, OWN, '', m.f)).not.toBeNull();
        expect(await row()).toMatchObject({ clientGoogle: 'a@gmail.example' });
        // Gone from DNS: forgotten, no longer verified, nothing sent to Google.
        m = refusal([]);
        expect(await sc.setSearchOwner(db(), account, OWN, '', m.f)).toBeNull();
        expect(await row()).toMatchObject({ clientGoogle: '', ownerUnsure: '', ownerAt: null, verifiedAt: null });
        expect(m.calls.some((c) => c.method === 'PUT')).toBe(false);
        // Nothing holds the property any more: the domain can go, and a new address can start.
        expect(await sc.searchHoldsDomain(db(), 'tryout-g1', 'www.candles.example')).toBe(false);
        void n;
      });
    }

    it('a 5xx from Google is a hiccup, never a lapse, even with the TXT gone', async () => {
      await owned();
      expect(await sc.setSearchOwner(db(), account, OWN, '', net({ txt: [], google: { owners: 503 } }).f)).toBe('search_failed');
      expect(await row()).toMatchObject({ clientGoogle: 'a@gmail.example', verifiedAt: expect.any(String) });
    });

    it('Forget keeps a row with no client address as it is, and loses a race like every owners save', async () => {
      await verified();
      expect(await sc.forgetSearchOwner(db(), account, OWN)).toBeNull();
      expect(await row()).toMatchObject({ verifiedAt: expect.any(String), ownerVersion: 0 });
      expect(await sc.setSearchOwner(db(), account, OWN, 'a@gmail.example', net().f)).toBeNull();
      // Another owners save lands between Forget's read and its write: Forget changes nothing.
      const racing = {
        prepare: (sql: string) => {
          if (sql.includes("client_google = '', owner_at = NULL")) sqlite.exec("UPDATE site_search SET client_google = 'b@gmail.example', owner_version = owner_version + 1 WHERE site = 'tryout-g1'");
          return d1(sqlite).prepare(sql);
        },
        batch: (stmts: unknown[]) => d1(sqlite).batch(stmts as never),
      } as unknown as D1Database;
      sqlite.exec("UPDATE site_search SET owner_error = 'search_not_ours' WHERE site = 'tryout-g1'");
      expect(await sc.forgetSearchOwner(racing, account, OWN, net({ txt: [], google: { owners: 403 } }).f)).toBe('search_changed');
      expect(await row()).toMatchObject({ clientGoogle: 'b@gmail.example', verifiedAt: expect.any(String) });
    });

    it('adding never forgets: a refusal while saving an address keeps the record whatever DNS says', async () => {
      await owned();
      expect(await sc.setSearchOwner(db(), account, OWN, 'b@gmail.example', net({ txt: [], google: { owners: 403 } }).f)).toBe('search_not_ours');
      expect(await row()).toMatchObject({ clientGoogle: 'a@gmail.example', verifiedAt: expect.any(String) });
    });
  });

  it('Google’s own spelling of the other owners goes back as it was', async () => {
    await verified();
    const n = net({ owners: [EMAIL, 'Owner-By-Hand@Example.com'] });
    expect(await sc.setSearchOwner(db(), account, OWN, 'client@gmail.example', n.f)).toBeNull();
    expect(JSON.parse(n.calls.find((c) => c.method === 'PUT')!.body).owners).toEqual([EMAIL, 'Owner-By-Hand@Example.com', 'client@gmail.example']);
  });

  it('needs a key, a domain and a verified site, and a real address', async () => {
    const n = net();
    expect(await sc.setSearchOwner(db(), null, OWN, 'client@gmail.example', n.f)).toBe('search_off');
    expect(await sc.setSearchOwner(db(), account, { ...LHD, url: 'https://x-staging.your-account.workers.dev' }, 'client@gmail.example', n.f)).toBe('search_no_domain');
    expect(await sc.setSearchOwner(db(), account, OWN, 'client@gmail.example', n.f)).toBe('search_not_verified');
    await sc.startSearch(db(), account, OWN, net().f);
    expect(await sc.setSearchOwner(db(), account, OWN, 'client@gmail.example', n.f)).toBe('search_not_verified');
    await sc.advanceSearch(db(), account, OWN, net({ txt: [TOKEN] }).f);
    for (const bad of ['not an address', 'a@b', 'two@x.example three@y.example']) expect(await sc.setSearchOwner(db(), account, OWN, bad, n.f), bad).toBe('search_bad_google');
    expect(n.calls).toHaveLength(0);
  });

  it('adds only the client’s address to this domain’s owners, keeping the others; changing or clearing takes the old one out', async () => {
    await verified();
    // The TXT still in DNS: a list without us is not our verification lapsing.
    const n = net({ owners: [EMAIL, 'owner-by-hand@example.com'], txt: [TOKEN] });
    expect(await sc.setSearchOwner(db(), account, OWN, ' Client@Gmail.example ', n.f, new Date('2026-12-14T10:00:00Z'))).toBeNull();
    expect(n.google().map((c) => c.method)).toEqual(['GET', 'PUT']);
    const put = JSON.parse(n.google()[1].body);
    expect(put).toEqual({ site: { type: 'INET_DOMAIN', identifier: 'candles.example' }, owners: [EMAIL, 'owner-by-hand@example.com', 'client@gmail.example'] });
    expect(await row()).toMatchObject({ clientGoogle: 'client@gmail.example', ownerAt: '2026-12-14T10:00:00.000Z', resourceId: 'dns://candles.example', error: '' });
    ownersOnly(n.calls, 'candles.example');
    // The same address again asks Google nothing.
    const same = net();
    expect(await sc.setSearchOwner(db(), account, OWN, 'client@gmail.example', same.f)).toBeNull();
    expect(same.calls).toHaveLength(0);
    // Another address: the old one out, the new one in.
    expect(await sc.setSearchOwner(db(), account, OWN, 'new@gmail.example', n.f)).toBeNull();
    expect(n.owners.list).toEqual([EMAIL, 'owner-by-hand@example.com', 'new@gmail.example']);
    // A list without our own account is never written back (it could drop owners): nothing changes.
    n.owners.list = ['owner-by-hand@example.com', 'new@gmail.example'];
    const puts = () => n.calls.filter((c) => c.method === 'PUT' && c.url.includes('/webResource/')).length;
    const before = puts();
    expect(await sc.setSearchOwner(db(), account, OWN, '', n.f)).toBe('search_not_ours');
    expect(puts()).toBe(before);
    expect(await row()).toMatchObject({ clientGoogle: 'new@gmail.example' });
    // Cleared: out again.
    n.owners.list = [EMAIL, 'owner-by-hand@example.com', 'new@gmail.example'];
    expect(await sc.setSearchOwner(db(), account, OWN, '', n.f)).toBeNull();
    expect(n.owners.list).toEqual([EMAIL, 'owner-by-hand@example.com']);
    expect(await row()).toMatchObject({ clientGoogle: '', ownerAt: null });
    ownersOnly(n.calls, 'candles.example');
  });

  it('never writes back an owners list it can’t read', async () => {
    await verified();
    for (const body of [{}, { owners: 'all' }, { owners: [EMAIL, 7] }, { owners: ['someone@example.com'] }]) {
      const calls: Call[] = [];
      const f = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        calls.push({ method: init?.method ?? 'GET', url, body: typeof init?.body === 'string' ? init.body : '', auth: null });
        if (url === ga.GOOGLE_TOKEN_URL) return Response.json({ access_token: ACCESS, expires_in: 3600 });
        return Response.json(body);
      }) as unknown as typeof fetch;
      expect(await sc.setSearchOwner(db(), account, OWN, 'client@gmail.example', f), JSON.stringify(body)).toBe('owners' in body && Array.isArray(body.owners) && body.owners.every((o) => typeof o === 'string') ? 'search_not_ours' : 'search_owners_unread');
      expect(calls.some((c) => c.method === 'PUT'), JSON.stringify(body)).toBe(false);
    }
    expect(await row()).toMatchObject({ clientGoogle: '', ownerError: 'search_not_ours' });
  });

  it('an address that was already an owner is left there when cleared', async () => {
    await verified();
    const n = net({ owners: [EMAIL, 'client@gmail.example'] });
    expect(await sc.setSearchOwner(db(), account, OWN, 'client@gmail.example', n.f)).toBeNull();
    expect(await row()).toMatchObject({ clientGoogle: 'client@gmail.example', clientWasOwner: true });
    expect(await sc.setSearchOwner(db(), account, OWN, '', n.f)).toBeNull();
    expect(n.owners.list).toEqual([EMAIL, 'client@gmail.example']);
    expect(await row()).toMatchObject({ clientGoogle: '', clientWasOwner: false });
    // Changing to another address also leaves the one that was there before.
    expect(await sc.setSearchOwner(db(), account, OWN, 'client@gmail.example', n.f)).toBeNull();
    expect(await sc.setSearchOwner(db(), account, OWN, 'other@gmail.example', n.f)).toBeNull();
    expect(n.owners.list).toEqual([EMAIL, 'client@gmail.example', 'other@gmail.example']);
  });

  it('a site that isn’t open to search gets no new owner, but one can always be taken out', async () => {
    await verified();
    const n = net();
    expect(await sc.setSearchOwner(db(), account, OWN, 'client@gmail.example', n.f)).toBeNull();
    for (const status of ['paused', 'taken_down', 'preview']) expect(await sc.setSearchOwner(db(), account, { ...OWN, status }, 'other@gmail.example', n.f), status).toBe('search_closed');
    expect(await sc.setSearchOwner(db(), account, { ...OWN, status: 'paused' }, '', n.f)).toBeNull();
    expect(n.owners.list).toEqual([EMAIL]);
  });

  it('the site’s address can’t change while a client address is set on the old one', async () => {
    await verified();
    expect(await sc.setSearchOwner(db(), account, OWN, 'client@gmail.example', net().f)).toBeNull();
    const moved = { ...OWN, own: { hostname: 'www.newcandles.example', inUseAt: '2026-12-20' } };
    const n = net();
    expect(await sc.startSearch(db(), account, moved, n.f)).toBe('search_owner_first');
    expect(n.calls).toHaveLength(0);
    expect(await row()).toMatchObject({ property: 'candles.example', clientGoogle: 'client@gmail.example' });
    // Cleared on the old address first (the board is still at it), then the new one can start.
    expect(await sc.setSearchOwner(db(), account, OWN, '', net().f)).toBeNull();
    expect(await sc.startSearch(db(), account, moved, net().f)).toBeNull();
    expect(await row()).toMatchObject({ property: 'newcandles.example', clientGoogle: '' });
  });

  it('two sites never share a property', async () => {
    await verified();
    const other = { ...OWN, key: 'tryout-g2' };
    const n = net();
    expect(await sc.startSearch(db(), account, other, n.f)).toBe('search_taken');
    expect(n.calls).toHaveLength(0);
    expect(() => sqlite.exec("INSERT INTO site_search (site, property) VALUES ('tryout-g3', 'candles.example')")).toThrow(/UNIQUE/);
  });

  it('Check now never undoes an owners change made while it runs', async () => {
    await verified();
    // While Check now is asking DNS, the owner saves their Google address in another tab.
    const n = net({ txt: [TOKEN] });
    const racing = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).includes('dns-query')) sqlite.exec("UPDATE site_search SET client_google = 'client@gmail.example', owner_at = '2026-12-14' WHERE site = 'tryout-g1'");
      return (n.f as unknown as (i: string | URL | Request, x?: RequestInit) => Promise<Response>)(input, init);
    }) as unknown as typeof fetch;
    expect(await sc.advanceSearch(db(), account, OWN, racing)).toBeNull();
    expect(await row()).toMatchObject({ clientGoogle: 'client@gmail.example', ownerAt: '2026-12-14' });
  });

  it('removing the site’s domain releases its property, or waits while a client is an owner there', async () => {
    await verified();
    sqlite.prepare("INSERT INTO site_domains (site, hostname, cf_id, status, records_json, problem, verified_at, in_use_at) VALUES ('tryout-g1', 'www.candles.example', '', 'verified', '[]', '', '2026-12-01', '2026-12-02')").run();
    expect(await sc.setSearchOwner(db(), account, OWN, 'client@gmail.example', net().f)).toBeNull();
    expect(await sc.releaseSearch(db(), 'tryout-g1', 'www.candles.example')).toBe(false);
    expect(await row()).toMatchObject({ property: 'candles.example' });
    expect(await sc.setSearchOwner(db(), account, OWN, '', net().f)).toBeNull();
    expect(await sc.releaseSearch(db(), 'tryout-g1', 'www.candles.example')).toBe(true);
    expect(await row()).toBeUndefined();
    // Another site can have it now; a domain the row isn't for releases nothing.
    expect(await sc.releaseSearch(db(), 'tryout-g1', 'other.example')).toBe(true);
  });

  it('an address that was an owner before stays one, even after failed saves and a retry', async () => {
    await verified();
    const n = net({ owners: [EMAIL, 'client@gmail.example'] });
    sqlite.exec("CREATE TRIGGER no_owner BEFORE UPDATE OF client_google ON site_search WHEN NEW.client_google = 'client@gmail.example' BEGIN SELECT RAISE(ABORT, 'd1 down'); END");
    vi.spyOn(console, 'error').mockImplementation(() => {});
    // The board's save failed and nothing was sent (Google already had it): a plain failure.
    expect(await sc.setSearchOwner(db(), account, OWN, 'client@gmail.example', n.f)).toBe('search_failed');
    // Nothing pending: Google already listed it, so it isn't recorded as ours.
    expect(await row()).toMatchObject({ ownerUnsure: '' });
    sqlite.exec('DROP TRIGGER no_owner');
    expect(await sc.setSearchOwner(db(), account, OWN, 'client@gmail.example', n.f)).toBeNull();
    expect(await row()).toMatchObject({ clientWasOwner: true });
    expect(await sc.setSearchOwner(db(), account, OWN, '', n.f)).toBeNull();
    expect(n.owners.list).toEqual([EMAIL, 'client@gmail.example']);
  });

  it('our own service account can never be the client’s address, and is never taken out', async () => {
    await verified();
    const n = net();
    expect(await sc.setSearchOwner(db(), account, OWN, EMAIL.toUpperCase(), n.f)).toBe('search_bad_google');
    expect(n.calls).toHaveLength(0);
    // Even if a row somehow holds it, clearing keeps it in the owners.
    sqlite.exec(`UPDATE site_search SET client_google = '${EMAIL}', client_was_owner = 0 WHERE site = 'tryout-g1'`);
    expect(await sc.setSearchOwner(db(), account, OWN, '', n.f)).toBeNull();
    expect(n.owners.list).toEqual([EMAIL]);
    const puts = n.calls.filter((c) => c.method === 'PUT' && c.url.includes('/webResource/'));
    for (const c of puts) expect((JSON.parse(c.body) as { owners: string[] }).owners).toContain(EMAIL);
  });

  it('an unsure address holds the property like a set one: no move, no release', async () => {
    await verified();
    sqlite.exec("UPDATE site_search SET owner_unsure = 'client@gmail.example' WHERE site = 'tryout-g1'");
    const moved = { ...OWN, own: { hostname: 'www.newcandles.example', inUseAt: '2026-12-20' } };
    expect(await sc.startSearch(db(), account, moved, net().f)).toBe('search_owner_first');
    expect(await sc.searchHoldsDomain(db(), 'tryout-g1', 'www.candles.example')).toBe(true);
    expect(await sc.releaseSearch(db(), 'tryout-g1', 'www.candles.example')).toBe(false);
    expect(await row()).toMatchObject({ property: 'candles.example' });
  });

  it('a save that changes no row (the row went meanwhile) says it changed', async () => {
    await verified();
    const n = net();
    const vanishing = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const res = await (n.f as unknown as (i: string | URL | Request, x?: RequestInit) => Promise<Response>)(input, init);
      if (init?.method === 'PUT' && String(input).includes('/webResource/')) sqlite.exec("DELETE FROM site_search WHERE site = 'tryout-g1'");
      return res;
    }) as unknown as typeof fetch;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    // The row is gone: the board says it changed meanwhile (reload), not that Google's change is unrecorded.
    expect(await sc.setSearchOwner(db(), account, OWN, 'client@gmail.example', vanishing)).toBe('search_changed');
  });

  it('Google took it but the board’s save failed: the intent is kept, so a retry and Clear still know it is ours', async () => {
    await verified();
    sqlite.exec("CREATE TRIGGER no_confirm BEFORE UPDATE OF owner_at ON site_search WHEN NEW.owner_at IS NOT NULL BEGIN SELECT RAISE(ABORT, 'd1 down'); END");
    const n = net();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await sc.setSearchOwner(db(), account, OWN, 'client@gmail.example', n.f)).toBe('search_not_saved');
    expect(n.owners.list).toContain('client@gmail.example');
    expect(await row()).toMatchObject({ clientGoogle: 'client@gmail.example', clientWasOwner: false, ownerAt: null });
    sqlite.exec('DROP TRIGGER no_confirm');
    expect(await sc.setSearchOwner(db(), account, OWN, 'client@gmail.example', n.f)).toBeNull();
    expect(await row()).toMatchObject({ clientGoogle: 'client@gmail.example', clientWasOwner: false, ownerAt: expect.any(String) });
    expect(await sc.setSearchOwner(db(), account, OWN, '', n.f)).toBeNull();
    expect(n.owners.list).toEqual([EMAIL]);
  });

  it('the intent can’t be saved: nothing is sent to Google', async () => {
    await verified();
    sqlite.exec("CREATE TRIGGER no_owner BEFORE UPDATE OF client_google ON site_search WHEN NEW.client_google = 'client@gmail.example' BEGIN SELECT RAISE(ABORT, 'd1 down'); END");
    const n = net();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await sc.setSearchOwner(db(), account, OWN, 'client@gmail.example', n.f)).toBe('search_failed');
    expect(n.calls.some((c) => c.method === 'PUT')).toBe(false);
    expect(n.owners.list).toEqual([EMAIL]);
  });

  it('a PUT that timed out but Google answers the GET after it: what Google has is recorded', async () => {
    await verified();
    const n = net();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await sc.setSearchOwner(db(), account, OWN, 'client@gmail.example', lossy(n, 504, 200))).toBe('search_failed');
    expect(await row()).toMatchObject({ clientGoogle: 'client@gmail.example', ownerAt: expect.any(String), ownerUnsure: '' });
    // And Google that never got it: the address stays unconfirmed, for Check again.
    sqlite.exec("UPDATE site_search SET client_google = '', owner_at = NULL WHERE site = 'tryout-g1'");
    n.owners.list = [EMAIL];
    const refused = vi.fn(async (input: string | URL | Request, init?: RequestInit) =>
      init?.method === 'PUT' && String(input).includes('/webResource/') ? new Response('{}', { status: 503 }) : (n.f as unknown as (i: string | URL | Request, x?: RequestInit) => Promise<Response>)(input, init)
    ) as unknown as typeof fetch;
    expect(await sc.setSearchOwner(db(), account, OWN, 'client@gmail.example', refused)).toBe('search_failed');
    expect(await row()).toMatchObject({ clientGoogle: 'client@gmail.example', ownerAt: null, ownerUnsure: '' });
  });

  it('two addresses of ours left unsure are both kept, and Clear takes both off', async () => {
    await verified();
    const n = net();
    expect(await sc.setSearchOwner(db(), account, OWN, 'one@gmail.example', n.f)).toBeNull();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    // A move to two@ that Google takes but can't be confirmed, then a move to three@ that can't be either.
    expect(await sc.setSearchOwner(db(), account, OWN, 'two@gmail.example', lossy(n))).toBe('search_failed');
    expect(await row()).toMatchObject({ clientGoogle: 'two@gmail.example', ownerAt: null, ownerUnsure: 'one@gmail.example' });
    const stuck = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).includes('/webResource/') && init?.method === 'PUT') return new Response('{}', { status: 504 });
      if (String(input).includes('/webResource/') && n.calls.filter((c) => c.method === 'PUT').length > 2) return new Response('{}', { status: 500 });
      return (n.f as unknown as (i: string | URL | Request, x?: RequestInit) => Promise<Response>)(input, init);
    }) as unknown as typeof fetch;
    void stuck;
    expect(await sc.unsureOf(await row() as never)).toEqual(['one@gmail.example']);
    expect(await sc.setSearchOwner(db(), account, OWN, '', n.f)).toBeNull();
    expect(n.owners.list).toEqual([EMAIL]);
    // one@ isn't listed, but our last PUT may still land within its time: it stays unsure until a read after that.
    expect(await row()).toMatchObject({ clientGoogle: '', ownerAt: null, ownerUnsure: 'one@gmail.example' });
    expect(await sc.recheckSearchOwner(db(), account, OWN, n.f, new Date(Date.now() + 120_000))).toBeNull();
    expect(await row()).toMatchObject({ ownerUnsure: '' });
  });

  it('a refusal keeps what was there', async () => {
    await verified();
    expect(await sc.setSearchOwner(db(), account, OWN, 'client@gmail.example', net({ google: { owners: 400 } }).f)).toBe('search_refused');
    expect(await row()).toMatchObject({ clientGoogle: '', ownerAt: null, ownerError: 'search_refused' });
  });
});

describe('the board', () => {
  let cookie = '';
  const post = (body: Record<string, string>, headers: Record<string, string> = {}) =>
    route.POST(new Request(`${BOARD}/api/publish/owner/search`, { method: 'POST', headers: { origin: BOARD, 'content-type': 'application/x-www-form-urlencoded', cookie, ...headers }, body: new URLSearchParams(body) }));
  beforeEach(async () => {
    setSiteKey('showcase');
    vi.stubEnv('PUBLISH_OWNER_SESSION_SECRET', SESSION);
    vi.stubEnv('GOOGLE_SEARCH_KEY', KEY_JSON);
    cookie = (await owner.ownerSessionCookie({ email: 'owner@example.com', name: 'Owner' }, SESSION)).split(';')[0];
    sqlite.prepare("INSERT INTO hosted_sites (site_key, client, status) VALUES ('tryout-g1', 'Tryout Candles', 'trial')").run();
  });

  it('a provisioned site at workers.dev waits for its own domain; once in use, the owner gets the record and checks', async () => {
    const n = net({ txt: [TOKEN] });
    vi.stubGlobal('fetch', n.f);
    let res = await post({ site: 'tryout-g1', action: 'start' });
    expect(res.headers.get('location')).toContain('error=search_no_domain');
    expect(n.calls).toHaveLength(0);
    sqlite.prepare("INSERT INTO site_domains (site, hostname, cf_id, status, records_json, problem, verified_at, in_use_at) VALUES ('tryout-g1', 'www.candles.example', 'cf1', 'verified', '[]', '', '2026-12-01', '2026-12-02')").run();
    res = await post({ site: 'tryout-g1', action: 'start' });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`${BOARD}/admin?saved=tryout-g1&site=tryout-g1&did=search_start#site-tryout-g1`);
    expect(await row('tryout-g1')).toMatchObject({ property: 'candles.example', token: TOKEN });
    res = await post({ site: 'tryout-g1', action: 'check' });
    expect(res.headers.get('location')).toContain('did=search_check');
    expect(await row('tryout-g1')).toMatchObject({ sitemapAt: expect.any(String) });
    res = await post({ site: 'tryout-g1', action: 'owner', google: 'client@gmail.example' });
    expect(res.headers.get('location')).toContain('did=search_owner');
    expect(await row('tryout-g1')).toMatchObject({ clientGoogle: 'client@gmail.example' });
    expect((await post({ site: 'tryout-g1', action: 'owner', google: 'nope' })).headers.get('location')).toContain('error=search_bad_google');
    ownersOnly(n.calls, 'candles.example');
  });

  it('a client set on the lefthanddev host can still be cleared after the own domain comes into use, then the new one starts', async () => {
    sqlite.exec("INSERT OR REPLACE INTO hosted_sites (site_key, client, status) VALUES ('testcandles', 'Test Candle Co', 'customer')");
    const n = net({ txt: [TOKEN] });
    vi.stubGlobal('fetch', n.f);
    await post({ site: 'testcandles', action: 'start' });
    await post({ site: 'testcandles', action: 'check' });
    expect((await post({ site: 'testcandles', action: 'owner', google: 'client@gmail.example' })).headers.get('location')).toContain('did=search_owner');
    expect(await row('testcandles')).toMatchObject({ property: 'testcandles.lefthanddev.com', clientGoogle: 'client@gmail.example' });
    sqlite.prepare("INSERT INTO site_domains (site, hostname, cf_id, status, records_json, problem, verified_at, in_use_at) VALUES ('testcandles', 'www.candles.example', '', 'verified', '[]', '', '2026-12-01', '2026-12-02')").run();
    // The new address can't start while the old one has the client...
    expect((await post({ site: 'testcandles', action: 'start' })).headers.get('location')).toContain('error=search_owner_first');
    // ...and clearing works on the stored property, as the board sends it.
    const res = await post({ site: 'testcandles', action: 'owner', google: '' });
    expect(res.headers.get('location')).not.toContain('error=');
    expect(n.owners.list).toEqual([EMAIL]);
    ownersOnly(n.calls, 'testcandles.lefthanddev.com');
    expect((await post({ site: 'testcandles', action: 'start' })).headers.get('location')).not.toContain('error=');
    expect(await row('testcandles')).toMatchObject({ property: 'candles.example', clientGoogle: '', resourceId: '', ownerAt: null, clientWasOwner: false });
  });

  describe('the reviewer’s probes, through the route', () => {
    const own = () => sqlite.prepare("INSERT INTO site_domains (site, hostname, cf_id, status, records_json, problem, verified_at, in_use_at) VALUES ('tryout-g1', 'www.candles.example', '', 'verified', '[]', '', '2026-12-01', '2026-12-02')").run();
    const ready = async (n: ReturnType<typeof net>) => {
      own();
      vi.stubGlobal('fetch', n.f);
      await post({ site: 'tryout-g1', action: 'start' });
      await post({ site: 'tryout-g1', action: 'check' });
      vi.spyOn(console, 'error').mockImplementation(() => {});
    };
    const loc = async (body: Record<string, string>) => (await post(body)).headers.get('location') ?? '';

    it('P1: applied, then 504, and Google can’t be asked: unconfirmed; Clear takes it off', async () => {
      const n = net({ txt: [TOKEN] });
      await ready(n);
      vi.stubGlobal('fetch', lossy(n));
      expect(await loc({ site: 'tryout-g1', action: 'owner', google: 'x@gmail.example' })).toContain('error=search_failed');
      expect(n.owners.list).toContain('x@gmail.example');
      expect(await row()).toMatchObject({ clientGoogle: 'x@gmail.example', ownerAt: null });
      vi.stubGlobal('fetch', n.f);
      expect(await loc({ site: 'tryout-g1', action: 'owner', google: '' })).not.toContain('error=');
      expect(n.owners.list).toEqual([EMAIL]);
      expect(await row()).toMatchObject({ clientGoogle: '', ownerUnsure: '' });
    });

    it('P2: a timeout, then a different address: the first comes off, the second goes on', async () => {
      const n = net({ txt: [TOKEN] });
      await ready(n);
      vi.stubGlobal('fetch', lossy(n));
      await loc({ site: 'tryout-g1', action: 'owner', google: 'x@gmail.example' });
      vi.stubGlobal('fetch', n.f);
      expect(await loc({ site: 'tryout-g1', action: 'owner', google: 'y@gmail.example' })).not.toContain('error=');
      expect(n.owners.list).toEqual([EMAIL, 'y@gmail.example']);
      expect(await row()).toMatchObject({ clientGoogle: 'y@gmail.example', clientWasOwner: false, ownerUnsure: '' });
    });

    it('P3: a timeout, then the site’s address moves: the move waits; Clear on the old one works; then the new one starts', async () => {
      const n = net({ txt: [TOKEN] });
      await ready(n);
      vi.stubGlobal('fetch', lossy(n));
      await loc({ site: 'tryout-g1', action: 'owner', google: 'x@gmail.example' });
      vi.stubGlobal('fetch', n.f);
      sqlite.exec("UPDATE site_domains SET hostname = 'www.newcandles.example' WHERE site = 'tryout-g1'");
      expect(await loc({ site: 'tryout-g1', action: 'start' })).toContain('error=search_owner_first');
      expect(await loc({ site: 'tryout-g1', action: 'owner', google: '' })).not.toContain('error=');
      expect(n.owners.list).toEqual([EMAIL]);
      ownersOnly(n.calls, 'candles.example');
      expect(await loc({ site: 'tryout-g1', action: 'start' })).not.toContain('error=');
      expect(await row()).toMatchObject({ property: 'newcandles.example' });
    });

    it('P4: Clear never stops early while an address is unsure', async () => {
      const n = net({ txt: [TOKEN], owners: [EMAIL, 'x@gmail.example'] });
      await ready(n);
      sqlite.exec("UPDATE site_search SET client_google = '', owner_unsure = 'x@gmail.example' WHERE site = 'tryout-g1'");
      expect(await loc({ site: 'tryout-g1', action: 'owner', google: '' })).not.toContain('error=');
      expect(n.owners.list).toEqual([EMAIL]);
      expect(await row()).toMatchObject({ ownerUnsure: '' });
    });

    it('P5: Check again reads Google: confirms an address it has, adds one it doesn’t', async () => {
      const n = net({ txt: [TOKEN] });
      await ready(n);
      vi.stubGlobal('fetch', lossy(n));
      await loc({ site: 'tryout-g1', action: 'owner', google: 'x@gmail.example' });
      vi.stubGlobal('fetch', n.f);
      const puts = () => n.calls.filter((c) => c.method === 'PUT' && c.url.includes('/webResource/')).length;
      const before = puts();
      expect(await loc({ site: 'tryout-g1', action: 'recheck' })).toContain('did=search_recheck');
      expect(puts()).toBe(before);
      expect(await row()).toMatchObject({ clientGoogle: 'x@gmail.example', ownerAt: expect.any(String), clientWasOwner: false });
      // Unconfirmed and not at Google: Check again adds it.
      sqlite.exec("UPDATE site_search SET owner_at = NULL WHERE site = 'tryout-g1'");
      n.owners.list = [EMAIL];
      await loc({ site: 'tryout-g1', action: 'recheck' });
      expect(n.owners.list).toEqual([EMAIL, 'x@gmail.example']);
    });

    it('P6: Get the record never moves a site whose owners save landed meanwhile', async () => {
      const n = net({ txt: [TOKEN] });
      await ready(n);
      await loc({ site: 'tryout-g1', action: 'owner', google: 'x@gmail.example' });
      await loc({ site: 'tryout-g1', action: 'owner', google: '' });
      sqlite.exec("UPDATE site_domains SET hostname = 'www.newcandles.example' WHERE site = 'tryout-g1'");
      // The owners save lands between Start's read and its move.
      const racing = {
        prepare: (sql: string) => {
          if (sql.includes('UPDATE site_search SET property')) sqlite.exec("UPDATE site_search SET client_google = 'late@gmail.example' WHERE site = 'tryout-g1'");
          return d1(sqlite).prepare(sql);
        },
        batch: (stmts: unknown[]) => d1(sqlite).batch(stmts as never),
      } as unknown as D1Database;
      expect(await sc.startSearch(racing, account, { ...LHD, own: { hostname: 'www.newcandles.example', inUseAt: '2026-12-20' } }, n.f)).toBe('search_owner_first');
      expect(await row()).toMatchObject({ property: 'candles.example', clientGoogle: 'late@gmail.example' });
    });

    it('the panel shows an unsure or unconfirmed address, with Check again and Clear', () => {
      const html = renderToStaticMarkup(
        <SearchPanel
          siteKey="tryout-g1"
          name="Tryout Candles"
          view={{ row: { site: 'tryout-g1', property: 'candles.example', token: TOKEN, tokenAt: '2026-12-12', txtSeenAt: '2026-12-13', verifiedAt: '2026-12-13', addedAt: '2026-12-13', sitemapAt: '2026-12-13', error: '', checkedAt: null, resourceId: 'dns://candles.example', clientGoogle: 'y@gmail.example', ownerAt: null, clientWasOwner: false, ownerUnsure: 'x@gmail.example', ownerVersion: 0, ownerHistory: '', ownerError: '', ownerPutAt: null, ownerReadAt: null, ownerBaseline: null, ownerStuck: '' }, property: 'candles.example', open: true, ready: true }}
          error={null}
        />
      );
      expect(html).toContain('We couldn’t confirm a change at Google for y@gmail.example, x@gmail.example.');
      expect(html).toContain('(keeping y@gmail.example)');
      expect(html).toContain('value="recheck"');
      expect(html).toMatch(/<input type="hidden" name="google" value=""\/>[\s\S]*>Clear</);
      expect(html).not.toContain('✓ y@gmail.example added');
    });
  });

  it('the domain route refuses to remove a domain a client is still an owner of', async () => {
    const domainRoute = await import('@/app/api/publish/owner/domain/route');
    vi.stubEnv('CF_ZONE_ID', 'a'.repeat(32));
    vi.stubEnv('CF_CUSTOM_HOSTNAMES_TOKEN', 'made-up');
    vi.stubGlobal('fetch', net({ txt: [TOKEN] }).f);
    sqlite.prepare("INSERT INTO site_domains (site, hostname, cf_id, status, records_json, problem, verified_at, in_use_at) VALUES ('tryout-g1', 'www.candles.example', '', 'verified', '[]', '', '2026-12-01', '2026-12-02')").run();
    await post({ site: 'tryout-g1', action: 'start' });
    await post({ site: 'tryout-g1', action: 'check' });
    await post({ site: 'tryout-g1', action: 'owner', google: 'client@gmail.example' });
    const remove = () => domainRoute.POST(new Request(`${BOARD}/api/publish/owner/domain`, { method: 'POST', headers: { origin: BOARD, 'content-type': 'application/x-www-form-urlencoded', cookie }, body: new URLSearchParams({ site: 'tryout-g1', action: 'remove' }) }));
    expect((await remove()).headers.get('location')).toContain('error=domain_search_owner');
    // Cloudflare saying no to the removal keeps both the domain and its Search Console row.
    await post({ site: 'tryout-g1', action: 'owner', google: '' });
    sqlite.exec("UPDATE site_domains SET cf_id = 'cf-refusing' WHERE site = 'tryout-g1'");
    expect((await remove()).headers.get('location')).toContain('error=domain_removing');
    sqlite.exec("UPDATE site_domains SET withdrawn_at = '2026-01-01' WHERE site = 'tryout-g1'");
    expect((await remove()).headers.get('location')).toContain('error=domain_failed');
    expect(await row('tryout-g1')).toMatchObject({ property: 'candles.example' });
    sqlite.exec("UPDATE site_domains SET cf_id = '' WHERE site = 'tryout-g1'");
    await post({ site: 'tryout-g1', action: 'owner', google: 'client@gmail.example' });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM site_domains WHERE site = 'tryout-g1'").all()[0]).toEqual({ n: 1 });
    await post({ site: 'tryout-g1', action: 'owner', google: '' });
    expect((await remove()).headers.get('location')).not.toContain('error=');
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM site_domains WHERE site = 'tryout-g1'").all()[0]).toEqual({ n: 0 });
    expect(await row('tryout-g1')).toBeUndefined();
  });

  it('a client address that lands while Cloudflare takes the domain off keeps the row, and the board says so', async () => {
    const domainRoute = await import('@/app/api/publish/owner/domain/route');
    vi.stubEnv('CF_ZONE_ID', 'a'.repeat(32));
    vi.stubEnv('CF_CUSTOM_HOSTNAMES_TOKEN', 'made-up');
    const n = net({ txt: [TOKEN] });
    vi.stubGlobal('fetch', n.f);
    sqlite.prepare("INSERT INTO site_domains (site, hostname, cf_id, status, records_json, problem, verified_at, in_use_at) VALUES ('tryout-g1', 'www.candles.example', 'cf-race', 'verified', '[]', '', '2026-12-01', '2026-12-02')").run();
    await post({ site: 'tryout-g1', action: 'start' });
    await post({ site: 'tryout-g1', action: 'check' });
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith('/custom_hostnames/cf-race') && init?.method === 'DELETE') {
        sqlite.exec("UPDATE site_search SET client_google = 'late@gmail.example' WHERE site = 'tryout-g1'");
        return Response.json({ success: true, result: { id: 'cf-race' } });
      }
      return (n.f as unknown as (i: string | URL | Request, x?: RequestInit) => Promise<Response>)(input, init);
    }));
    const remove = () => domainRoute.POST(new Request(`${BOARD}/api/publish/owner/domain`, { method: 'POST', headers: { origin: BOARD, 'content-type': 'application/x-www-form-urlencoded', cookie }, body: new URLSearchParams({ site: 'tryout-g1', action: 'remove' }) }));
    expect((await remove()).headers.get('location')).toContain('error=domain_removing');
    sqlite.exec("UPDATE site_domains SET withdrawn_at = '2026-01-01' WHERE site = 'tryout-g1'");
    const res = await remove();
    expect(res.headers.get('location')).toContain('error=domain_search_left');
    expect(await row('tryout-g1')).toMatchObject({ property: 'candles.example', clientGoogle: 'late@gmail.example' });
    // The card offers Clear for it, on the old address.
    const html = renderToStaticMarkup(<SearchPanel siteKey="tryout-g1" name="Tryout Candles" view={{ row: (await row('tryout-g1'))!, property: 'tryout-g1.lefthanddev.com', open: true, ready: true }} error={null} />);
    expect(html).toContain('late@gmail.example is still an owner of candles.example at Google. Clear it before getting the record for the new address.');
    expect(html).toMatch(/<input type="hidden" name="action" value="owner"\/><input type="hidden" name="google" value=""\/><button[^>]*>Clear<\/button>/);
  });

  it('releases the Search Console property after withdrawal and Cloudflare removal', async () => {
    const domainRoute = await import('@/app/api/publish/owner/domain/route');
    vi.stubEnv('CF_ZONE_ID', 'a'.repeat(32));
    vi.stubEnv('CF_CUSTOM_HOSTNAMES_TOKEN', 'made-up');
    vi.stubGlobal('fetch', net({ txt: [TOKEN] }).f);
    sqlite.prepare("INSERT INTO site_domains (site, hostname, cf_id, status, records_json, problem, verified_at, in_use_at) VALUES ('tryout-g1', 'www.candles.example', 'cf-refusing', 'verified', '[]', '', '2026-12-01', '2026-12-02')").run();
    await post({ site: 'tryout-g1', action: 'start' });
    await post({ site: 'tryout-g1', action: 'check' });
    const remove = () => domainRoute.POST(new Request(`${BOARD}/api/publish/owner/domain`, { method: 'POST', headers: { origin: BOARD, 'content-type': 'application/x-www-form-urlencoded', cookie }, body: new URLSearchParams({ site: 'tryout-g1', action: 'remove' }) }));
    // Cloudflare saying no keeps both the domain and its Search Console row.
    expect((await remove()).headers.get('location')).toContain('error=domain_removing');
    sqlite.exec("UPDATE site_domains SET withdrawn_at = '2026-01-01' WHERE site = 'tryout-g1'");
    expect((await remove()).headers.get('location')).toContain('error=domain_failed');
    expect(await row('tryout-g1')).toMatchObject({ property: 'candles.example' });
    sqlite.exec("UPDATE site_domains SET cf_id = '' WHERE site = 'tryout-g1'");
    expect((await remove()).headers.get('location')).not.toContain('error=');
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM site_domains WHERE site = 'tryout-g1'").all()[0]).toEqual({ n: 0 });
    expect(await row('tryout-g1')).toBeUndefined();
    // Another site can have it now.
    sqlite.prepare("INSERT INTO hosted_sites (site_key, client, status) VALUES ('tryout-g2', 'Other', 'trial')").run();
    sqlite.prepare("INSERT INTO site_domains (site, hostname, cf_id, status, records_json, problem, verified_at, in_use_at) VALUES ('tryout-g2', 'candles.example', '', 'verified', '[]', '', '2026-12-01', '2026-12-02')").run();
    expect((await post({ site: 'tryout-g2', action: 'start' })).headers.get('location')).not.toContain('error=');
  });

  it('two sites never share a property, and a release takes only that domain’s row', async () => {
    const n = net({ txt: [TOKEN] });
    vi.stubGlobal('fetch', n.f);
    sqlite.prepare("INSERT INTO site_domains (site, hostname, cf_id, status, records_json, problem, verified_at, in_use_at) VALUES ('tryout-g1', 'www.candles.example', '', 'verified', '[]', '', '2026-12-01', '2026-12-02')").run();
    await post({ site: 'tryout-g1', action: 'start' });
    sqlite.prepare("INSERT INTO hosted_sites (site_key, client, status) VALUES ('tryout-g2', 'Other', 'trial')").run();
    sqlite.prepare("INSERT INTO site_domains (site, hostname, cf_id, status, records_json, problem, verified_at, in_use_at) VALUES ('tryout-g2', 'candles.example', '', 'verified', '[]', '', '2026-12-01', '2026-12-02')").run();
    const before = n.calls.length;
    expect((await post({ site: 'tryout-g2', action: 'start' })).headers.get('location')).toContain('error=search_taken');
    expect(n.calls.length).toBe(before);
    expect(() => sqlite.exec("INSERT INTO site_search (site, property) VALUES ('tryout-g3', 'candles.example')")).toThrow(/UNIQUE/);
    await sc.releaseSearch(db(), 'tryout-g1', 'other.example');
    expect(await row('tryout-g1')).toMatchObject({ property: 'candles.example' });
  });

  it('Get the record moves a site to its new address only from the row it read', async () => {
    const n = net({ txt: [TOKEN] });
    vi.stubGlobal('fetch', n.f);
    sqlite.prepare("INSERT INTO site_domains (site, hostname, cf_id, status, records_json, problem, verified_at, in_use_at) VALUES ('tryout-g1', 'www.candles.example', '', 'verified', '[]', '', '2026-12-01', '2026-12-02')").run();
    await post({ site: 'tryout-g1', action: 'start' });
    // The row moves to another property between Start's read and its move: the move changes nothing.
    const racing = {
      prepare: (sql: string) => {
        if (sql.includes('UPDATE site_search SET property')) sqlite.exec("UPDATE site_search SET property = 'elsewhere.example' WHERE site = 'tryout-g1'");
        return d1(sqlite).prepare(sql);
      },
      batch: (stmts: unknown[]) => d1(sqlite).batch(stmts as never),
    } as unknown as D1Database;
    expect(await sc.startSearch(racing, account, { ...LHD, own: { hostname: 'www.newcandles.example', inUseAt: '2026-12-20' } }, n.f)).toBe('search_failed');
    expect(await row('tryout-g1')).toMatchObject({ property: 'elsewhere.example' });
  });

  it('the board load’s cleanup keeps a row a client is, or may be, an owner on, even with the domain gone', async () => {
    sqlite.prepare("INSERT INTO site_search (site, property, token, verified_at, client_google, owner_at) VALUES ('tryout-g1', 'candles.example', ?, '2026-12-01', 'client@gmail.example', '2026-12-02')").run(TOKEN);
    sqlite.prepare("INSERT INTO hosted_sites (site_key, client, status) VALUES ('tryout-g2', 'Other', 'trial')").run();
    sqlite.prepare("INSERT INTO site_search (site, property, token, verified_at, owner_unsure) VALUES ('tryout-g2', 'pots.example', ?, '2026-12-01', 'maybe@gmail.example')").run(TOKEN);
    expect(await sc.releaseOrphans(db())).toBe(0);
    expect(await row('tryout-g1')).toMatchObject({ clientGoogle: 'client@gmail.example' });
    expect(await row('tryout-g2')).toMatchObject({ ownerUnsure: 'maybe@gmail.example' });
    // Cleared: the next cleanup releases it.
    sqlite.exec("UPDATE site_search SET client_google = '', owner_at = NULL WHERE site = 'tryout-g1'");
    expect(await sc.releaseOrphans(db())).toBe(1);
    expect(await row('tryout-g1')).toBeUndefined();
  });

  it('Start says taken only for the unique index; any other database failure is a plain failure', async () => {
    const n = net({ txt: [TOKEN] });
    vi.stubGlobal('fetch', n.f);
    const site = { ...LHD, own: { hostname: 'www.candles.example', inUseAt: '2026-12-20' } };
    // Another site takes the property between Start's read and its insert: the real unique index refuses.
    sqlite.prepare("INSERT INTO hosted_sites (site_key, client, status) VALUES ('tryout-g2', 'Other', 'trial')").run();
    const racing = {
      prepare: (sql: string) => {
        if (sql.startsWith('INSERT INTO site_search')) sqlite.exec("INSERT OR IGNORE INTO site_search (site, property) VALUES ('tryout-g2', 'candles.example')");
        return d1(sqlite).prepare(sql);
      },
      batch: (stmts: unknown[]) => d1(sqlite).batch(stmts as never),
    } as unknown as D1Database;
    expect(await sc.startSearch(racing, account, site, n.f)).toBe('search_taken');
    expect(await row('tryout-g1')).toBeUndefined();
    sqlite.exec("DELETE FROM site_search WHERE site = 'tryout-g2'");
    const broken = {
      prepare: (sql: string) => {
        if (sql.startsWith('INSERT INTO site_search')) throw new Error('D1_ERROR: Network connection lost.');
        return d1(sqlite).prepare(sql);
      },
      batch: (stmts: unknown[]) => d1(sqlite).batch(stmts as never),
    } as unknown as D1Database;
    expect(await sc.startSearch(broken, account, site, n.f)).toBe('search_failed');
    expect(n.google()).toHaveLength(0);
  });

  it('a release that fails after Cloudflare took the domain off is retried by releaseOrphans', async () => {
    vi.stubGlobal('fetch', net({ txt: [TOKEN] }).f);
    sqlite.prepare("INSERT INTO site_domains (site, hostname, cf_id, status, records_json, problem, verified_at, in_use_at) VALUES ('tryout-g1', 'www.candles.example', '', 'verified', '[]', '', '2026-12-01', '2026-12-02')").run();
    await post({ site: 'tryout-g1', action: 'start' });
    // While the domain is on the board (in use or not), its row stays.
    expect(await sc.releaseOrphans(db())).toBe(0);
    sqlite.exec("UPDATE site_domains SET in_use_at = NULL, status = 'pending' WHERE site = 'tryout-g1'");
    expect(await sc.releaseOrphans(db())).toBe(0);
    // A domains read that fails releases nothing (readDomains would have read it as no domains at all).
    const failing = {
      prepare: (sql: string) => {
        if (sql.includes('FROM site_domains')) throw new Error('D1_ERROR: Network connection lost.');
        return d1(sqlite).prepare(sql);
      },
      batch: (stmts: unknown[]) => d1(sqlite).batch(stmts as never),
    } as unknown as D1Database;
    await expect(sc.releaseOrphans(failing)).rejects.toThrow();
    expect(await row('tryout-g1')).toMatchObject({ property: 'candles.example' });
    sqlite.exec("DELETE FROM site_domains WHERE site = 'tryout-g1'");
    sqlite.prepare("INSERT INTO hosted_sites (site_key, client, status) VALUES ('tryout-g2', 'Other', 'trial')").run();
    sqlite.prepare("INSERT INTO site_search (site, property) VALUES ('tryout-g2', 'tryout-g2.lefthanddev.com')").run();
    expect(await sc.releaseOrphans(db())).toBe(1);
    expect(await row('tryout-g1')).toBeUndefined();
    expect(await row('tryout-g2')).toMatchObject({ property: 'tryout-g2.lefthanddev.com' });
    // A site whose domain is now another one: the old property's row goes too.
    sqlite.prepare("INSERT INTO site_search (site, property) VALUES ('tryout-g1', 'candles.example')").run();
    sqlite.prepare("INSERT INTO site_domains (site, hostname, cf_id, status, records_json, problem) VALUES ('tryout-g1', 'shop.newcandles.example', '', 'pending', '[]', '')").run();
    expect(await sc.releaseOrphans(db())).toBe(1);
    expect(await row('tryout-g1')).toBeUndefined();
  });

  it('needs the owner, the same origin, a known action and a site on the board; answers only on publiSH', async () => {
    vi.stubGlobal('fetch', net().f);
    expect((await post({ site: 'tryout-g1', action: 'start' }, { cookie: '' })).headers.get('location')).toContain('error=signed_out');
    expect((await post({ site: 'tryout-g1', action: 'start' }, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await post({ site: 'tryout-g1', action: 'owners' })).headers.get('location')).toContain('error=search_failed');
    expect((await post({ site: 'tryout-nope', action: 'start' })).headers.get('location')).toContain('error=search_failed');
    // A built-in site whose stage isn't the board's has no Own domain fold, so no Search Console either.
    const { SITES } = await import('@/lib/sites');
    const cfg = SITES as unknown as Record<string, { stageFromBoard?: true }>;
    const was = cfg.testcandles.stageFromBoard;
    delete cfg.testcandles.stageFromBoard;
    try {
      expect((await post({ site: 'testcandles', action: 'start' })).headers.get('location')).toContain('error=search_failed');
    } finally {
      if (was) cfg.testcandles.stageFromBoard = was;
    }
    vi.stubEnv('GOOGLE_SEARCH_KEY', '');
    sqlite.prepare("INSERT INTO site_domains (site, hostname, cf_id, status, records_json, problem, verified_at, in_use_at) VALUES ('tryout-g1', 'www.candles.example', 'cf1', 'verified', '[]', '', '2026-12-01', '2026-12-02')").run();
    expect((await post({ site: 'tryout-g1', action: 'start' })).headers.get('location')).toContain('error=search_off');
    setSiteKey('testcandles');
    expect((await post({ site: 'tryout-g1', action: 'start' })).status).toBe(404);
  });

  it('Forget (we no longer verify this): offered after Google refused a Clear, drops the addresses without asking Google', async () => {
    const n = net({ txt: [TOKEN] });
    vi.stubGlobal('fetch', n.f);
    sqlite.prepare("INSERT INTO site_domains (site, hostname, cf_id, status, records_json, problem, verified_at, in_use_at) VALUES ('tryout-g1', 'www.candles.example', '', 'verified', '[]', '', '2026-12-01', '2026-12-02')").run();
    await post({ site: 'tryout-g1', action: 'start' });
    await post({ site: 'tryout-g1', action: 'check' });
    await post({ site: 'tryout-g1', action: 'owner', google: 'a@gmail.example' });
    const view = async () => ({ row: (await row('tryout-g1'))!, property: 'candles.example', open: true, ready: true });
    const panel = async () => renderToStaticMarkup(<SearchPanel siteKey="tryout-g1" name="Tryout Candles" view={await view()} error={null} />);
    expect(await panel()).not.toContain('value="forget"');
    // Google refuses the Clear and DNS can't be asked.
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', net({ txt: 'fail', google: { owners: 403 } }).f);
    expect((await post({ site: 'tryout-g1', action: 'owner', google: '' })).headers.get('location')).toContain('error=search_not_ours');
    const html = await panel();
    expect(html).toContain('value="forget"');
    expect(html).toContain('Forget (we no longer verify this)');
    expect(html).toContain('We’ll stop tracking a@gmail.example here. If Google still lists them, they may stay an owner; they can remove themselves in Search Console.');
    // Our record still in their DNS: Forget is refused (we still verify it).
    vi.stubGlobal('fetch', net({ txt: [TOKEN] }).f);
    expect((await post({ site: 'tryout-g1', action: 'forget' })).headers.get('location')).toContain('error=search_still_verified');
    expect(await row('tryout-g1')).toMatchObject({ clientGoogle: 'a@gmail.example' });
    const quiet = net({ txt: [], google: { owners: 403 } });
    vi.stubGlobal('fetch', quiet.f);
    expect((await post({ site: 'tryout-g1', action: 'forget' })).headers.get('location')).toBe(`${BOARD}/admin?saved=tryout-g1&site=tryout-g1&did=search_forget#site-tryout-g1`);
    // One owners read under the lease (still refused), and nothing changed at Google.
    expect(quiet.google().filter((c) => c.method !== 'GET')).toHaveLength(0);
    expect(await row('tryout-g1')).toMatchObject({ clientGoogle: '', ownerUnsure: '', verifiedAt: null });
    expect(await panel()).not.toContain('value="forget"');
  });

  it('Release anyway is offered when Google can’t be asked for us, and the route needs the confirm', async () => {
    const base: import('@/lib/search-console').SiteSearch = { site: 'tryout-g1', property: 'candles.example', token: TOKEN, tokenAt: '2026-12-12', txtSeenAt: '2026-12-13', verifiedAt: '2026-12-13', addedAt: '2026-12-13', sitemapAt: '2026-12-13', error: '', checkedAt: null, resourceId: 'dns://candles.example', clientGoogle: 'a@gmail.example', ownerAt: '2026-12-14', clientWasOwner: false, ownerUnsure: '', ownerVersion: 2, ownerHistory: 'a@gmail.example', ownerError: '', ownerPutAt: null, ownerReadAt: null, ownerBaseline: null, ownerStuck: '' };
    const html = (ready: boolean, ownerError: '' | 'search_not_ours' = '', open = true) => renderToStaticMarkup(<SearchPanel siteKey="tryout-g1" name="Tryout Candles" view={{ row: { ...base, ownerError }, property: 'candles.example', open, ready }} error={null} />);
    expect(html(true)).not.toContain('value="release"');
    // Without a key: only once the site isn't open to search (even after search_not_ours: the server refuses it then).
    expect(html(false)).not.toContain('value="release"');
    expect(html(false, 'search_not_ours')).not.toContain('value="release"');
    for (const h of [html(false, '', false), html(true, 'search_not_ours')]) {
      expect(h).toContain('value="release"');
      expect(h).toContain('<input type="checkbox" required="" name="confirm" value="yes"/>');
      expect(h).toContain('Left behind at Google: a@gmail.example; the owners we added (a@gmail.example), and any users added in Search Console.');
    }
    sqlite.prepare("INSERT INTO site_domains (site, hostname, cf_id, status, records_json, problem, verified_at, in_use_at) VALUES ('tryout-g1', 'www.candles.example', '', 'verified', '[]', '', '2026-12-01', '2026-12-02')").run();
    sqlite.prepare("INSERT INTO site_search (site, property, token, verified_at, client_google) VALUES ('tryout-g1', 'candles.example', ?, '2026-12-01', 'a@gmail.example')").run(TOKEN);
    vi.stubEnv('GOOGLE_SEARCH_KEY', '');
    expect((await post({ site: 'tryout-g1', action: 'release' })).headers.get('location')).toContain('error=search_release_confirm');
    expect((await post({ site: 'tryout-g1', action: 'release', confirm: 'yes' })).headers.get('location')).toContain('error=search_release_not_now');
    sqlite.exec("UPDATE hosted_sites SET status = 'taken_down' WHERE site_key = 'tryout-g1'");
    expect((await post({ site: 'tryout-g1', action: 'release', confirm: 'yes' })).headers.get('location')).toContain('did=search_release');
    expect(await row('tryout-g1')).toBeUndefined();
  });

  it('a site no longer open to search with a client address still on it says so, with Clear', () => {
    const base: import('@/lib/search-console').SiteSearch = { site: 'tryout-g1', property: 'candles.example', token: TOKEN, tokenAt: '2026-12-12', txtSeenAt: '2026-12-13', verifiedAt: '2026-12-13', addedAt: '2026-12-13', sitemapAt: '2026-12-13', error: '', checkedAt: null, resourceId: 'dns://candles.example', clientGoogle: 'a@gmail.example', ownerAt: '2026-12-14', clientWasOwner: false, ownerUnsure: '', ownerVersion: 2, ownerHistory: '', ownerError: '', ownerPutAt: null, ownerReadAt: null, ownerBaseline: null, ownerStuck: '' };
    const html = (open: boolean) => renderToStaticMarkup(<SearchPanel siteKey="tryout-g1" name="Tryout Candles" view={{ row: base, property: 'candles.example', open, ready: true }} error={null} />);
    expect(html(false)).toContain('The site isn’t open to search now (paused, taken down or back to a preview), but a@gmail.example is still an owner of candles.example at Google through us. Clear it unless they should keep it (a taken-down site is cleared by itself, and tried again each night).');
    expect(html(false)).toMatch(/data-search-closed-owner[\s\S]*?>Clear<\/button>/);
    expect(html(true)).not.toContain('isn’t open to search now');
    expect(html(true)).toContain('with every other owner added since we first gave access (an address that was an owner before stays one). People they added as users in Search Console aren’t owners: we can’t see or remove those, so ask Tryout Candles to remove them before they leave.');
    // Confirmed, but the last change answered with an error: Check again is offered.
    const errored = renderToStaticMarkup(<SearchPanel siteKey="tryout-g1" name="Tryout Candles" view={{ row: { ...base, ownerError: 'search_failed' }, property: 'candles.example', open: true, ready: true }} error={null} />);
    expect(errored).toContain('Google answered the last change with an error.');
    expect(errored).toContain('value="recheck"');
    expect(html(true)).not.toContain('value="recheck"');
    // A closed site with an unconfirmed client address: no Check again (it would refuse), Clear stays.
    const closedUnconfirmed = renderToStaticMarkup(<SearchPanel siteKey="tryout-g1" name="Tryout Candles" view={{ row: { ...base, ownerAt: null }, property: 'candles.example', open: false, ready: true }} error={null} />);
    expect(closedUnconfirmed).not.toContain('value="recheck"');
    expect(closedUnconfirmed).toContain('>Clear</button>');
  });

  it('Take down on the board runs the Search Console Clear, and says so when it fails', async () => {
    const trialRoute = await import('@/app/api/publish/owner/trial/route');
    sqlite.exec("UPDATE hosted_sites SET status = 'customer' WHERE site_key = 'tryout-g1'");
    sqlite.prepare("INSERT INTO site_domains (site, hostname, cf_id, status, records_json, problem, verified_at, in_use_at) VALUES ('tryout-g1', 'www.candles.example', '', 'verified', '[]', '', '2026-12-01', '2026-12-02')").run();
    const n = net({ txt: [TOKEN] });
    vi.stubGlobal('fetch', n.f);
    await post({ site: 'tryout-g1', action: 'start' });
    await post({ site: 'tryout-g1', action: 'check' });
    await post({ site: 'tryout-g1', action: 'owner', google: 'a@gmail.example' });
    expect(n.owners.list).toContain('a@gmail.example');
    const down = () => trialRoute.POST(new Request(`${BOARD}/api/publish/owner/trial`, { method: 'POST', headers: { origin: BOARD, 'content-type': 'application/x-www-form-urlencoded', cookie }, body: new URLSearchParams({ site: 'tryout-g1', action: 'takedown' }) }));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', net({ google: { owners: 503 } }).f);
    expect((await down()).headers.get('location')).toContain('error=search_takedown');
    vi.stubGlobal('fetch', n.f);
    expect((await down()).headers.get('location')).not.toContain('error=');
    expect(n.owners.list).toEqual([EMAIL]);
  });

  it('is an owner POST past publiSH’s showcase gate', () => {
    expect(showcaseGate(new Request(`${BOARD}/api/publish/owner/search`, { method: 'POST' }))).toBeNull();
  });

  it('the panel: the button only when it can work; then the record to copy, found or not, and where it stands', () => {
    const html = (view: Parameters<typeof SearchPanel>[0]['view'], error: string | null = null) => renderToStaticMarkup(<SearchPanel siteKey="tryout-g1" name="Tryout Candles" view={view} error={error} />);
    const disabled = (h: string) => /<button[^>]*disabled=""[^>]*>Get the record/.test(h);
    expect(disabled(html({ row: null, property: null, open: true, ready: true }))).toBe(true);
    expect(html({ row: null, property: null, open: true, ready: true })).toContain('only at its workers.dev address');
    expect(disabled(html({ row: null, property: 'candles.example', open: false, ready: true }))).toBe(true);
    expect(disabled(html({ row: null, property: 'candles.example', open: true, ready: false }))).toBe(true);
    expect(html({ row: null, property: 'candles.example', open: true, ready: false })).toContain('Google connection has to be set up first');
    expect(disabled(html({ row: null, property: 'candles.example', open: true, ready: true }))).toBe(false);
    const base: import('@/lib/search-console').SiteSearch = { site: 'tryout-g1', property: 'candles.example', token: TOKEN, tokenAt: '2026-12-12', txtSeenAt: null, verifiedAt: null, addedAt: null, sitemapAt: null, error: '', checkedAt: null, resourceId: '', clientGoogle: '', ownerAt: null, clientWasOwner: false, ownerUnsure: '', ownerVersion: 0, ownerHistory: '', ownerError: '', ownerPutAt: null, ownerReadAt: null, ownerBaseline: null, ownerStuck: '' };
    const waiting = html({ row: { ...base, error: 'search_no_txt' }, property: 'candles.example', open: true, ready: true });
    expect(waiting).toContain(TOKEN);
    expect(waiting).toContain('Not found yet');
    expect(waiting).toContain('Ask Tryout Candles to add this record');
    expect(waiting).toContain('Google’s numbers for it come to Tryout Candles on Admin → Report (a site with its report key) and in the monthly report email (a live site with the report on): early on the 1st, final from the 5th.');
    expect(waiting).not.toContain('comes later');
    expect(waiting).toMatch(/<code>candles\.example<\/code> \(and its subdomains\)/);
    expect(waiting).toContain('If Tryout Candles leaves, they remove it from their DNS; that ends our access.');
    expect(html({ row: null, property: 'candles.example', open: true, ready: true })).toContain('this adds candles.example (and its subdomains) to Search Console');
    expect(waiting).toContain('Once the site is verified (Check now), add their Google address here');
    expect(waiting).not.toContain('name="google"');
    const done = html({ row: { ...base, txtSeenAt: '2026-12-13', verifiedAt: '2026-12-13', addedAt: '2026-12-13', sitemapAt: '2026-12-13' }, property: 'candles.example', open: true, ready: true });
    expect(done).toContain('✓ Found');
    expect(done).toContain('✓ In Search Console since');
    expect(done).toContain('Save their Google address here: it becomes a Google-verified owner of candles.example and its subdomains (Search Console and Google’s other tools for them, nothing above it).');
    expect(done).toContain('They add a Domain property for candles.example in Google Search Console: it is verified at once.');
    expect(done).toContain('name="google"');
    const owned = html({ row: { ...base, verifiedAt: '2026-12-13', clientGoogle: 'client@gmail.example', ownerAt: '2026-12-14' }, property: 'candles.example', open: true, ready: true });
    expect(owned).toContain('✓ client@gmail.example added');
    expect(owned).toContain('value="client@gmail.example"');
    expect(html({ row: { ...base, property: 'tryout-g1.lefthanddev.com' }, property: 'tryout-g1.lefthanddev.com', open: true, ready: true })).toContain('lefthanddev.com’s DNS on Cloudflare');
    // A stored record for an old address: get one for the new.
    const moved = html({ row: { ...base, property: 'tryout-g1.lefthanddev.com' }, property: 'candles.example', open: true, ready: true });
    expect(moved).toContain('now candles.example');
    expect(moved).not.toContain(TOKEN);
  });

  it('the terms say what we add under our account, how leaving ends it, and how to see it in their own Search Console', () => {
    const t = JSON.stringify(HOSTING_TERMS);
    expect(t).toContain('we add your site’s domain, with every subdomain under it, to Google Search Console under our own account (for a site at www.yourname.com, that is yourname.com), and send Google its sitemap, so Google finds your pages.');
    expect(t).toContain('Google’s numbers for it (clicks, how often it was shown, its top searches and pages) come in your monthly report email (for a live site, unless you switch it off) and on your Admin → Report, with the month’s final numbers from the 5th.');
    expect(t).not.toMatch(/coming soon|will come in your monthly report/);
    expect(t).toContain('a record in your domain’s DNS, which stays there while your site is with us. If you leave, remove the record from your DNS; that ends our access.');
    expect(t).toContain('To see your site in your own Search Console, give us your Google address: we make it a Google-verified owner of that same domain, with every subdomain under it (this covers Search Console and Google’s other tools for it), and when you add the domain in Search Console it is verified at once. Ask us and we take it off again, with every other owner added since we first gave you access, where Google lets us (any it keeps, we tell you to remove by hand). When we first give access, we also take off owners a previous site left on that address. People you added as users in Search Console aren’t owners: we can’t see or remove them, so remove them yourself before you leave. For a site on its own domain, removing the record from your DNS also ends it; for a lefthanddev.com address the record is in our DNS, and we take those owners off when we take the site down.');
    expect(t).not.toMatch(/coming later|invite you|add you as an owner/);
  });
});
