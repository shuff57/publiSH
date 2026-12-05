import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { openMemoryDb, d1, type DatabaseSync } from '../helpers/sqlite-d1';

let sqlite: DatabaseSync;
let session: unknown;

vi.mock('@/lib/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/db')>()),
  getD1: () => d1(sqlite),
}));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));
vi.mock('@/lib/email/send', () => ({
  sendReviewReportAlert: vi.fn(),
  sendWelcome: vi.fn(),
  sendPasswordReset: vi.fn(),
  sendContactMessageAlert: vi.fn(() => Promise.resolve()),
}));

import { RATE_POLICIES, checkRateLimit, clientIp, isRateLimited, type RatePolicyName } from '@/lib/rate-limit';
import { releaseLoginAttempt, reserveLoginAttempt } from '@/lib/auth/login-limit';
import { POST as register } from '@/app/api/auth/register/route';
import { POST as passwordRequest } from '@/app/api/auth/password/request/route';
import { POST as passwordReset } from '@/app/api/auth/password/reset/route';
import { POST as checkout } from '@/app/api/checkout/session/route';
import { POST as privacyRequest } from '@/app/api/privacy/request/route';
import { POST as privacyConfirm } from '@/app/api/privacy/confirm/route';
import { POST as accountDelete } from '@/app/api/account/delete/route';
import { tooManyRequests } from '@/lib/rate-limit';

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  }
  session = { user: { customerId: 1 } };
});

const IP = '203.0.113.7';
const post = (body: string, headers: Record<string, string> = {}) =>
  new Request('http://localhost/x', {
    method: 'POST',
    body,
    headers: { origin: 'http://localhost:3000', 'cf-connecting-ip': IP, ...headers },
  });

describe('checkRateLimit', () => {
  it('allows `limit` hits then blocks, per policy, with a Retry-After', async () => {
    const db = d1(sqlite);
    for (const name of Object.keys(RATE_POLICIES) as RatePolicyName[]) {
      const { limit, windowSec } = RATE_POLICIES[name];
      for (let i = 0; i < limit; i++) {
        expect((await checkRateLimit(db, name, 'ip-a', 1_000_000_000)).allowed).toBe(true);
      }
      const blocked = await checkRateLimit(db, name, 'ip-a', 1_000_000_000 + 5_000);
      expect(blocked.allowed).toBe(false);
      expect(blocked.retryAfterSec).toBe(windowSec - 5);
      // another client is unaffected
      expect((await checkRateLimit(db, name, 'ip-b', 1_000_000_000)).allowed).toBe(true);
    }
  });

  it('starts a fresh window after windowSec', async () => {
    const db = d1(sqlite);
    const { limit, windowSec } = RATE_POLICIES.contact;
    for (let i = 0; i <= limit; i++) await checkRateLimit(db, 'contact', 'ip', 2_000_000_000);
    expect((await checkRateLimit(db, 'contact', 'ip', 2_000_000_000 + 1000)).allowed).toBe(false);
    expect((await checkRateLimit(db, 'contact', 'ip', 2_000_000_000 + windowSec * 1000)).allowed).toBe(true);
  });

  it('fails open when the counter store is broken', async () => {
    sqlite.exec('DROP TABLE rate_limits');
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await checkRateLimit(d1(sqlite), 'login', 'ip')).allowed).toBe(true);
    spy.mockRestore();
  });
});

describe('clientIp', () => {
  const req = (h: Record<string, string>) => new Request('http://x', { headers: h });

  it('prefers cf-connecting-ip', () => {
    expect(clientIp(req({ 'cf-connecting-ip': '1.1.1.1', 'x-forwarded-for': '2.2.2.2' }))).toBe('1.1.1.1');
  });

  it('accepts x-forwarded-for outside production only', () => {
    expect(clientIp(req({ 'x-forwarded-for': '2.2.2.2, 3.3.3.3' }))).toBe('2.2.2.2');
    vi.stubEnv('NODE_ENV', 'production');
    expect(clientIp(req({ 'x-forwarded-for': '2.2.2.2' }))).toBeNull();
    vi.unstubAllEnvs();
  });

  it('returns null with no headers, and the limiter does not share an "unknown" bucket', async () => {
    expect(clientIp(req({}))).toBeNull();
    for (let i = 0; i < RATE_POLICIES.register.limit + 5; i++) {
      const res = await register(new Request('http://x', { method: 'POST', body: '{}', headers: { origin: 'http://localhost:3000' } }));
      expect(res.status).toBe(400);
    }
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM rate_limits').all()).toEqual([{ n: 0 }]);
  });
});

describe('isRateLimited', () => {
  it('reads without counting, blocks at the limit, and frees after the window', async () => {
    const db = d1(sqlite);
    const { limit, windowSec } = RATE_POLICIES.loginEmail;
    expect((await isRateLimited(db, 'loginEmail', 's', 5_000_000_000)).allowed).toBe(true);
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM rate_limits').all()).toEqual([{ n: 0 }]);
    for (let i = 0; i < limit; i++) await checkRateLimit(db, 'loginEmail', 's', 5_000_000_000);
    const r = await isRateLimited(db, 'loginEmail', 's', 5_000_000_000 + 1000);
    expect(r).toEqual({ allowed: false, retryAfterSec: windowSec - 1 });
    expect((await isRateLimited(db, 'loginEmail', 's', 5_000_000_000 + windowSec * 1000)).allowed).toBe(true);
  });
});

describe('reserveLoginAttempt / releaseLoginAttempt', () => {
  const now = 3_000_000_000;
  const req = (ip: string) => new Request('http://x', { headers: { 'cf-connecting-ip': ip } });

  it('concurrent guesses cannot exceed the cap (slots are taken atomically)', async () => {
    const db = d1(sqlite);
    const cap = RATE_POLICIES.loginEmail.limit;
    const results = await Promise.all(
      Array.from({ length: cap + 12 }, () => reserveLoginAttempt(db, req('6.6.6.6'), 'victim@x.com', now))
    );
    expect(results.filter(Boolean)).toHaveLength(cap);
  });

  it('refunds the slot after a successful login so successes do not use the budget', async () => {
    const db = d1(sqlite);
    for (let i = 0; i < 50; i++) {
      expect(await reserveLoginAttempt(db, req('9.9.9.9'), 'a@x.com', now)).toBe(true);
      await releaseLoginAttempt(db, req('9.9.9.9'), 'a@x.com');
    }
    const counts = (sqlite.prepare('SELECT count FROM rate_limits').all() as { count: number }[]).map((r) => r.count);
    expect(counts.every((c) => c === 0)).toBe(true);
  });

  it('locks only the guessing IP for a given email, not the victim elsewhere', async () => {
    const db = d1(sqlite);
    for (let i = 0; i < RATE_POLICIES.loginEmail.limit; i++) {
      expect(await reserveLoginAttempt(db, req('6.6.6.6'), 'victim@x.com', now)).toBe(true);
    }
    expect(await reserveLoginAttempt(db, req('6.6.6.6'), 'victim@x.com', now)).toBe(false);
    expect(await reserveLoginAttempt(db, req('5.5.5.5'), 'victim@x.com', now)).toBe(true);
    expect(await reserveLoginAttempt(db, req('6.6.6.6'), 'other@x.com', now)).toBe(true);
    const keys = (sqlite.prepare('SELECT key FROM rate_limits').all() as { key: string }[]).map((r) => r.key);
    expect(keys.some((k) => k.includes('victim@x.com'))).toBe(false);
  });

  it('blocked attempts from one IP never count toward the all-IPs email counter', async () => {
    const db = d1(sqlite);
    const any = RATE_POLICIES.loginEmailAny.limit;
    for (let i = 0; i < any * 2; i++) await reserveLoginAttempt(db, req('6.6.6.6'), 'victim@x.com', now);
    const row = (sqlite.prepare("SELECT key, count FROM rate_limits WHERE key LIKE 'loginEmailAny:%'").all() as { count: number }[])[0];
    expect(row?.count).toBe(RATE_POLICIES.loginEmail.limit);
    // the victim can still sign in from another address
    expect(await reserveLoginAttempt(db, req('5.5.5.5'), 'victim@x.com', now)).toBe(true);
    // same for the per-IP block
    for (let i = 0; i < RATE_POLICIES.login.limit + 10; i++) {
      await reserveLoginAttempt(db, req('8.8.8.8'), `v${i}@x.com`, now);
    }
    const sum = (sqlite.prepare("SELECT SUM(count) AS n FROM rate_limits WHERE key LIKE 'loginEmailAny:%'").all() as { n: number }[])[0];
    expect(sum.n).toBe(RATE_POLICIES.loginEmail.limit + 1 + RATE_POLICIES.login.limit);
  });

  it('caps attempts per IP across emails and per email across IPs', async () => {
    const db = d1(sqlite);
    for (let i = 0; i < RATE_POLICIES.login.limit; i++) {
      await reserveLoginAttempt(db, req('7.7.7.7'), `u${i}@x.com`, now);
    }
    expect(await reserveLoginAttempt(db, req('7.7.7.7'), 'fresh@x.com', now)).toBe(false);
    for (let i = 0; i < RATE_POLICIES.loginEmailAny.limit; i++) {
      await reserveLoginAttempt(db, req(`4.4.${i}.1`), 'target@x.com', now);
    }
    expect(await reserveLoginAttempt(db, req('3.3.3.3'), 'target@x.com', now)).toBe(false);
  });

  it('with no trustworthy IP only the per-email backstop applies', async () => {
    const db = d1(sqlite);
    await reserveLoginAttempt(db, new Request('http://x'), 'n@x.com', now);
    const keys = (sqlite.prepare('SELECT key FROM rate_limits').all() as { key: string }[]).map((r) => r.key);
    expect(keys).toHaveLength(1);
    expect(keys[0].startsWith('loginEmailAny:')).toBe(true);
  });

  it('fails open when the counter table is missing', async () => {
    sqlite.exec('DROP TABLE rate_limits');
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await reserveLoginAttempt(d1(sqlite), req('1.2.3.4'), 'a@x.com', now)).toBe(true);
    spy.mockRestore();
  });
});

describe('route-level fail-open', () => {
  it('limitByIp allows requests when the counter store is broken', async () => {
    sqlite.exec('DROP TABLE rate_limits');
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    for (let i = 0; i < RATE_POLICIES.register.limit + 3; i++) {
      expect((await register(post('{}'))).status).toBe(400);
    }
    spy.mockRestore();
  });
});

describe('routes return 429 once over the limit', () => {
  const routes: [string, RatePolicyName, () => Promise<Response>][] = [
    ['register', 'register', () => register(post('{}'))],
    ['password request', 'passwordRequest', () => passwordRequest(post('{}'))],
    ['password reset', 'passwordReset', () => passwordReset(post('{}'))],
    ['privacy request', 'privacyRequest', () => privacyRequest(post('{}'))],
    ['privacy confirm', 'privacyConfirm', () => privacyConfirm(post(''))],
    ['checkout', 'checkout', () => checkout(post('not json'))],
  ];

  it.each(routes)('%s', async (_n, policy, call) => {
    const { limit } = RATE_POLICIES[policy];
    for (let i = 0; i < limit; i++) {
      const res = await call();
      expect(res.status).not.toBe(429);
    }
    const res = await call();
    expect(res.status).toBe(429);
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
  });

  it('keys by client IP: a different IP is not blocked', async () => {
    for (let i = 0; i <= RATE_POLICIES.register.limit; i++) await register(post('{}'));
    expect((await register(post('{}'))).status).toBe(429);
    const other = await register(post('{}', { 'cf-connecting-ip': '198.51.100.9' }));
    expect(other.status).toBe(400);
  });
});

describe('limit placement with real bodies', () => {

  it('password reset with a bad token is 400 until the limit, then 429 (limit runs before the token lookup)', async () => {
    const body = JSON.stringify({ token: 'nope', password: 'longenough1' });
    for (let i = 0; i < RATE_POLICIES.passwordReset.limit; i++) {
      expect((await passwordReset(post(body))).status).toBe(400);
    }
    expect((await passwordReset(post(body))).status).toBe(429);
  });
});

describe('input caps', () => {
  it('register rejects passwords over 128 characters', async () => {
    const res = await register(
      post(JSON.stringify({ name: 'A', email: 'a@b.co', password: 'x'.repeat(129) }))
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(/128/);
  });
});


describe('429 body and the remaining write routes', () => {
  it('tooManyRequests tells the user how long to wait and mentions shared networks', async () => {
    const res = tooManyRequests(600);
    expect(res.status).toBe(429);
    expect(res.headers.get('Retry-After')).toBe('600');
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/10 minute/);
    expect(body.error).toMatch(/shared school or office/);
  });

  it('account/delete returns 429 once used up', async () => {
    session = { user: { customerId: 1, role: 'customer', email: 'a@x.com' } };
    const db = d1(sqlite);
    for (let i = 0; i < RATE_POLICIES.accountDelete.limit; i++) await checkRateLimit(db, 'accountDelete', IP);
    const res = await accountDelete(post('{}', { host: 'localhost:3000' }));
    expect(res.status).toBe(429);
  });
});
