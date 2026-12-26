// A removed admin is signed out on their next request (#98 with #93): Remove (lib/admin-invites.ts) deletes the row,
// and every admin session is checked against its row (lib/auth/config.ts jwt). Made-up sites only.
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

await import('@/lib/auth/config');
const { removeAdmin } = await import('@/lib/admin-invites');
const { setSiteKey } = await import('@/lib/site');

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  sqlite.exec("INSERT INTO admin_users (id, email, password_hash, salt) VALUES (1, 'first@example.com', 'h', 's'), (2, 'second@example.com', 'h', 's')");
  setSiteKey('testclub');
});
afterEach(() => setSiteKey(undefined));

describe('removing an admin', () => {
  it('signs them out on their next request; the admin who removed them carries on', async () => {
    const second = { id: '2', email: 'second@example.com', role: 'admin', authAtMs: Date.now() };
    const first = { id: '1', email: 'first@example.com', role: 'admin', authAtMs: Date.now() };
    expect(await captured.cfg!.callbacks.jwt({ token: { ...second } })).toMatchObject({ id: '2' });
    expect(await removeAdmin(d1(sqlite), 2, 1)).toEqual({ ok: true });
    expect(await captured.cfg!.callbacks.jwt({ token: { ...second } })).toBeNull();
    expect(await captured.cfg!.callbacks.jwt({ token: { ...first } })).toMatchObject({ id: '1' });
  });
});
