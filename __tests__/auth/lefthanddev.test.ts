import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { openMemoryDb, d1, type DatabaseSync } from '../helpers/sqlite-d1';

let sqlite: DatabaseSync;

vi.mock('@/lib/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/db')>()),
  getD1: () => d1(sqlite),
}));

type Cb = (args: Record<string, unknown>) => Promise<unknown>;
type Cfg = { providers: { id?: string }[]; callbacks: { signIn: Cb; jwt: Cb } };
const captured = vi.hoisted(() => {
  // The provider registers only when its secrets are set; set them before config.ts loads.
  process.env.AUTH_LHD_ID = 'test-client';
  process.env.AUTH_LHD_SECRET = 'test-secret';
  return {} as { cfg?: Cfg };
});

vi.mock('next-auth', () => ({
  CredentialsSignin: class extends Error {},
  default: (cfg: Cfg) => {
    captured.cfg = cfg;
    return { handlers: {}, auth: () => null, signIn: () => null, signOut: () => null };
  },
}));
vi.mock('next-auth/providers/credentials', () => ({ default: (c: object) => ({ id: 'unified-credentials', ...c }) }));
vi.mock('next-auth/providers/google', () => ({ default: { id: 'google' } }));

import '@/lib/auth/config';
import { isLhdAuthEnabled, lhdAdminFor, lhdAdminGroup, LHD_ISSUER, LHD_REFUSED_URL, lhdProvider } from '@/lib/auth/lefthanddev';
import { buildCsp } from '@/lib/security-headers';

const account = { provider: 'lefthanddev', type: 'oidc' };

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  }
  // The site key decides the admin group; pin it so a SITE set elsewhere can't change these tests.
  vi.stubEnv('SITE', '3d4u');
  vi.stubEnv('AUTH_LHD_ADMIN_GROUP', '');
  sqlite.exec("INSERT INTO admin_users (email, password_hash, salt) VALUES ('owner@example.com', 'h', 's')");
});

const adminId = () =>
  (sqlite.prepare("SELECT id FROM admin_users WHERE email = 'owner@example.com'").all()[0] as { id: number }).id;

describe('LeftHandDev sign-in', () => {
  it('registers only when both secrets are set', () => {
    expect(captured.cfg!.providers.map((p) => p.id)).toContain('lefthanddev');
    expect(isLhdAuthEnabled({})).toBe(false);
    expect(isLhdAuthEnabled({ AUTH_LHD_ID: 'x' })).toBe(false);
    expect(isLhdAuthEnabled({ AUTH_LHD_ID: 'x', AUTH_LHD_SECRET: 'y' })).toBe(true);
  });

  it("points at Rauthy's exact issuer and asks for PKCE", () => {
    const p = lhdProvider({ AUTH_LHD_ID: 'x', AUTH_LHD_SECRET: 'y' });
    expect(p.issuer).toBe(LHD_ISSUER);
    expect(LHD_ISSUER.endsWith('/')).toBe(true);
    expect(p.checks).toContain('pkce');
    // Rauthy only puts groups in the ID token when asked (and when it is a default scope of the client).
    expect(p.authorization.params.scope.split(' ')).toEqual(expect.arrayContaining(['openid', 'email', 'groups']));
  });

  it("names each site's admin group after the site, unless overridden", () => {
    expect(lhdAdminGroup({ SITE: '3d4u' })).toBe('3d4u-admin');
    expect(lhdAdminGroup({ SITE: 'example' })).toBe('example-admin');
    expect(lhdAdminGroup({})).toBe('3d4u-admin');
    expect(lhdAdminGroup({ SITE: 'example', AUTH_LHD_ADMIN_GROUP: 'shop-staff' })).toBe('shop-staff');
  });

  it('lets in a verified email on the admin list (any letter case), in the admin group, as admin', async () => {
    const profile = { email: 'owner@example.com', email_verified: true, sub: 'abc', groups: ['customers', '3d4u-admin'] };
    expect(await captured.cfg!.callbacks.signIn({ account, profile })).toBe(true);
    const token = (await captured.cfg!.callbacks.jwt({ token: { customerId: 9, pwdAt: 'x' }, account, profile })) as Record<string, unknown>;
    expect(token).toMatchObject({ id: String(adminId()), email: 'owner@example.com', role: 'admin' });
    expect(token.customerId).toBeUndefined();
    expect(token.pwdAt).toBeUndefined();
  });

  it('refuses an email that is not on the admin list, and makes no customer', async () => {
    const profile = { email: 'someone@lefthanddev.com', email_verified: true, sub: 'zzz', groups: ['3d4u-admin'] };
    expect(await captured.cfg!.callbacks.signIn({ account, profile })).toBe(LHD_REFUSED_URL);
    expect(await captured.cfg!.callbacks.jwt({ token: {}, account, profile })).toBeNull();
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM customers').all()).toEqual([{ n: 0 }]);
  });

  it('refuses an admin email that LeftHandDev has not verified', async () => {
    for (const email_verified of [false, undefined, 'true']) {
      const profile = { email: 'owner@example.com', email_verified, groups: ['3d4u-admin'] };
      expect(await captured.cfg!.callbacks.signIn({ account, profile })).toBe(LHD_REFUSED_URL);
    }
    expect(await lhdAdminFor(d1(sqlite), null)).toBeNull();
    expect(await lhdAdminFor(d1(sqlite), { email_verified: true, groups: ['3d4u-admin'] })).toBeNull();
  });

  it('refuses a verified admin email that is not in the admin group (an email match alone is not enough)', async () => {
    const base = { email: 'owner@example.com', email_verified: true, sub: 'abc' };
    for (const groups of [undefined, [], ['customers'], ['example-admin'], ['3D4U-admin'], '3d4u-admin', [['3d4u-admin']]]) {
      const profile = { ...base, groups };
      expect(await captured.cfg!.callbacks.signIn({ account, profile })).toBe(LHD_REFUSED_URL);
      expect(await captured.cfg!.callbacks.jwt({ token: {}, account, profile })).toBeNull();
    }
    // Another site's group works only on that site.
    expect(await lhdAdminFor(d1(sqlite), { ...base, groups: ['example-admin'] }, { SITE: 'example' })).toMatchObject({ id: adminId() });
  });

  it('allows the redirect to login.lefthanddev.com in the CSP', () => {
    expect(buildCsp(false)).toMatch(/form-action [^;]*https:\/\/login\.lefthanddev\.com/);
  });
});
