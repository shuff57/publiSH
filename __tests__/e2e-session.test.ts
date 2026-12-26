// The e2e setup (e2e/global-setup.ts) no longer types a password into /login: it MINTS an Auth.js session
// cookie with the staging Worker's AUTH_SECRET, like a test helper. Production code has no test
// sign-in. These tests prove a minted cookie is one the real app accepts, and that the helpers for the
// seed script keep working with or without a password.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { decode } from '@auth/core/jwt';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));

type Cb = (args: Record<string, unknown>) => Promise<unknown>;
const captured = vi.hoisted(() => ({}) as { cfg?: { callbacks: { jwt: Cb; session: Cb }; providers: { id?: string }[] } });
vi.mock('next-auth', () => ({
  CredentialsSignin: class extends Error {},
  default: (cfg: never) => {
    captured.cfg = cfg;
    return { handlers: {}, auth: () => null, signIn: () => null, signOut: () => null };
  },
}));
vi.mock('next-auth/providers/credentials', () => ({ default: (c: object) => ({ id: 'credentials', ...c }) }));
vi.mock('next-auth/providers/google', () => ({ default: { id: 'google' } }));

import '@/lib/auth/config';
import { mintSessionCookie, sessionCookieName, sessionStorageState } from '../e2e/session-token';
import { insertAdminSql, randomPasswordCredentials } from '../scripts/admin-seed';

const SECRET = 'test-secret-test-secret-test-secret-1234';
const STAGING = 'https://4u3d-staging.your-account.workers.dev';

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
});

describe('minting a session cookie for the e2e tests', () => {
  it('names the cookie the way Auth.js does for the address (Secure prefix on https)', () => {
    expect(sessionCookieName('https://x.example')).toBe('__Secure-authjs.session-token');
    expect(sessionCookieName('http://localhost:3000')).toBe('authjs.session-token');
  });

  it('round-trips through Auth.js decode with the same secret and salt, and not with another', async () => {
    const m = await mintSessionCookie({ secret: SECRET, baseURL: STAGING, user: { id: '7', email: 'e2e@example.test', role: 'admin' } });
    expect(m.name).toBe('__Secure-authjs.session-token');
    const ok = await decode({ token: m.value, secret: SECRET, salt: m.name });
    expect(ok).toMatchObject({ id: '7', email: 'e2e@example.test', role: 'admin' });
    expect(await decode({ token: m.value, secret: SECRET + 'x', salt: m.name }).catch(() => null)).toBeNull();
    expect(await decode({ token: m.value, secret: SECRET, salt: 'authjs.session-token' }).catch(() => null)).toBeNull();
  });

  it('the app’s own jwt and session callbacks accept it as an admin, while its admin_users row is there (as e2e/global-setup.ts makes it)', async () => {
    sqlite.exec("INSERT INTO admin_users (id, email, password_hash, salt) VALUES (7, 'e2e@example.test', 'h', 's')");
    const m = await mintSessionCookie({ secret: SECRET, baseURL: STAGING, user: { id: '7', email: 'e2e@example.test', role: 'admin' } });
    const payload = (await decode({ token: m.value, secret: SECRET, salt: m.name }))!;
    const token = (await captured.cfg!.callbacks.jwt({ token: payload })) as Record<string, unknown>;
    const session = (await captured.cfg!.callbacks.session({ session: { user: {} }, token })) as { user: { role?: string; id: string } };
    expect(session.user).toMatchObject({ role: 'admin', id: '7' });
  });

  it('a minted admin without its row is signed out (lib/auth/config.ts: every admin session is checked against its row)', async () => {
    const m = await mintSessionCookie({ secret: SECRET, baseURL: STAGING, user: { id: '8', email: 'gone@example.test', role: 'admin' } });
    const payload = (await decode({ token: m.value, secret: SECRET, salt: m.name }))!;
    expect(await captured.cfg!.callbacks.jwt({ token: payload })).toBeNull();
  });

  it('a minted customer works only while the customers row does', async () => {
    sqlite.exec("INSERT INTO customers (id, name, email) VALUES (3, 'E2E', 'e2e@example.test')");
    const m = await mintSessionCookie({ secret: SECRET, baseURL: STAGING, user: { id: '3', email: 'e2e@example.test', role: 'customer', customerId: 3 } });
    const payload = (await decode({ token: m.value, secret: SECRET, salt: m.name }))!;
    const token = (await captured.cfg!.callbacks.jwt({ token: payload })) as Record<string, unknown> | null;
    expect(token).toMatchObject({ role: 'customer', customerId: 3 });
    sqlite.exec('DELETE FROM customers');
    expect(await captured.cfg!.callbacks.jwt({ token: payload })).toBeNull();
  });

  it('is saved as a Playwright storage state: one httpOnly, Lax cookie for the site’s host', async () => {
    const state = await sessionStorageState({ secret: SECRET, baseURL: STAGING, user: { id: '7', email: 'e2e@example.test', role: 'admin' } });
    expect(state.origins).toEqual([]);
    expect(state.cookies).toHaveLength(1);
    expect(state.cookies[0]).toMatchObject({ name: '__Secure-authjs.session-token', domain: '4u3d-staging.your-account.workers.dev', path: '/', httpOnly: true, secure: true, sameSite: 'Lax' });
    expect(state.cookies[0].expires).toBeGreaterThan(Date.now() / 1000);
  });

  it('refuses to mint without a secret', async () => {
    await expect(mintSessionCookie({ secret: '', baseURL: STAGING, user: { id: '1', email: 'a@b.c', role: 'admin' } })).rejects.toThrow(/AUTH_SECRET/);
  });
});

describe('the e2e setup and the app', () => {
  const read = (p: string) => readFileSync(path.join(process.cwd(), p), 'utf8');

  it('global-setup no longer signs in through the login form or handles a password', () => {
    const src = read('e2e/global-setup.ts');
    expect(src).not.toMatch(/hashPassword|#password|page\.goto\('\/login|fill\(/);
    expect(src).toMatch(/E2E_AUTH_SECRET/);
    expect(src).toMatch(/sessionStorageState/);
  });

  it('production code has no test sign-in behind a flag', () => {
    const cfg = read('lib/auth/config.ts');
    expect(cfg).not.toMatch(/E2E|TEST_LOGIN|NODE_ENV/);
    // The only credentials providers are the two the app has always had: the grace-period password one and the pass.
    expect(cfg.match(/Credentials\(\{/g)).toHaveLength(2);
  });
});

describe('the seed script', () => {
  it('inserts an admin by lower-cased email, once, escaping quotes', () => {
    const sql = insertAdminSql("O'Brien@Example.com", { hash: 'ab'.repeat(32), salt: 'cd'.repeat(16) });
    sqlite.exec(sql);
    sqlite.exec(sql);
    expect(sqlite.prepare('SELECT email FROM admin_users').all()).toEqual([{ email: "o'brien@example.com" }]);
  });

  it('with no password it stores a random one nobody knows (the admin signs in with LeftHandDev)', async () => {
    const a = await randomPasswordCredentials();
    const b = await randomPasswordCredentials();
    expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(a.salt).toMatch(/^[0-9a-f]{32}$/);
    expect(a.hash).not.toBe(b.hash);
  });
});
