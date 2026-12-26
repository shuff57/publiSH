// Sites provisioned without a build (scripts/provision-site.ts) on publiSH's owner board: they are not in
// lib/sites.ts, so the ledger lists them. A /join request marked Built writes the ledger row (the request
// itself is purged after 90 days); the board's Add form writes one for a site made by hand. Every route that
// used to check lib/sites.ts now accepts a ledger-only key, and nothing else.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import { makePreviewLoginKeys, openPassword } from '@/lib/preview-login';
import { checkRequest, H, newPreviewPassword, signResponse, sitePasswordKey } from '@/lib/preview-password';
import { seedPreviewOwnerSql } from '../scripts/preview-owner';
import './helpers/test-sites';

let sqlite: DatabaseSync;
let cookieHeader = '';
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => null }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(cookieHeader ? { cookie: cookieHeader } : {}) }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error('NEXT_REDIRECT'), { to });
  },
}));

const owner = await import('@/lib/publish-owner');
const join = await import('@/lib/join');
const sites = await import('@/lib/publish-owner-sites');
const { setSiteKey } = await import('@/lib/site');
const trialRoute = await import('@/app/api/publish/owner/trial/route');
const billingRoute = await import('@/app/api/publish/owner/billing/route');
const addRoute = await import('@/app/api/publish/owner/site/route');
const statusRoute = await import('@/app/api/publish/trial-status/route');
const passwordRoute = await import('@/app/api/publish/owner/preview-password/route');
const { showcaseGate } = await import('@/lib/showcase');
const { default: AdminPage } = await import('@/app/(admin)/admin/page');

const ORIGIN = 'https://publish.lefthanddev.com';
const SESSION = 's'.repeat(48);
const NOW = new Date('2026-12-09T12:00:00Z');
const db = () => d1(sqlite);
const count = () => (sqlite.prepare('SELECT COUNT(*) AS n FROM hosted_sites').all()[0] as { n: number }).n;
const ledger = (key: string) => sqlite.prepare('SELECT * FROM hosted_sites WHERE site_key = ?').all(key)[0] as Record<string, unknown> | undefined;
const post = (route: string, body: Record<string, string>, headers: Record<string, string> = {}) =>
  new Request(`${ORIGIN}/api/publish/owner/${route}`, { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded', cookie: cookieHeader, ...headers }, body: new URLSearchParams(body) });
const where = (res: Response) => new URL(res.headers.get('location') ?? '', ORIGIN);
const render = async (q: Record<string, string> = {}) => renderToStaticMarkup((await AdminPage({ searchParams: Promise.resolve(q) })) as ReactElement);

beforeEach(async () => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  setSiteKey('showcase');
  vi.stubEnv('PUBLISH_OWNER_SESSION_SECRET', SESSION);
  vi.stubEnv('PUBLISH_STRIPE_SECRET_KEY', '');
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
  cookieHeader = (await owner.ownerSessionCookie({ email: 'owner@example.com', name: 'Owner' }, SESSION)).split(';')[0];
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  setSiteKey('4u3d');
});

async function builtRequest(name = 'Hanna’s Bakery') {
  const { code } = await join.createInvite(db(), 'Hanna', NOW);
  const r = await join.submitRequest(db(), code, { name, email: 'hanna@example.com', kind: 'food', offer: 'Bread.', tone: 'warm', city: 'Chico', hours: '', ownsDomain: false, domain: '' }, NOW);
  if (!r.ok) throw new Error(r.error);
  await join.decideRequest(db(), r.id, 'approve', { template: 'bakery' }, NOW);
  return r.id;
}

describe('Built puts a provisioned site on the board', () => {
  it('writes a preview ledger row with the business name, before the request is blanked', async () => {
    const id = await builtRequest();
    expect(ledger('hanna-s-bakery')).toBeUndefined();
    expect(await join.decideRequest(db(), id, 'built', {}, NOW)).toMatchObject({ ok: true });
    expect(ledger('hanna-s-bakery')).toMatchObject({ status: 'preview', client: 'Hanna’s Bakery' });
    expect((await join.listRequests(db()))[0].answers.name).toBe('');
  });

  it('is safe to repeat and never overwrites a name the owner typed since', async () => {
    const id = await builtRequest();
    await join.decideRequest(db(), id, 'built', {}, NOW);
    sqlite.prepare("UPDATE hosted_sites SET client = 'Hanna Baking Co.' WHERE site_key = 'hanna-s-bakery'").run();
    await join.trackProvisionedSite(db(), 'hanna-s-bakery', 'Something else');
    expect(ledger('hanna-s-bakery')).toMatchObject({ client: 'Hanna Baking Co.' });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM hosted_sites WHERE site_key = 'hanna-s-bakery'").all()[0]).toEqual({ n: 1 });
  });

  it('writes nothing for a request that is not approved', async () => {
    const { code } = await join.createInvite(db(), '', NOW);
    const r = await join.submitRequest(db(), code, { name: 'Nope', email: 'n@example.com', kind: 'food', offer: 'x', tone: 'warm', city: '', hours: '', ownsDomain: false, domain: '' }, NOW);
    if (!r.ok) throw new Error(r.error);
    const before = count();
    expect(await join.decideRequest(db(), r.id, 'built', {}, NOW)).toMatchObject({ ok: false });
    expect(count()).toBe(before);
  });

  it('the site stays on the board after the request is purged', async () => {
    const id = await builtRequest();
    await join.decideRequest(db(), id, 'built', {}, NOW);
    sqlite.exec('DELETE FROM site_requests');
    expect((await sites.boardRows(db() as never)).map((r) => r.key)).toContain('hanna-s-bakery');
  });
});

describe('which ledger keys are listed', () => {
  it('lists a provisioned key once, at its workers.dev address, named from the ledger or the key, opened through the handoff', () => {
    const rows = sites.provisionedRows(new Map([['zeta-co', { client: '' }], ['alpha-co', { client: 'Alpha Co' }]]));
    expect(rows).toEqual([
      { key: 'alpha-co', name: 'Alpha Co', url: 'https://alpha-co-staging.your-account.workers.dev', open: 'handoff', staging: false, provisioned: true },
      { key: 'zeta-co', name: 'zeta-co', url: 'https://zeta-co-staging.your-account.workers.dev', open: 'handoff', staging: false, provisioned: true },
    ]);
  });

  it('never lists a built-in site, a reserved or unsafe key, or a -staging key', () => {
    const bad = ['4u3d', 'testcandles', 'publish', 'showcase', 'Has Caps', 'a--b', 'x-staging', '', '../x'];
    expect(sites.provisionedRows(new Map(bad.map((k) => [k, { client: 'x' }])))).toEqual([]);
  });
});

describe('routes accept a ledger-only site, and only that', () => {
  it('trial-status answers its stage; an unknown key and a bad key answer open with no stage', async () => {
    sqlite.exec("INSERT INTO hosted_sites (site_key, status) VALUES ('hanna-s-bakery', 'trial')");
    const ask = async (key: string) => (await statusRoute.GET(new Request(`${ORIGIN}/api/publish/trial-status?site=${encodeURIComponent(key)}`))).json();
    expect(await ask('hanna-s-bakery')).toMatchObject({ state: 'open', stage: 'trial' });
    expect(await ask('nobody')).toEqual({ state: 'open' });
    sqlite.exec("INSERT INTO hosted_sites (site_key, status) VALUES ('Bad Key', 'paused')");
    expect(await ask('Bad Key')).toEqual({ state: 'open' });
  });

  it('the stage buttons work for it (trial route), and still refuse an unknown key', async () => {
    sqlite.exec("INSERT INTO hosted_sites (site_key) VALUES ('hanna-s-bakery')");
    const res = await trialRoute.POST(post('trial', { site: 'hanna-s-bakery', action: 'start' }));
    expect(where(res).searchParams.get('saved')).toBe('hanna-s-bakery');
    expect(ledger('hanna-s-bakery')).toMatchObject({ status: 'trial' });
    const bad = await trialRoute.POST(post('trial', { site: 'nobody', action: 'start' }));
    expect(where(bad).searchParams.get('error')).toBe('trial_failed');
    expect(ledger('nobody')).toBeUndefined();
  });

  it('refuses a first launch until contact and the requested domain are resolved', async () => {
    const site = 'hanna-s-bakery';
    sqlite.prepare("INSERT INTO hosted_sites (site_key, status) VALUES (?, 'trial')").run(site);
    const launch = (fields: Record<string, string> = {}) => trialRoute.POST(post('trial', { site, action: 'customer', ...fields })).then(where);
    expect((await launch()).searchParams.get('error')).toBe('launch_unavailable');

    const readiness = vi.fn(async (url: string) => {
      expect(url).toBe('https://hanna-s-bakery-staging.your-account.workers.dev/api/publish/launch-readiness');
      return Response.json({ contact: 'email', domainRequested: true });
    });
    vi.stubGlobal('fetch', readiness);
    expect((await launch()).searchParams.get('error')).toBe('launch_contact_unconfirmed');
    expect((await launch({ contact_tested: 'on' })).searchParams.get('error')).toBe('launch_domain_unconfirmed');
    expect(ledger(site)?.status).toBe('trial');

    const accepted = await launch({ contact_tested: 'on', hosted_approved: 'on' });
    expect(accepted.searchParams.get('saved')).toBe(site);
    expect(ledger(site)?.status).toBe('customer');
  });

  it('accepts a verified domain and still requires the contact method to exist', async () => {
    const site = 'hanna-s-bakery';
    sqlite.prepare("INSERT INTO hosted_sites (site_key, status) VALUES (?, 'trial')").run(site);
    sqlite.prepare("INSERT INTO site_domains (site, hostname, status) VALUES (?, 'www.hanna.example', 'verified')").run(site);
    const launch = () => trialRoute.POST(post('trial', { site, action: 'customer', contact_tested: 'on' })).then(where);
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ contact: null, domainRequested: true })));
    expect((await launch()).searchParams.get('error')).toBe('launch_no_contact');
    expect(ledger(site)?.status).toBe('trial');
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ contact: 'form', domainRequested: true })));
    expect((await launch()).searchParams.get('saved')).toBe(site);
  });

  it('the billing route knows it (reaches the Stripe check) and refuses an unknown key', async () => {
    sqlite.exec("INSERT INTO hosted_sites (site_key) VALUES ('hanna-s-bakery')");
    const known = await billingRoute.POST(post('billing', { site: 'hanna-s-bakery', action: 'card_link' }));
    expect(where(known).searchParams.get('error')).toBe('billing_off');
    const bad = await billingRoute.POST(post('billing', { site: 'nobody', action: 'card_link' }));
    expect(where(bad).searchParams.get('error')).toBe('billing_failed');
  });

  it('reports a missing signer for a provisioned preview and refuses an unknown key', async () => {
    vi.stubEnv('PUBLISH_PREVIEW_PASSWORD_SECRET', '');
    vi.stubEnv('PUBLISH_HANDOFF_SECRET', '');
    sqlite.exec("INSERT INTO hosted_sites (site_key) VALUES ('hanna-s-bakery')");
    const res = await passwordRoute.POST(post('preview-password', { site: 'hanna-s-bakery' }));
    expect(where(res).searchParams.get('error')).toBe('password_off');
    expect(where(await passwordRoute.POST(post('preview-password', { site: 'nobody' }))).searchParams.get('error')).toBe('password_failed');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('asks only the provisioned preview’s Worker, uses the dedicated signer, and keeps the signed password sealed', async () => {
    const site = 'hanna-s-bakery';
    const master = 'staging-preview-master-'.repeat(2);
    const password = newPreviewPassword();
    const keys = await makePreviewLoginKeys();
    const key = await sitePasswordKey(master, site);
    vi.stubEnv('PUBLISH_PREVIEW_PASSWORD_SECRET', master);
    vi.stubEnv('PUBLISH_HANDOFF_SECRET', 'different-legacy-handoff-key-'.repeat(2));
    vi.stubEnv('PREVIEW_LOGIN_PUBLIC_KEY', keys.publicKey);
    sqlite.exec(`INSERT INTO hosted_sites (site_key) VALUES ('${site}')`);
    const client = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe('https://hanna-s-bakery-staging.your-account.workers.dev/api/publish/preview-password');
      expect(init.redirect).toBe('manual');
      const req = new Request(url, init);
      expect(await checkRequest(req, key, site)).toMatchObject({ ok: true });
      const body = JSON.stringify({ email: `${site}@preview.lefthanddev.com`, password });
      return new Response(body, { headers: { [H.sig]: await signResponse(key, req.headers.get(H.nonce)!, body) } });
    });
    vi.stubGlobal('fetch', client);

    const res = await passwordRoute.POST(post('preview-password', { site }));
    expect(where(res).searchParams.get('saved')).toBe(site);
    expect(res.headers.get('location')).not.toContain(password);
    const sealed = String(ledger(site)?.preview_login);
    expect(sealed).not.toContain(password);
    expect(await openPassword(keys.privateKey, sealed)).toBe(password);

    sqlite.exec(`UPDATE hosted_sites SET status = 'customer' WHERE site_key = '${site}'`);
    expect(where(await passwordRoute.POST(post('preview-password', { site }))).searchParams.get('error')).toBe('password_not_preview');
    expect(client).toHaveBeenCalledTimes(1);
  });

  it('reserves a new preview editor login and keeps its credentials when provisioning is retried', () => {
    const site = 'hanna-s-bakery';
    const account = () => sqlite.prepare('SELECT password_hash, salt FROM admin_users WHERE email = ?').all(`${site}@preview.lefthanddev.com`);
    sqlite.exec(seedPreviewOwnerSql(site));
    const first = account();
    expect(first).toEqual([{ password_hash: expect.stringMatching(/^[a-f0-9]{64}$/), salt: expect.stringMatching(/^[a-f0-9]{32}$/) }]);
    sqlite.exec(seedPreviewOwnerSql(site));
    expect(account()).toEqual(first);
  });
});

describe('Add a site made by hand', () => {
  it('adds a preview row with an optional name, and says so on its card', async () => {
    const res = await addRoute.POST(post('site', { site: 'tryout-a1', name: ' Try Out ' }));
    expect(where(res).searchParams.get('saved')).toBe('tryout-a1');
    expect(ledger('tryout-a1')).toMatchObject({ status: 'preview', client: 'Try Out' });
  });

  it('refuses a built-in site, an unsafe key, a signed-out visitor, another origin', async () => {
    const before = count();
    for (const site of ['4u3d', 'testcandles', 'Bad Key', 'a--b', 'x-staging', 'publish', '']) {
      const res = await addRoute.POST(post('site', { site }));
      expect(where(res).searchParams.get('error'), site).toBe('add_failed');
    }
    expect(count()).toBe(before);
    cookieHeader = '';
    expect(where(await addRoute.POST(post('site', { site: 'tryout-a1' }))).searchParams.get('error')).toBe('signed_out');
    expect((await addRoute.POST(post('site', { site: 'tryout-a1' }, { origin: 'https://evil.example' }))).status).toBe(403);
    expect(ledger('tryout-a1')).toBeUndefined();
  });

  it('is a 404 on any site but publiSH’s own', async () => {
    setSiteKey('4u3d');
    expect((await addRoute.POST(post('site', { site: 'tryout-a1' }))).status).toBe(404);
  });
});

describe('the showcase gate', () => {
  const gate = (p: string, method: string) => showcaseGate(new Request(`${ORIGIN}${p}`, { method }));
  it('lets the Add form post through, and only as a POST', () => {
    expect(gate('/api/publish/owner/site', 'POST')).toBeNull();
    expect(gate('/api/publish/owner/site', 'PUT')?.status).toBe(405);
    expect(gate('/api/publish/owner/site', 'GET')?.status).toBe(302);
  });
});

describe('the board page', () => {
  it('shows a provisioned site with stage and password controls, and the Add form', async () => {
    sqlite.exec("INSERT INTO hosted_sites (site_key, client) VALUES ('hanna-s-bakery', 'Hanna’s Bakery')");
    const html = await render();
    expect(html).toContain('id="site-hanna-s-bakery"');
    expect(html).toContain('Hanna’s Bakery');
    expect(html).toContain('hanna-s-bakery-staging.your-account.workers.dev');
    const card = html.slice(html.indexOf('id="site-hanna-s-bakery"'));
    const mine = card.slice(0, card.indexOf('</section>') > 0 ? card.indexOf('</section>') : 6000);
    expect(mine).toContain('Start the free trial');
    expect(mine).toContain('/api/publish/owner/preview-password');
    expect(mine).toContain('Make a password');
    expect(html).toContain('/api/publish/owner/site');
    expect(html).toContain('Add a site made by hand');
  });

  it('does not list a ledger row that is built in under a made-up key', async () => {
    sqlite.exec("INSERT INTO hosted_sites (site_key, client) VALUES ('Bad Key', 'x')");
    expect(await render()).not.toContain('id="site-Bad Key"');
  });
});
