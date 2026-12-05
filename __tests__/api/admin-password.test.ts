// Admin "change your password" (Settings): needs the current password, a new one of 10+ chars,
// and an admin session from the same origin.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from '../helpers/sqlite-d1';

let sqlite: DatabaseSync;
let session: unknown;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));

import { PUT } from '@/app/api/admin/password/route';
import { hashPassword, verifyPassword } from '@/lib/auth/password';

const put = (body: unknown, origin = 'http://localhost:3400') =>
  PUT(new Request('http://localhost:3400/api/admin/password', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', origin, 'cf-connecting-ip': '203.0.113.9' },
    body: JSON.stringify(body),
  }));

beforeEach(async () => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  const { hash, salt } = await hashPassword('temporary-pass-1');
  sqlite.prepare('INSERT INTO admin_users (email, password_hash, salt) VALUES (?, ?, ?)').run('owner@example.com', hash, salt);
  session = { user: { email: 'owner@example.com', role: 'admin' } };
});

const stored = () => sqlite.prepare('SELECT password_hash, salt FROM admin_users').all()[0] as { password_hash: string; salt: string };

describe('PUT /api/admin/password', () => {
  it('changes the password when the current one is right', async () => {
    const res = await put({ current: 'temporary-pass-1', next: 'a-new-long-password' });
    expect(res.status).toBe(200);
    const s = stored();
    expect(await verifyPassword('a-new-long-password', s.password_hash, s.salt)).toBe(true);
    expect(await verifyPassword('temporary-pass-1', s.password_hash, s.salt)).toBe(false);
  });
  it('refuses a wrong current password, a short new one, and a reused one', async () => {
    expect((await put({ current: 'nope', next: 'a-new-long-password' })).status).toBe(403);
    expect((await put({ current: 'temporary-pass-1', next: 'short' })).status).toBe(400);
    expect((await put({ current: 'temporary-pass-1', next: 'temporary-pass-1' })).status).toBe(400);
    const s = stored();
    expect(await verifyPassword('temporary-pass-1', s.password_hash, s.salt)).toBe(true);
  });
  it('needs an admin session and the same origin', async () => {
    session = { user: { email: 'buyer@example.com', role: 'customer' } };
    expect((await put({ current: 'temporary-pass-1', next: 'a-new-long-password' })).status).toBe(401);
    session = { user: { email: 'owner@example.com', role: 'admin' } };
    expect((await put({ current: 'temporary-pass-1', next: 'a-new-long-password' }, 'https://evil.example')).status).toBe(403);
  });
});
