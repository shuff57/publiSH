import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { openMemoryDb, d1, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;

vi.mock('@/lib/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/db')>()),
  getD1: () => d1(sqlite),
}));

type Authorize = (c: Record<string, unknown>, req: Request) => Promise<unknown>;
const captured = vi.hoisted(() => ({}) as { authorize?: Authorize });

vi.mock('next-auth', () => ({
  CredentialsSignin: class extends Error {
    code = 'credentials';
  },
  default: () => ({ handlers: {}, auth: () => null, signIn: () => null, signOut: () => null }),
}));
vi.mock('next-auth/providers/credentials', () => ({
  // The password sign-in, not the "handoff" one from publiSH's login page (lib/auth/handoff.ts).
  default: (cfg: { id?: string; authorize: Authorize }) => {
    if (cfg.id === 'unified-credentials') captured.authorize = cfg.authorize;
    return cfg;
  },
}));
vi.mock('next-auth/providers/google', () => ({ default: {} }));

import { TooManyAttemptsError } from '@/lib/auth/config';
import { RATE_POLICIES } from '@/lib/rate-limit';

const req = (ip: string) => new Request('http://x', { headers: { 'cf-connecting-ip': ip } });

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  }
});

const rows = () => (sqlite.prepare('SELECT COUNT(*) AS n FROM rate_limits').all() as { n: number }[])[0];

describe('credentials authorize()', () => {
  it('rejects passwords over 128 chars without touching the DB or counters', async () => {
    const out = await captured.authorize!({ email: 'a@x.com', password: 'x'.repeat(129) }, req('1.1.1.1'));
    expect(out).toBeNull();
    expect(rows().n).toBe(0);
  });

  it('records a failure per wrong password using the request IP, then throws TooManyAttemptsError', async () => {
    const r = req('2.2.2.2');
    for (let i = 0; i < RATE_POLICIES.loginEmail.limit; i++) {
      expect(await captured.authorize!({ email: 'nobody@x.com', password: 'wrong' }, r)).toBeNull();
    }
    const keys = (sqlite.prepare('SELECT key FROM rate_limits').all() as { key: string }[]).map((k) => k.key);
    expect(keys.some((k) => k.startsWith('login:2.2.2.2'))).toBe(true);
    const err = await captured.authorize!({ email: 'nobody@x.com', password: 'wrong' }, r).catch((e) => e);
    expect(err).toBeInstanceOf(TooManyAttemptsError);
    expect((err as TooManyAttemptsError).code).toBe('too_many_attempts');
    // a different IP is still just a wrong password
    expect(await captured.authorize!({ email: 'nobody@x.com', password: 'wrong' }, req('3.3.3.3'))).toBeNull();
  });
});
