// The platform owner: one LeftHandDev group (default `publish-owner`) opens EVERY hosted site's admin through
// publiSH's one login page, with no admin_users row on any site (owner decision, 2026-12-06).
// publiSH verifies the id token and asks each site (app/api/auth/handoff, lhd body); the site then accepts the
// platform-owner group in addition to its own `<SITE>-admin` + admin_users rule. Never a customer, never an
// admin row made, and a pass still lives 60 seconds and works once.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));

const { createHandoff, createPlatformOwnerHandoff, redeemHandoff, HANDOFF_TTL_SEC, PLATFORM_OWNER_ID } = await import('@/lib/auth/handoff');
const { lhdPlatformOwnerFor, platformOwnerGroup } = await import('@/lib/auth/lefthanddev');
const { setSiteKey } = await import('@/lib/site');
const handoffRoute = await import('@/app/api/auth/handoff/route');

const SECRET = 'a'.repeat(64);
const db = () => d1(sqlite);
const one = <T,>(sql: string) => sqlite.prepare(sql).all()[0] as T;
const count = (sql: string) => one<{ n: number }>(sql).n;

const post = (lhd: unknown) =>
  handoffRoute.POST(
    new Request('https://4u3d.lefthanddev.com/api/auth/handoff', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-publish-handoff': SECRET },
      body: JSON.stringify({ lhd }),
    })
  );
const passOf = async (res: Response) => ((await res.json()) as { path: string }).path.split('=')[1];

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  setSiteKey('4u3d');
  vi.stubEnv('PUBLISH_HANDOFF_SECRET', SECRET);
  vi.stubEnv('AUTH_LHD_ADMIN_GROUP', '');
  vi.stubEnv('PUBLISH_OWNER_GROUP', '');
});
afterEach(() => {
  vi.unstubAllEnvs();
  globalThis.__SITE_KEY__ = undefined;
});

describe('who counts as the platform owner', () => {
  it('names the group publish-owner unless overridden', () => {
    expect(platformOwnerGroup({})).toBe('publish-owner');
    expect(platformOwnerGroup({ PUBLISH_OWNER_GROUP: 'my-owners' })).toBe('my-owners');
  });

  it('a verified email in exactly that group, lower-cased', () => {
    expect(lhdPlatformOwnerFor({ email: ' Owner@Example.com ', email_verified: true, groups: ['x', 'publish-owner'] }, {})).toEqual({ email: 'owner@example.com' });
  });

  it('not for a near-miss group name, another site’s admin group, no groups, or an unverified email', () => {
    const p = (groups: unknown, email_verified: unknown = true) => lhdPlatformOwnerFor({ email: 'o@example.com', email_verified, groups }, {});
    expect(p(['publish-owner-x'])).toBeNull();
    expect(p(['Publish-Owner'])).toBeNull();
    expect(p(['publish-owner '])).toBeNull();
    expect(p(['3d4u-admin', 'example-admin'])).toBeNull();
    expect(p([])).toBeNull();
    expect(p('publish-owner')).toBeNull();
    expect(p(undefined)).toBeNull();
    expect(p(['publish-owner'], 'true')).toBeNull();
    expect(p(['publish-owner'], null)).toBeNull();
    expect(p(['publish-owner'], false)).toBeNull();
    expect(lhdPlatformOwnerFor({ email: 'not-an-email', email_verified: true, groups: ['publish-owner'] }, {})).toBeNull();
    expect(lhdPlatformOwnerFor(null, {})).toBeNull();
  });
});

describe('the site’s handoff endpoint for the platform owner', () => {
  it('gives a pass to a platform-owner member with NO admin_users row, and makes no row', async () => {
    const res = await post({ email: 'you@example.com', groups: ['customers', 'publish-owner'] });
    expect(res.status).toBe(200);
    expect(count('SELECT count(*) AS n FROM admin_users')).toBe(0);
    expect(count('SELECT count(*) AS n FROM customers')).toBe(0);
    expect(await redeemHandoff(db(), await passOf(res))).toEqual({ id: PLATFORM_OWNER_ID, email: 'you@example.com' });
    expect(count('SELECT count(*) AS n FROM admin_users')).toBe(0);
  });

  it('refuses a verified account that is in neither the owner group nor this site’s admin group', async () => {
    expect((await post({ email: 'someone@example.com', groups: ['customers', 'example-admin'] })).status).toBe(401);
    expect((await post({ email: 'someone@example.com', groups: ['publish-owner-staff'] })).status).toBe(401);
    expect(count('SELECT count(*) AS n FROM login_handoffs')).toBe(0);
  });

  it('keeps the site’s own rule: its admin group still needs an admin_users row', async () => {
    expect((await post({ email: 'owner@example.com', groups: ['3d4u-admin'] })).status).toBe(401);
    sqlite.exec("INSERT INTO admin_users (email, password_hash, salt) VALUES ('owner@example.com', 'h', 's')");
    const res = await post({ email: 'owner@example.com', groups: ['3d4u-admin'] });
    expect(res.status).toBe(200);
    expect(await redeemHandoff(db(), await passOf(res))).toMatchObject({ email: 'owner@example.com' });
  });

  it('an owner who is also this site’s listed admin gets the normal admin pass', async () => {
    sqlite.exec("INSERT INTO admin_users (email, password_hash, salt) VALUES ('you@example.com', 'h', 's')");
    const res = await post({ email: 'you@example.com', groups: ['publish-owner', '3d4u-admin'] });
    const who = await redeemHandoff(db(), await passOf(res));
    expect(who!.id).not.toBe(PLATFORM_OWNER_ID);
    expect(who!.email).toBe('you@example.com');
  });

  it('works on a site with another key and honours a renamed owner group', async () => {
    setSiteKey('showcase');
    expect((await post({ email: 'o@example.com', groups: ['publish-owner'] })).status).toBe(404); // no publishLogin there
    setSiteKey('4u3d');
    vi.stubEnv('PUBLISH_OWNER_GROUP', 'my-owners');
    expect((await post({ email: 'o@example.com', groups: ['publish-owner'] })).status).toBe(401);
    expect((await post({ email: 'o@example.com', groups: ['my-owners'] })).status).toBe(200);
  });

  it('still needs the shared secret', async () => {
    const res = await handoffRoute.POST(
      new Request('https://4u3d.lefthanddev.com/api/auth/handoff', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ lhd: { email: 'o@example.com', groups: ['publish-owner'] } }) })
    );
    expect(res.status).toBe(404);
  });

  it('refuses a missing or oversized email', async () => {
    expect((await post({ email: '', groups: ['publish-owner'] })).status).toBe(400);
    expect((await post({ email: 'a'.repeat(250) + '@x.io', groups: ['publish-owner'] })).status).toBe(400);
  });
});

describe('the platform-owner pass', () => {
  it('works once, for a minute', async () => {
    const now = 1_800_000_000;
    const t1 = await createPlatformOwnerHandoff(db(), 'owner@example.com', now);
    expect(await redeemHandoff(db(), t1, now + 5)).toEqual({ id: PLATFORM_OWNER_ID, email: 'owner@example.com' });
    expect(await redeemHandoff(db(), t1, now + 6)).toBeNull();
    const t2 = await createPlatformOwnerHandoff(db(), 'owner@example.com', now);
    expect(await redeemHandoff(db(), t2, now + HANDOFF_TTL_SEC + 1)).toBeNull();
  });

  it('nobody can mint an owner pass without an email: id 0 from the normal minting is refused', async () => {
    const t = await createHandoff(db(), PLATFORM_OWNER_ID);
    expect(await redeemHandoff(db(), t)).toBeNull();
  });

  it('an ordinary admin pass never turns into an owner pass', async () => {
    sqlite.exec("INSERT INTO admin_users (email, password_hash, salt) VALUES ('a@example.com', 'h', 's')");
    const id = one<{ id: number }>("SELECT id FROM admin_users WHERE email = 'a@example.com'").id;
    const who = await redeemHandoff(db(), await createHandoff(db(), id));
    expect(who).toEqual({ id, email: 'a@example.com' });
    expect(id).not.toBe(PLATFORM_OWNER_ID);
  });

  it('is kept only as a hash, with the email beside it', async () => {
    const token = await createPlatformOwnerHandoff(db(), 'owner@example.com');
    const row = one<{ token_hash: string; owner_email: string }>('SELECT token_hash, owner_email FROM login_handoffs');
    expect(row.token_hash).not.toBe(token);
    expect(row.owner_email).toBe('owner@example.com');
  });
});

describe('a site that has not applied the owner migration yet', () => {
  beforeEach(() => sqlite.exec('ALTER TABLE login_handoffs DROP COLUMN owner_email'));

  it('keeps ordinary admin passes working (deploying the code first breaks nothing for them)', async () => {
    sqlite.exec("INSERT INTO admin_users (email, password_hash, salt) VALUES ('a@example.com', 'h', 's')");
    const res = await post({ email: 'a@example.com', groups: ['3d4u-admin'] });
    expect(res.status).toBe(200);
    expect(await redeemHandoff(db(), await passOf(res))).toMatchObject({ email: 'a@example.com' });
  });

  it('refuses the platform owner cleanly (no pass), not a crash', async () => {
    expect((await post({ email: 'o@example.com', groups: ['publish-owner'] })).status).toBe(401);
  });
});
