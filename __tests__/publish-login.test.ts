// publiSH's one login page: an owner's email and password, checked server to server with the site
// they belong to, become a one-time pass that the site trades for a normal admin session
// (lib/auth/handoff.ts, app/api/auth/handoff, lib/publish-login.ts, app/api/publish/login).
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));

// These tests are about one site publiSH hands off to (4U3D). Any other built-in site with publishLogin (a client's) is
// set aside here, so adding one never changes what they check.
{
  const { SITES } = await import('@/lib/sites');
  for (const [k, v] of Object.entries(SITES)) if (k !== '4u3d') delete (v as { publishLogin?: boolean }).publishLogin;
}
const { createHandoff, redeemHandoff, adminByPassword, HANDOFF_TTL_SEC } = await import('@/lib/auth/handoff');
const { hashPassword } = await import('@/lib/auth/password');
const { askSites, loginSites } = await import('@/lib/publish-login');
const { setSiteKey } = await import('@/lib/site');
const { showcaseAllows, showcaseGate } = await import('@/lib/showcase');
const { SITES } = await import('@/lib/sites');
const handoffRoute = await import('@/app/api/auth/handoff/route');
const loginRoute = await import('@/app/api/publish/login/route');
const { siteHandoffSecret } = await import('@/lib/handoff-secret');

const SECRET = 'a'.repeat(64);
const db = () => d1(sqlite);

async function addAdmin(email: string, password: string) {
  const { hash, salt } = await hashPassword(password);
  await db().prepare('INSERT INTO admin_users (email, password_hash, salt) VALUES (?, ?, ?)').bind(email, hash, salt).run();
  return ((await db().prepare('SELECT id FROM admin_users WHERE email = ?').bind(email).first())! as { id: number }).id;
}

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  globalThis.__SITE_KEY__ = undefined;
});

describe('the one-time pass', () => {
  it('works once, for a minute, and only while the admin still exists', async () => {
    const id = await addAdmin('owner@example.com', 'correct horse');
    const now = 1_800_000_000;
    const t1 = await createHandoff(db(), id, now);
    expect(await redeemHandoff(db(), t1, now + 5)).toEqual({ id, email: 'owner@example.com' });
    expect(await redeemHandoff(db(), t1, now + 6)).toBeNull();
    const t2 = await createHandoff(db(), id, now);
    expect(await redeemHandoff(db(), t2, now + HANDOFF_TTL_SEC + 1)).toBeNull();
    const t3 = await createHandoff(db(), id, now);
    await db().prepare('DELETE FROM admin_users WHERE id = ?').bind(id).run();
    expect(await redeemHandoff(db(), t3, now)).toBeNull();
    expect(await redeemHandoff(db(), 'not-a-pass', now)).toBeNull();
  });

  it('is kept only as a hash', async () => {
    const id = await addAdmin('owner@example.com', 'correct horse');
    const token = await createHandoff(db(), id);
    const row = (await db().prepare('SELECT token_hash FROM login_handoffs').first()) as { token_hash: string } | null;
    expect(row!.token_hash).not.toBe(token);
    expect(row!.token_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('only admins, with the right password', async () => {
    await addAdmin('owner@example.com', 'correct horse');
    expect(await adminByPassword(db(), 'owner@example.com', 'correct horse')).toMatchObject({ email: 'owner@example.com' });
    expect(await adminByPassword(db(), 'owner@example.com', 'wrong')).toBeNull();
    expect(await adminByPassword(db(), 'nobody@example.com', 'correct horse')).toBeNull();
  });
});

describe('the site’s handoff endpoint', () => {
  const post = (body: unknown, headers: Record<string, string> = {}) =>
    handoffRoute.POST(new Request('https://4u3d.lefthanddev.com/api/auth/handoff', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }));
  const asPublish = (ip = '203.0.113.7') => ({ 'x-publish-handoff': SECRET, 'x-publish-visitor-ip': ip });

  it('is a 404 without the secret, with a wrong one, or on a site without publishLogin', async () => {
    setSiteKey('4u3d');
    await addAdmin('owner@example.com', 'correct horse');
    const body = { email: 'owner@example.com', password: 'correct horse' };
    expect((await post(body, asPublish())).status).toBe(404); // no secret on this Worker
    vi.stubEnv('PUBLISH_HANDOFF_SECRET', SECRET);
    expect((await post(body)).status).toBe(404);
    expect((await post(body, { 'x-publish-handoff': 'b'.repeat(64) })).status).toBe(404);
    setSiteKey('example');
    expect((await post(body, asPublish())).status).toBe(404);
  });

  it('a right password gets a pass the site’s /login can spend; a wrong one does not', async () => {
    setSiteKey('4u3d');
    vi.stubEnv('PUBLISH_HANDOFF_SECRET', SECRET);
    const id = await addAdmin('owner@example.com', 'correct horse');
    const ok = await post({ email: ' Owner@Example.com ', password: 'correct horse' }, asPublish());
    expect(ok.status).toBe(200);
    const { path: p, name } = (await ok.json()) as { path: string; name: string };
    expect(name).toBe('4U3D');
    expect(p).toMatch(/^\/login#handoff=[0-9a-f]{64}$/);
    expect(await redeemHandoff(db(), p.split('=')[1])).toMatchObject({ id });
    expect((await post({ email: 'owner@example.com', password: 'wrong' }, asPublish())).status).toBe(401);
  });

  it('counts wrong guesses by the visitor publiSH names, like /login does', async () => {
    setSiteKey('4u3d');
    vi.stubEnv('PUBLISH_HANDOFF_SECRET', SECRET);
    await addAdmin('owner@example.com', 'correct horse');
    for (let i = 0; i < 8; i++) expect((await post({ email: 'owner@example.com', password: 'wrong' }, asPublish())).status).toBe(401);
    expect((await post({ email: 'owner@example.com', password: 'correct horse' }, asPublish())).status).toBe(429);
    // Another visitor is not locked out.
    expect((await post({ email: 'owner@example.com', password: 'correct horse' }, asPublish('198.51.100.9'))).status).toBe(200);
  });
});

describe('publiSH asking the sites', () => {
  const env = { PUBLISH_HANDOFF_SECRET: SECRET };
  const pass = '/login#handoff=' + 'c'.repeat(64);

  it('asks only sites with publishLogin, at their address or a test override', () => {
    expect(loginSites(env).map((s) => [s.key, s.base])).toEqual([['4u3d', 'https://4u3d.lefthanddev.com']]);
    expect(loginSites({ ...env, PUBLISH_LOGIN_SITES: '{"4u3d":"https://4u3d-staging.your-account.workers.dev/"}' })[0].base).toBe('https://4u3d-staging.your-account.workers.dev');
    expect((SITES.example as { publishLogin?: boolean }).publishLogin).toBeFalsy();
  });

  it('sends the secret and the visitor, and returns where to go', async () => {
    const fetchImpl = vi.fn(async () => Response.json({ ok: true, path: pass }));
    const out = await askSites('owner@example.com', 'pw', '203.0.113.7', { env, fetchImpl });
    expect(out).toEqual({ ok: true, sites: [{ key: '4u3d', name: '4U3D', url: 'https://4u3d.lefthanddev.com' + pass }] });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://4u3d.lefthanddev.com/api/auth/handoff');
    // Each site gets only its own value, never publiSH's master (lib/handoff-secret.ts, #92 review).
    expect((init.headers as Record<string, string>)['x-publish-handoff']).toBe(await siteHandoffSecret(SECRET, '4u3d'));
    expect((init.headers as Record<string, string>)['x-publish-handoff']).not.toBe(SECRET);
    expect((init.headers as Record<string, string>)['x-publish-visitor-ip']).toBe('203.0.113.7');
  });

  it('a test copy PUBLISH_LOGIN_SITES points at gets its own value, never the live site’s (#92 review)', async () => {
    const fetchImpl = vi.fn(async () => Response.json({ ok: true, path: pass }));
    const staging = { ...env, PUBLISH_LOGIN_SITES: '{"4u3d":"https://4u3d-staging.your-account.workers.dev"}' };
    expect(loginSites(staging)[0].overrideOrigin).toBe('https://4u3d-staging.your-account.workers.dev');
    expect(loginSites(env)[0].overrideOrigin).toBeUndefined();
    await askSites('owner@example.com', 'pw', '203.0.113.7', { env: staging, fetchImpl });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://4u3d-staging.your-account.workers.dev/api/auth/handoff');
    const sentValue = (init.headers as Record<string, string>)['x-publish-handoff'];
    expect(sentValue).toBe(await siteHandoffSecret(SECRET, '4u3d', 'https://4u3d-staging.your-account.workers.dev'));
    expect(sentValue).not.toBe(await siteHandoffSecret(SECRET, '4u3d'));
  });

  it('never posts to a plain http address, even one PUBLISH_LOGIN_SITES points at (#92 review)', async () => {
    const fetchImpl = vi.fn(async () => Response.json({ ok: true, path: pass }));
    const plain = { ...env, PUBLISH_LOGIN_SITES: '{"4u3d":"http://4u3d-test.example"}' };
    expect(await askSites('owner@example.com', 'pw', '203.0.113.7', { env: plain, fetchImpl })).toMatchObject({ ok: false, unavailable: true });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('uses a service binding when the Worker has one', async () => {
    const binding = { fetch: vi.fn(async () => Response.json({ ok: true, path: pass })) };
    const fetchImpl = vi.fn();
    await askSites('owner@example.com', 'pw', '203.0.113.7', { env: { ...env, SITE_4U3D: binding }, fetchImpl });
    expect(binding.fetch).toHaveBeenCalledOnce();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('wrong details, a throttle, or no secret', async () => {
    expect(await askSites('a@b.c', 'pw', '1.1.1.1', { env, fetchImpl: vi.fn(async () => Response.json({ ok: false }, { status: 401 })) })).toEqual({ ok: false });
    expect(await askSites('a@b.c', 'pw', '1.1.1.1', { env, fetchImpl: vi.fn(async () => Response.json({ ok: false }, { status: 429 })) })).toEqual({ ok: false, throttled: true });
    expect(await askSites('a@b.c', 'pw', '1.1.1.1', { env: {}, fetchImpl: vi.fn() })).toEqual({ ok: false, unavailable: true });
  });

  it('a site that could not be asked is not a wrong password', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const fetchImpl of [
      vi.fn(async () => new Response('nope', { status: 404 })), // secret differs, or the flag is off
      vi.fn(async () => new Response('boom', { status: 500 })), // e.g. its migration is missing
      vi.fn(async () => Response.json({ ok: true, path: 'https://evil.example/' })), // an odd link
      vi.fn(async () => { throw new Error('down'); }),
    ]) {
      expect(await askSites('a@b.c', 'pw', '1.1.1.1', { env, fetchImpl })).toEqual({ ok: false, unavailable: true });
    }
    vi.restoreAllMocks();
  });

  it('with one site saying no and another down, the answer is still "no match"', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const two = { ...env };
    const sites = (SITES as Record<string, { publishLogin?: boolean }>);
    sites.example.publishLogin = true;
    try {
      const fetchImpl = vi.fn(async (url: string) => (url.includes('4u3d') ? Response.json({ ok: false }, { status: 401 }) : new Response('', { status: 502 })));
      expect(await askSites('a@b.c', 'pw', '1.1.1.1', { env: two, fetchImpl: fetchImpl as unknown as typeof fetch })).toEqual({ ok: false });
    } finally {
      delete sites.example.publishLogin;
      vi.restoreAllMocks();
    }
  });

  it('a test override never goes through the real site’s binding', () => {
    const binding = { fetch: vi.fn() };
    const [s] = loginSites({ ...env, SITE_4U3D: binding, PUBLISH_LOGIN_SITES: '{"4u3d":"https://4u3d-staging.your-account.workers.dev"}' });
    expect(s.binding).toBeNull();
  });
});

describe('publiSH’s login page and endpoint', () => {
  const post = (body: unknown, headers: Record<string, string> = { origin: 'https://publish.lefthanddev.com' }, ip = '203.0.113.7') =>
    loginRoute.POST(new Request('https://publish.lefthanddev.com/api/publish/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, ...headers }, body: JSON.stringify(body) }));

  it('only on publiSH, only from its own pages', async () => {
    setSiteKey('4u3d');
    expect((await post({ email: 'a@b.c', password: 'x' })).status).toBe(404);
    setSiteKey('showcase');
    expect((await post({ email: 'a@b.c', password: 'x' }, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await post({ email: 'a@b.c', password: 'x' }, {})).status).toBe(403);
  });

  it('the same answer for an unknown email and a wrong password, and 10 tries per 15 minutes', async () => {
    setSiteKey('showcase');
    vi.stubEnv('PUBLISH_HANDOFF_SECRET', SECRET);
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ok: false }, { status: 401 })));
    const first = await post({ email: 'a@b.c', password: 'x' });
    expect(first.status).toBe(401);
    expect(((await first.json()) as { error: string }).error).toMatch(/don’t match a site we host/);
    for (let i = 0; i < 9; i++) await post({ email: 'a@b.c', password: 'x' });
    expect((await post({ email: 'a@b.c', password: 'x' })).status).toBe(429);
  });

  it('a match sends the owner on to their site', async () => {
    setSiteKey('showcase');
    vi.stubEnv('PUBLISH_HANDOFF_SECRET', SECRET);
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ok: true, path: '/login#handoff=' + 'd'.repeat(64) })));
    const res = await post({ email: 'owner@example.com', password: 'pw' });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { data: { sites: { url: string }[] } }).data.sites[0].url).toBe('https://4u3d.lefthanddev.com/login#handoff=' + 'd'.repeat(64));
  });

  it('the gate lets the page and its form through, and nothing else new', () => {
    expect(showcaseAllows('/login')).toBe(true);
    expect(showcaseGate(new Request('https://publish.lefthanddev.com/api/publish/login', { method: 'POST' }))).toBeNull();
    expect(showcaseGate(new Request('https://publish.lefthanddev.com/api/auth/handoff', { method: 'POST' }))!.status).toBe(405);
  });
});
