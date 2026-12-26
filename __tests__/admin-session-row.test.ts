// An admin session is checked against its admin_users row on every later request (lib/auth/config.ts jwt): a deleted
// row (a removed admin, or the row behind a leaked password) signs the session out on its next request, on any site,
// live or not. Fails closed for a missing row, open for a database error. The platform owner's handoff session (id 0)
// has no row and is not checked. Made-up sites only.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));

type Cb = (args: Record<string, unknown>) => Promise<unknown>;
const captured = vi.hoisted(() => ({}) as { cfg?: { callbacks: { jwt: Cb } } });
vi.mock('next-auth', () => ({
  CredentialsSignin: class extends Error {},
  default: (cfg: never) => {
    captured.cfg = cfg;
    return { handlers: {}, auth: () => null, signIn: () => null, signOut: () => null };
  },
}));
vi.mock('next-auth/providers/credentials', () => ({ default: (c: object) => ({ id: 'credentials', ...c }) }));
vi.mock('next-auth/providers/google', () => ({ default: { id: 'google' } }));

const { OWNER_SESSION_MS } = await import('@/lib/auth/config');
const { setSiteKey } = await import('@/lib/site');

const jwt = (token: Record<string, unknown>) => captured.cfg!.callbacks.jwt({ token });
const ADMIN = { id: '7', email: 'Owner@Example.com', role: 'admin', authAtMs: Date.now() };

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  sqlite.exec("INSERT INTO admin_users (id, email, password_hash, salt) VALUES (7, 'owner@example.com', 'h', 's')");
  setSiteKey('testclub');
});
afterEach(() => {
  delete process.env.PREVIEW;
  setSiteKey(undefined);
});

describe('an admin session, on every later request', () => {
  it('carries on while its row is there (the email matched without regard to case)', async () => {
    expect(await jwt({ ...ADMIN })).toMatchObject({ email: 'Owner@Example.com', role: 'admin' });
  });

  it('ends on the next request once its row is deleted, live or preview', async () => {
    sqlite.exec('DELETE FROM admin_users WHERE id = 7');
    expect(await jwt({ ...ADMIN })).toBeNull();
    process.env.PREVIEW = 'open';
    expect(await jwt({ ...ADMIN })).toBeNull();
  });

  it('ends when the row’s id now belongs to someone else (a different email)', async () => {
    sqlite.exec("UPDATE admin_users SET email = 'someone@example.com' WHERE id = 7");
    expect(await jwt({ ...ADMIN })).toBeNull();
  });

  it('a token whose id is not a row id ends at once, without asking the database', async () => {
    const spy = vi.spyOn(sqlite, 'prepare');
    for (const id of [undefined, '', 'abc', '-1', '1.5', '7x']) expect(await jwt({ ...ADMIN, id }), String(id)).toBeNull();
    expect(await jwt({ ...ADMIN, email: '' })).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });

  it('fails open on a database error, never on a missing row', async () => {
    sqlite.exec('DROP TABLE admin_users');
    expect(await jwt({ ...ADMIN })).toMatchObject({ role: 'admin' });
  });

  it('the platform owner’s handoff session (id 0, no row) reads no row, and lasts 12 hours from its sign-in', async () => {
    const spy = vi.spyOn(sqlite, 'prepare');
    const owner = { id: '0', email: 'owner@lefthanddev.com', role: 'admin' };
    expect(await jwt({ ...owner, authAtMs: Date.now() })).toMatchObject({ id: '0', role: 'admin' });
    expect(await jwt({ ...owner, authAtMs: Date.now() - (OWNER_SESSION_MS - 60_000) })).toMatchObject({ id: '0' });
    expect(await jwt({ ...owner, authAtMs: Date.now() - (OWNER_SESSION_MS + 1000) })).toBeNull();
    // Only authAtMs counts: Auth.js renews iat on every re-encode, so a fresh iat must never keep an old session going.
    expect(await jwt({ ...owner, iat: Math.floor(Date.now() / 1000) })).toBeNull();
    expect(await jwt({ ...owner, authAtMs: Date.now() - 13 * 60 * 60 * 1000, iat: Math.floor(Date.now() / 1000) })).toBeNull();
    expect(await jwt({ ...owner })).toBeNull();
    // Twelve hours, in plain numbers: a 13-hour-old owner session is over.
    expect(OWNER_SESSION_MS).toBe(12 * 60 * 60 * 1000);
    expect(await jwt({ ...owner, authAtMs: Date.now() - 13 * 60 * 60 * 1000 })).toBeNull();
    expect(spy).not.toHaveBeenCalled();
    // An ordinary admin has no such cap: their row decides.
    expect(await jwt({ ...ADMIN, authAtMs: Date.now() - 20 * 24 * 60 * 60 * 1000 })).toMatchObject({ role: 'admin' });
  });

  it('a customer session is not an admin session: the admin check leaves it to the customer check', async () => {
    sqlite.exec("INSERT INTO customers (id, name, email) VALUES (3, 'C', 'c@example.com')");
    expect(await jwt({ id: '3', email: 'c@example.com', role: 'customer', customerId: 3 })).toMatchObject({ role: 'customer' });
  });

  it('the first request of a sign-in (user present) is not checked here', async () => {
    sqlite.exec('DELETE FROM admin_users WHERE id = 7');
    const token = (await captured.cfg!.callbacks.jwt({ token: {}, user: { id: '7', email: 'owner@example.com', role: 'admin' } })) as Record<string, unknown>;
    expect(token).toMatchObject({ role: 'admin' });
  });
});
