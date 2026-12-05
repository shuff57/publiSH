import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { openMemoryDb, d1, type DatabaseSync } from '../helpers/sqlite-d1';
import { RATE_POLICIES } from '@/lib/rate-limit';

let sqlite: DatabaseSync;
const { authPost } = vi.hoisted(() => ({ authPost: vi.fn(async () => new Response('ok')) }));

vi.mock('@/lib/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/db')>()),
  getD1: () => d1(sqlite),
}));
vi.mock('@/lib/auth/config', () => ({ handlers: { GET: async () => new Response('get'), POST: authPost } }));

import { POST } from '@/app/api/auth/[...nextauth]/route';
import { NextRequest } from 'next/server';

const req = (p: string) =>
  new NextRequest(`http://localhost/api/auth/${p}`, { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.50' } });

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  }
  authPost.mockClear();
});

describe('/api/auth POST wrapper (authRoutes policy)', () => {
  it('returns 429 after the policy limit for sign-out and provider routes', async () => {
    const { limit } = RATE_POLICIES.authRoutes;
    for (let i = 0; i < limit; i++) expect((await POST(req('signout'))).status).toBe(200);
    const blocked = await POST(req('signin/google'));
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('Retry-After')).toBeTruthy();
    expect(authPost).toHaveBeenCalledTimes(limit);
  });

  it('does not count or block the credentials callback (it is throttled per attempt in authorize())', async () => {
    const { limit } = RATE_POLICIES.authRoutes;
    for (let i = 0; i < limit + 5; i++) {
      expect((await POST(req('callback/credentials'))).status).toBe(200);
    }
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM rate_limits').all()).toEqual([{ n: 0 }]);
    // and a full credentials burst leaves the budget for other auth routes untouched
    expect((await POST(req('signout'))).status).toBe(200);
  });
});
