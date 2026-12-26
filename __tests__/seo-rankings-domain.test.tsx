// SEO tracking's rankings domain (owner decision 2026-12-13): a board-only override for the domain the rankings are
// checked for, for a site whose own address only forwards elsewhere. It is checked when saved (the site must really
// redirect there; the site's own domain in use is stored as none), used only by SEO tracking's domain (the job's targets list
// and the results route), and changes nothing else: custom domains, Search Console, the sites' addresses. Every site,
// domain and key here is made up.
import { createHash, createHmac } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));

const targets = await import('@/lib/seo-targets');
const sc = await import('@/lib/search-console');
const sn = await import('@/lib/search-numbers');
const marketing = await import('@/lib/marketing');
const domains = await import('@/lib/custom-domains');
const owner = await import('@/lib/publish-owner');
const { setSiteKey } = await import('@/lib/site');
const resultsRoute = await import('@/app/api/publish/seo-results/route');
const marketingRoute = await import('@/app/api/publish/owner/marketing/route');
const domainRoute = await import('@/app/api/publish/owner/domain/route');
const { default: MarketingBoard } = await import('@/components/owner/MarketingBoard');

const SITE = 'testcandles';
const SITE_URL = 'https://testcandles.lefthanddev.com';
const BOARD = 'https://publish.lefthanddev.com';
const SEO_MASTER = 'q'.repeat(40);
const REPORT_MASTER = 'r'.repeat(40);
const SESSION = 's'.repeat(48);
const db = () => d1(sqlite);
const month = new Date().toISOString().slice(0, 7);
const checkedAt = new Date(Date.now() - 60_000).toISOString().replace(/\.\d{3}Z$/, 'Z');

const tick = (seoDomain = '') =>
  sqlite.prepare("INSERT INTO marketing_clients (site_key, enabled, report_email, notes, seo, seo_competitor, seo_domain) VALUES (?, 1, '', '', 1, '', ?) ON CONFLICT(site_key) DO UPDATE SET seo = 1, seo_domain = excluded.seo_domain").run(SITE, seoDomain);
const ownDomain = (host: string, inUse = true) =>
  sqlite.prepare("INSERT OR REPLACE INTO site_domains (site, hostname, cf_id, status, records_json, problem, verified_at, in_use_at) VALUES (?, ?, 'cf', 'verified', '[]', '', '2026-12-01', ?)").run(SITE, host, inUse ? '2026-12-02' : null);
/** The site's own address answering with `status` and `location` (a redirect not followed). */
const answering = (status: number, location?: string) =>
  vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>(async () => new Response(null, { status, headers: location ? { location } : {} }));

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  setSiteKey('showcase');
  vi.stubEnv('PUBLISH_SEO_SECRET', SEO_MASTER);
  vi.stubEnv('PUBLISH_REPORT_SECRET', REPORT_MASTER);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  setSiteKey(undefined);
});

describe('the check before it is saved', () => {
  const at = (own: { hostname: string; inUseAt: string | null } | null = null) => ({ url: SITE_URL, own });

  it('takes the host the site’s own address redirects to, asking once without following it', async () => {
    const f = answering(302, 'https://lefthanddev.com/');
    expect(await targets.rankingsDomainFor(' LeftHandDev.com ', at(), f)).toEqual({ host: 'lefthanddev.com' });
    expect(f).toHaveBeenCalledTimes(1);
    expect(String(f.mock.calls[0][0])).toBe(`${SITE_URL}/`);
    expect(f.mock.calls[0][1]).toMatchObject({ method: 'GET', redirect: 'manual' });
    expect(await targets.rankingsDomainFor('https://lefthanddev.com/about', at(), answering(301, 'https://lefthanddev.com/x'))).toEqual({ host: 'lefthanddev.com' });
  });

  it('what the site is checked as anyway (its own domain in use, else its address) is stored as none, without asking', async () => {
    const f = answering(200);
    expect(await targets.rankingsDomainFor('candles.example', at({ hostname: 'www.candles.example', inUseAt: '2026-12-02' }), f)).toEqual({ host: '' });
    expect(await targets.rankingsDomainFor('www.candles.example', at({ hostname: 'www.candles.example', inUseAt: '2026-12-02' }), f)).toEqual({ host: '' });
    expect(await targets.rankingsDomainFor('testcandles.lefthanddev.com', at(), f)).toEqual({ host: '' });
    expect(f).not.toHaveBeenCalled();
    // A domain not in use yet doesn't count.
    expect(await targets.rankingsDomainFor('candles.example', at({ hostname: 'www.candles.example', inUseAt: null }), f)).toEqual({ refused: 'seo_domain_not_served' });
  });

  it('refuses a domain the site doesn’t serve: another redirect target, another of our addresses, no redirect', async () => {
    const f = answering(302, 'https://lefthanddev.com/');
    expect(await targets.rankingsDomainFor('other.lefthanddev.com', at(), f)).toEqual({ refused: 'seo_domain_not_served' });
    expect(await targets.rankingsDomainFor('www.lefthanddev.com', at(), f)).toEqual({ refused: 'seo_domain_not_served' });
    expect(await targets.rankingsDomainFor('rival.example', at(), f)).toEqual({ refused: 'seo_domain_not_served' });
    expect(await targets.rankingsDomainFor('lefthanddev.com', at(), answering(200))).toEqual({ refused: 'seo_domain_not_served' });
    // Only a real redirect counts (301, 302, 303, 307, 308), to an https address.
    expect(await targets.rankingsDomainFor('lefthanddev.com', at(), answering(200, 'https://lefthanddev.com/'))).toEqual({ refused: 'seo_domain_not_served' });
    for (const status of [300, 304, 305]) expect(await targets.rankingsDomainFor('lefthanddev.com', at(), answering(status, 'https://lefthanddev.com/')), String(status)).toEqual({ refused: 'seo_domain_not_served' });
    for (const status of [301, 303, 307, 308]) expect(await targets.rankingsDomainFor('lefthanddev.com', at(), answering(status, 'https://lefthanddev.com/')), String(status)).toEqual({ host: 'lefthanddev.com' });
    expect(await targets.rankingsDomainFor('lefthanddev.com', at(), answering(302, 'http://lefthanddev.com/'))).toEqual({ refused: 'seo_domain_not_served' });
    expect(await targets.rankingsDomainFor('lefthanddev.com', at(), answering(302))).toEqual({ refused: 'seo_domain_not_served' });
    // A relative redirect stays on the site's own host.
    expect(await targets.rankingsDomainFor('lefthanddev.com', at(), answering(302, '/elsewhere'))).toEqual({ refused: 'seo_domain_not_served' });
  });

  it('refuses what isn’t a domain, a workers.dev or pages.dev address; says when the site can’t be asked; empty clears', async () => {
    const f = answering(302, 'https://x.workers.dev/');
    for (const bad of ['not a domain', 'a@b.example', 'localhost', 'shop.localhost', '10.0.0.1', 'x.workers.dev', 'y.pages.dev']) expect(await targets.rankingsDomainFor(bad, at(), f), bad).toEqual({ refused: 'seo_domain_bad' });
    const down = vi.fn(async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    expect(await targets.rankingsDomainFor('lefthanddev.com', at(), down)).toEqual({ refused: 'seo_domain_unreachable' });
    expect(await targets.rankingsDomainFor('', at(), f)).toEqual({ host: '' });
  });

  it('matches a trailing dot and an international name in their URL forms', async () => {
    expect(await targets.rankingsDomainFor('lefthanddev.com.', at(), answering(302, 'https://lefthanddev.com./'))).toEqual({ host: 'lefthanddev.com' });
    expect(await targets.rankingsDomainFor('bücher.example', at(), answering(302, 'https://xn--bcher-kva.example/'))).toEqual({ host: 'xn--bcher-kva.example' });
    expect(await targets.rankingsDomainFor('xn--bcher-kva.example', at(), answering(302, 'https://bücher.example/'))).toEqual({ host: 'xn--bcher-kva.example' });
  });
});

describe('used only by SEO tracking', () => {
  const handSigned = (site: string, m: string, body: string) => {
    const nowSec = Math.floor(Date.now() / 1000);
    const nonce = createHash('sha256').update(body + Math.random()).digest('hex').slice(0, 32);
    const key = createHmac('sha256', SEO_MASTER).update(`seo-results:${site}`).digest('hex');
    const text = ['publiSH seo-results request', 'POST', '/api/publish/seo-results', site, m, String(nowSec), nonce, createHash('sha256').update(body).digest('hex')].join('\n');
    return { 'x-publish-ts': String(nowSec), 'x-publish-nonce': nonce, 'x-publish-sig': createHmac('sha256', key).update(text).digest('hex') };
  };
  const payload = (domain: string) =>
    JSON.stringify({
      v: 1,
      site: SITE,
      month,
      checkedAt,
      domain,
      competitor: null,
      device: 'mobile',
      depth: 40,
      phrases: [{ q: 'soy candles chico', pos: 4, chg: null, comp: null }],
      audit: null,
      totals: { phrases: 1, top3: 0, top10: 1, notFound: 0, improved: 0, declined: 0, competitorAhead: 0, auditFindings: 0 },
    });
  const post = (body: string) => resultsRoute.POST(new Request(`${BOARD}/api/publish/seo-results`, { method: 'POST', headers: { 'content-type': 'application/json', ...handSigned(SITE, month, body) }, body }));
  const noPhrases = (async () => new Response('no', { status: 503 })) as typeof fetch;

  it('the job’s list and the results route use it when it is set; the site’s own address when it isn’t', async () => {
    tick();
    expect((await targets.seoTargets(db(), REPORT_MASTER, noPhrases)).find((t) => t.site === SITE)).toMatchObject({ domain: 'testcandles.lefthanddev.com' });
    tick('lefthanddev.com');
    expect((await targets.seoTargets(db(), REPORT_MASTER, noPhrases)).find((t) => t.site === SITE)).toMatchObject({ domain: 'lefthanddev.com' });
    // Results for the site's own address are refused now; for the rankings domain they are kept.
    expect(await (await post(payload('testcandles.lefthanddev.com'))).json()).toMatchObject({ error: 'wrong_domain' });
    expect((await post(payload('lefthanddev.com'))).status).toBe(200);
    // Even over an own domain in use.
    ownDomain('www.candles.example');
    expect((await targets.seoTargets(db(), REPORT_MASTER, noPhrases)).find((t) => t.site === SITE)).toMatchObject({ domain: 'lefthanddev.com' });
  });

  it('changes nothing else: custom domains, Search Console, the sites’ addresses', async () => {
    ownDomain('www.candles.example');
    const before = {
      site: (await marketing.marketingSites(db())).find((s) => s.key === SITE)!.url,
      domain: (await domains.readDomains(db())).get(SITE)?.hostname,
      property: sc.propertyFor(SITE_URL, { hostname: 'www.candles.example', inUseAt: '2026-12-02' }),
      target: sn.searchTarget(SITE_URL, { hostname: 'www.candles.example', inUseAt: '2026-12-02' }),
    };
    tick('lefthanddev.com');
    expect((await marketing.marketingSites(db())).find((s) => s.key === SITE)!.url).toBe(before.site);
    expect((await domains.readDomains(db())).get(SITE)?.hostname).toBe(before.domain);
    expect(sc.propertyFor(SITE_URL, { hostname: 'www.candles.example', inUseAt: '2026-12-02' })).toEqual(before.property);
    expect(sn.searchTarget(SITE_URL, { hostname: 'www.candles.example', inUseAt: '2026-12-02' })).toEqual(before.target);
    // The custom-domain intake still refuses our own zone, whatever the rankings domain says.
    expect(domains.readHostname('lefthanddev.com')).toEqual({ refused: 'domain_own' });
    // Only seo-targets and the results route read the field (and the board that shows and saves it, plus the board's
    // made-up fixture page that shows the card's note), and only they call
    // seoDomain() or seoTargets(): anywhere in the code a Worker or a script could run.
    const code = ['lib', 'app', 'components', 'scripts', 'workers', 'publish-site']
      .flatMap((d) => walk(path.join(process.cwd(), d)))
      .concat([path.join(process.cwd(), 'custom-worker.js')])
      .filter((f) => /\.(ts|tsx|js|mjs)$/.test(f));
    const using = (re: RegExp) => code.filter((f) => re.test(readFileSync(f, 'utf8'))).map((f) => path.relative(process.cwd(), f)).sort();
    expect(using(/\bseoDomain\(|\bseoTargets\(/)).toEqual(['app/api/publish/seo-results/route.ts', 'app/api/publish/seo-targets/route.ts', 'lib/seo-targets.ts']);
    const readers = using(/seo_domain|\.seoDomain\b|\bseoDomain\??:/);
    expect(readers).toEqual(['app/(admin)/admin/board-fixture/page.tsx', 'app/(admin)/admin/marketing/page.tsx', 'app/api/publish/owner/marketing/route.ts', 'app/api/publish/seo-results/route.ts', 'components/owner/MarketingBoard.tsx', 'lib/marketing.ts', 'lib/seo-targets.ts']);
  });
});

describe('the board', () => {
  let cookie = '';
  const save = (body: Record<string, string>, headers: Record<string, string> = {}) =>
    marketingRoute.POST(new Request(`${BOARD}/api/publish/owner/marketing`, { method: 'POST', headers: { origin: BOARD, 'content-type': 'application/x-www-form-urlencoded', cookie, ...headers }, body: new URLSearchParams(body) }));
  const saved = () => (sqlite.prepare('SELECT seo_domain FROM marketing_clients WHERE site_key = ?').all(SITE)[0] as { seo_domain: string } | undefined)?.seo_domain;
  beforeEach(async () => {
    vi.stubEnv('PUBLISH_OWNER_SESSION_SECRET', SESSION);
    cookie = (await owner.ownerSessionCookie({ email: 'owner@example.com', name: 'Owner' }, SESSION)).split(';')[0];
  });

  it('saves a rankings domain the site redirects to, says why it refused one, and asks only when it changes', async () => {
    const f = answering(302, 'https://lefthanddev.com/');
    vi.stubGlobal('fetch', f);
    expect((await save({ action: 'addons', site: SITE, seo_domain: 'rival.example' })).headers.get('location')).toContain('error=seo_domain_not_served');
    expect(saved() ?? '').toBe('');
    expect((await save({ action: 'addons', site: SITE, seo_domain: 'lefthanddev.com' })).headers.get('location')).toContain('did=addons');
    expect(saved()).toBe('lefthanddev.com');
    const asked = f.mock.calls.length;
    // Saving the add-ons again with the same value doesn't ask the site.
    expect((await save({ action: 'addons', site: SITE, seo_domain: 'lefthanddev.com' })).headers.get('location')).toContain('did=addons');
    expect(f.mock.calls.length).toBe(asked);
    // Without the field, it is left alone; empty clears it.
    await save({ action: 'addons', site: SITE });
    expect(saved()).toBe('lefthanddev.com');
    await save({ action: 'addons', site: SITE, seo_domain: '' });
    expect(saved()).toBe('');
    expect((await save({ action: 'addons', site: SITE, seo_domain: 'nope' })).headers.get('location')).toContain('error=seo_domain_bad');
  });

  it('saving the site’s own domain in use stores none (the override never shadows it)', async () => {
    ownDomain('www.candles.example');
    const f = answering(302, 'https://lefthanddev.com/');
    vi.stubGlobal('fetch', f);
    sqlite.prepare("INSERT INTO marketing_clients (site_key, enabled, report_email, notes, seo_domain) VALUES (?, 1, '', '', 'lefthanddev.com')").run(SITE);
    expect((await save({ action: 'addons', site: SITE, seo_domain: 'candles.example' })).headers.get('location')).toContain('did=addons');
    expect(saved()).toBe('');
    expect(f).not.toHaveBeenCalled();
  });

  it('does not probe or save a rankings change for an unlisted scoped site', async () => {
    vi.stubEnv('PUBLISH_LOGIN_SITES', '{}');
    const f = answering(302, 'https://lefthanddev.com/');
    vi.stubGlobal('fetch', f);
    expect((await save({ action: 'addons', site: SITE, seo_domain: 'lefthanddev.com' })).headers.get('location')).toContain('error=seo_domain_scoped');
    expect(saved() ?? '').toBe('');
    expect(f).not.toHaveBeenCalled();
  });

  it('removing the site’s own domain clears a rankings domain that was that domain, and only that', async () => {
    vi.stubEnv('CF_ZONE_ID', 'a'.repeat(32));
    vi.stubEnv('CF_CUSTOM_HOSTNAMES_TOKEN', 'made-up');
    sqlite.prepare("INSERT OR REPLACE INTO hosted_sites (site_key, client, status) VALUES (?, 'Test Candle Co', 'customer')").run(SITE);
    const remove = () => domainRoute.POST(new Request(`${BOARD}/api/publish/owner/domain`, { method: 'POST', headers: { origin: BOARD, 'content-type': 'application/x-www-form-urlencoded', cookie }, body: new URLSearchParams({ site: SITE, action: 'remove' }) }));
    const withdraw = async () => {
      expect((await remove()).headers.get('location')).toContain('error=domain_removing');
      sqlite.prepare("UPDATE site_domains SET withdrawn_at = '2026-01-01' WHERE site = ?").run(SITE);
    };
    // Pointing at the domain removed (either form): cleared.
    ownDomain('www.candles.example');
    sqlite.exec(`UPDATE site_domains SET cf_id = '' WHERE site = '${SITE}'`);
    sqlite.prepare("INSERT INTO marketing_clients (site_key, enabled, report_email, notes, seo_domain) VALUES (?, 1, '', '', 'candles.example') ON CONFLICT(site_key) DO UPDATE SET seo_domain = excluded.seo_domain").run(SITE);
    await withdraw();
    expect((await remove()).headers.get('location')).not.toContain('error=');
    expect(saved()).toBe('');
    // Pointing where the site's address redirects: left alone.
    ownDomain('www.candles.example');
    sqlite.exec(`UPDATE site_domains SET cf_id = '' WHERE site = '${SITE}'`);
    sqlite.exec(`UPDATE marketing_clients SET seo_domain = 'lefthanddev.com' WHERE site_key = '${SITE}'`);
    await withdraw();
    expect((await remove()).headers.get('location')).not.toContain('error=');
    expect(saved()).toBe('lefthanddev.com');
  });

  it('the card says when the rankings domain differs from the site’s own domain in use', () => {
    const base = { key: SITE, name: 'Candles', url: SITE_URL, reportEmail: '', editorEmail: '', notes: '', hashtag: false, newsletters: false, ownMail: false, seo: true, seoCompetitor: '', seoLatest: null, mailCap: null, mailShare: null, sentAt: null, error: null, reportOn: true, stage: 'live' as const, live: true, report: null, minutes: [] };
    const html = (extra: Record<string, string>) =>
      renderToStaticMarkup(<MarketingBoard owner={{ email: 'o@example.com', name: 'O' } as never} lastMonth="2026-11" today="2026-12-13" rateCents={3500} reportsOff cards={[{ ...base, ...extra }]} />);
    expect(html({ seoDomain: 'lefthanddev.com', seoOwnDomain: 'candles.example' })).toContain('Rankings are checked for lefthanddev.com, not for the site’s own domain candles.example. Clear it to check candles.example.');
    expect(html({ seoDomain: 'lefthanddev.com' })).not.toContain('data-rankings-differs');
    expect(html({ seoOwnDomain: 'candles.example' })).not.toContain('data-rankings-differs');
  });

  it('needs the owner and the same origin', async () => {
    vi.stubGlobal('fetch', answering(302, 'https://lefthanddev.com/'));
    expect((await save({ action: 'addons', site: SITE, seo_domain: 'lefthanddev.com' }, { cookie: '' })).headers.get('location')).toContain('error=signed_out');
    expect((await save({ action: 'addons', site: SITE, seo_domain: 'lefthanddev.com' }, { origin: 'https://evil.example' })).status).toBe(403);
    expect(saved() ?? '').toBe('');
  });
});

function walk(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.name === 'node_modules' || e.name.startsWith('.') ? [] : e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  } catch {
    return [];
  }
}
