// The grace switch: PASSWORD_LOGIN=off (read on every request) ends the old password, Google and
// reset sign-ins; anything else leaves them working. LeftHandDev works either way.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { openMemoryDb, d1, type DatabaseSync } from '../helpers/sqlite-d1';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/db')>()),
  getD1: () => d1(sqlite),
}));

type Cb = (args: Record<string, unknown>) => Promise<unknown>;
type Authorize = (c: Record<string, unknown>, req: Request) => Promise<unknown>;
const captured = vi.hoisted(() => {
  process.env.AUTH_LHD_ID = 'test-client';
  process.env.AUTH_LHD_SECRET = 'test-secret';
  process.env.AUTH_GOOGLE_ID = 'g';
  process.env.AUTH_GOOGLE_SECRET = 'g';
  return {} as { signIn?: Cb; authorize?: Authorize };
});

vi.mock('next-auth', () => ({
  CredentialsSignin: class extends Error {},
  default: (cfg: { callbacks: { signIn: Cb } }) => {
    captured.signIn = cfg.callbacks.signIn;
    return { handlers: {}, auth: async () => null, signIn: () => null, signOut: () => null };
  },
}));
vi.mock('next-auth/providers/credentials', () => ({
  default: (cfg: { id?: string; authorize: Authorize }) => {
    if (cfg.id === 'unified-credentials') captured.authorize = cfg.authorize;
    return cfg;
  },
}));
vi.mock('next-auth/providers/google', () => ({ default: { id: 'google' } }));
vi.mock('@/lib/email/send', () => ({
  sendWelcome: vi.fn(async () => ({ success: true })),
  sendPasswordReset: vi.fn(async () => ({ success: true })),
}));

import { passwordLoginAllowed, PASSWORD_LOGIN_ENDED } from '@/lib/auth/grace';
import { adminByPassword } from '@/lib/auth/handoff';
import { hashPassword } from '@/lib/auth/password';
import { setSiteKey } from '@/lib/site';
import { POST as register } from '@/app/api/auth/register/route';
import { POST as resetRequest } from '@/app/api/auth/password/request/route';
import { POST as resetPassword } from '@/app/api/auth/password/reset/route';
import { PUT as adminPassword } from '@/app/api/admin/password/route';
import { POST as handoff } from '@/app/api/auth/handoff/route';

const SECRET = 'a'.repeat(64);
const db = () => d1(sqlite);
const json = (url: string, body: unknown, headers: Record<string, string> = {}, method = 'POST') =>
  new Request(url, { method, headers: { 'content-type': 'application/json', origin: 'http://localhost:3000', ...headers }, body: JSON.stringify(body) });
const req = (ip = '9.9.9.9') => new Request('http://x', { headers: { 'cf-connecting-ip': ip } });

beforeEach(async () => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  const a = await hashPassword('correct horse');
  sqlite.exec(`INSERT INTO admin_users (email, password_hash, salt) VALUES ('owner@example.com', '${a.hash}', '${a.salt}')`);
  const c = await hashPassword('shopper pass');
  sqlite.exec(`INSERT INTO customers (name, email, password_hash, salt) VALUES ('Ann', 'ann@example.com', '${c.hash}', '${c.salt}')`);
  vi.stubEnv('SITE', '3d4u');
});
afterEach(() => {
  vi.unstubAllEnvs();
  globalThis.__SITE_KEY__ = undefined;
});

const off = () => vi.stubEnv('PASSWORD_LOGIN', 'off');

describe('the switch itself', () => {
  it('is on unless the value is "off" (any letter case, spaces ignored)', () => {
    for (const v of [undefined, '', 'on', 'on ', 'false', '0', 'no', 'offline', 'of']) {
      vi.stubEnv('PASSWORD_LOGIN', v as string);
      expect(passwordLoginAllowed(), String(v)).toBe(true);
    }
    for (const v of ['off', 'OFF', ' Off ']) {
      vi.stubEnv('PASSWORD_LOGIN', v);
      expect(passwordLoginAllowed(), v).toBe(false);
    }
  });

  it('is read on every call, not once at start-up', () => {
    off();
    expect(passwordLoginAllowed()).toBe(false);
    vi.stubEnv('PASSWORD_LOGIN', 'on');
    expect(passwordLoginAllowed()).toBe(true);
  });

  it('can be passed an environment', () => {
    expect(passwordLoginAllowed({ PASSWORD_LOGIN: 'off' })).toBe(false);
    expect(passwordLoginAllowed({})).toBe(true);
  });
});

describe('email + password sign-in', () => {
  it('works while the switch is on', async () => {
    expect(await captured.authorize!({ email: 'Owner@example.com', password: 'correct horse' }, req())).toMatchObject({ role: 'admin', email: 'owner@example.com' });
    expect(await captured.authorize!({ email: 'ann@example.com', password: 'shopper pass' }, req())).toMatchObject({ role: 'customer' });
  });

  it('refuses admins and customers with the right password once it is off, and counts nothing', async () => {
    off();
    expect(await captured.authorize!({ email: 'owner@example.com', password: 'correct horse' }, req())).toBeNull();
    expect(await captured.authorize!({ email: 'ann@example.com', password: 'shopper pass' }, req())).toBeNull();
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM rate_limits').all()).toEqual([{ n: 0 }]);
  });

  it('adminByPassword (the site-owner handoff password path) refuses when off', async () => {
    expect(await adminByPassword(db(), 'owner@example.com', 'correct horse')).toMatchObject({ email: 'owner@example.com' });
    off();
    expect(await adminByPassword(db(), 'owner@example.com', 'correct horse')).toBeNull();
  });
});

describe('Google sign-in', () => {
  const google = { provider: 'google', type: 'oauth' };
  const profile = { email: 'g@example.com', email_verified: true, sub: 'gsub' };
  it('is let through while on and refused when off', async () => {
    expect(await captured.signIn!({ account: google, profile })).toBe(true);
    off();
    expect(await captured.signIn!({ account: google, profile })).toBe(false);
  });
  it('LeftHandDev still signs in when the switch is off', async () => {
    off();
    expect(await captured.signIn!({ account: { provider: 'lefthanddev' }, profile })).toBe(true);
  });
});

describe('register, reset and admin password routes', () => {
  const reg = () => register(json('http://localhost:3000/api/auth/register', { name: 'New', email: 'new@example.com', password: 'longenough1' }));

  it('register: works on, 403 off, and makes no row off', async () => {
    expect((await reg()).status).toBe(200);
    sqlite.exec("DELETE FROM customers WHERE email = 'new@example.com'");
    off();
    const res = await reg();
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe(PASSWORD_LOGIN_ENDED);
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM customers WHERE email = 'new@example.com'").all()).toEqual([{ n: 0 }]);
  });

  it('reset request: works on, 403 off, and sends no mail off', async () => {
    const { sendPasswordReset } = await import('@/lib/email/send');
    const ask = () => resetRequest(json('http://localhost:3000/api/auth/password/request', { email: 'ann@example.com' }));
    expect((await ask()).status).toBe(200);
    expect(sendPasswordReset).toHaveBeenCalledTimes(1);
    off();
    expect((await ask()).status).toBe(403);
    expect(sendPasswordReset).toHaveBeenCalledTimes(1);
  });

  it('reset: works on (a bad token is a 400), 403 off even with a good token', async () => {
    const reset = (token: string) => resetPassword(json('http://localhost:3000/api/auth/password/reset', { token, password: 'brand new pass' }));
    expect((await reset('nope')).status).toBe(400);
    sqlite.exec("INSERT INTO password_reset_tokens (token, email, expires_at) VALUES ('good', 'ann@example.com', '2999-01-01T00:00:00.000Z')");
    off();
    expect((await reset('good')).status).toBe(403);
    expect(sqlite.prepare("SELECT consumed_at FROM password_reset_tokens WHERE token = 'good'").all()).toEqual([{ consumed_at: null }]);
  });

  it('admin password change: 403 off (before anything else), a normal sign-in check on', async () => {
    const put = () => adminPassword(json('http://localhost:3000/api/admin/password', { current: 'a', next: 'a much longer one' }, {}, 'PUT'));
    expect((await put()).status).toBe(401);
    off();
    expect((await put()).status).toBe(403);
  });
});

describe("a hosted site's handoff endpoint", () => {
  const post = (body: unknown) =>
    handoff(json('https://4u3d.lefthanddev.com/api/auth/handoff', body, { 'x-publish-handoff': SECRET, 'x-publish-visitor-ip': '203.0.113.7' }));

  it('answers a password body while on and refuses it (403, no pass) when off', async () => {
    setSiteKey('3d4u');
    vi.stubEnv('PUBLISH_HANDOFF_SECRET', SECRET);
    expect((await post({ email: 'owner@example.com', password: 'correct horse' })).status).toBe(200);
    sqlite.exec('DELETE FROM login_handoffs');
    off();
    expect((await post({ email: 'owner@example.com', password: 'correct horse' })).status).toBe(403);
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM login_handoffs').all()).toEqual([{ n: 0 }]);
  });
});
