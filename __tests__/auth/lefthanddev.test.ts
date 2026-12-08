import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { openMemoryDb, d1, type DatabaseSync } from '../helpers/sqlite-d1';

let sqlite: DatabaseSync;
let dbDown = false;

vi.mock('@/lib/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/db')>()),
  getD1: () => {
    if (dbDown) throw new Error('D1 down');
    return d1(sqlite);
  },
}));

type Cb = (args: Record<string, unknown>) => Promise<unknown>;
type Cfg = { providers: { id?: string }[]; callbacks: { signIn: Cb; jwt: Cb; session: Cb } };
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
import { deleteCustomerAccount } from '@/lib/account-deletion';
import { buildCsp } from '@/lib/security-headers';

const account = { provider: 'lefthanddev', type: 'oidc' };
const signIn = (profile: unknown) => captured.cfg!.callbacks.signIn({ account, profile });
const jwt = (profile: unknown, token: Record<string, unknown> = {}) => captured.cfg!.callbacks.jwt({ token, account, profile }) as Promise<Record<string, unknown> | null>;
const recheck = (token: Record<string, unknown>) => captured.cfg!.callbacks.jwt({ token }) as Promise<Record<string, unknown> | null>;
const rows = (sql: string) => sqlite.prepare(sql).all();

beforeEach(() => {
  dbDown = false;
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  }
  // The site key decides the admin group; pin it so a SITE set elsewhere can't change these tests.
  vi.stubEnv('SITE', '3d4u');
  vi.stubEnv('AUTH_LHD_ADMIN_GROUP', '');
  vi.stubEnv('PASSWORD_LOGIN', '');
  sqlite.exec("INSERT INTO admin_users (email, password_hash, salt) VALUES ('owner@example.com', 'h', 's')");
});

const adminId = () => (rows("SELECT id FROM admin_users WHERE email = 'owner@example.com'")[0] as { id: number }).id;
const adminProfile = { email: 'owner@example.com', email_verified: true, sub: 'abc', groups: ['customers', '3d4u-admin'] };

describe('LeftHandDev sign-in: provider', () => {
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

  it('allows the redirect to login.lefthanddev.com in the CSP', () => {
    expect(buildCsp(false)).toMatch(/form-action [^;]*https:\/\/login\.lefthanddev\.com/);
  });
});

describe('LeftHandDev sign-in: the admin gate', () => {
  it('lets in a verified email on the admin list (any letter case), in the admin group, as admin', async () => {
    expect(await signIn(adminProfile)).toBe(true);
    const token = (await jwt(adminProfile, { customerId: 9, pwdAt: 'x' }))!;
    expect(token).toMatchObject({ id: String(adminId()), email: 'owner@example.com', role: 'admin' });
    expect(token.customerId).toBeUndefined();
    expect(token.pwdAt).toBeUndefined();
    expect(rows('SELECT COUNT(*) AS n FROM customers')).toEqual([{ n: 0 }]);
  });

  it('a verified admin-list email NOT in the admin group is a customer, never an admin', async () => {
    const base = { email: 'owner@example.com', email_verified: true, sub: 'abc' };
    for (const groups of [undefined, [], ['customers'], ['example-admin'], ['3D4U-admin'], '3d4u-admin', [['3d4u-admin']]]) {
      const token = (await jwt({ ...base, groups }))!;
      expect(token).toMatchObject({ role: 'customer', email: 'owner@example.com' });
      expect(token.customerId).toEqual(expect.any(Number));
    }
    // Another site's group works only on that site.
    expect(await lhdAdminFor(d1(sqlite), { ...base, groups: ['example-admin'] }, { SITE: 'example' })).toMatchObject({ id: adminId() });
  });

  it('a verified email in the admin group with NO admin_users row is a customer, and no admin is made', async () => {
    const profile = { email: 'someone@lefthanddev.com', email_verified: true, sub: 'zzz', groups: ['3d4u-admin'] };
    const token = (await jwt(profile))!;
    expect(token).toMatchObject({ role: 'customer', email: 'someone@lefthanddev.com' });
    expect(rows('SELECT COUNT(*) AS n FROM admin_users')).toEqual([{ n: 1 }]);
  });

  it('an admin email that LeftHandDev has not verified is refused outright, not even a customer', async () => {
    for (const email_verified of [false, undefined, 'true', 1, null]) {
      const profile = { email: 'owner@example.com', email_verified, groups: ['3d4u-admin'] };
      expect(await signIn(profile)).toBe(LHD_REFUSED_URL);
      expect(await jwt(profile)).toBeNull();
    }
    // lhdAdminFor is also the site handoff's gate, so it checks on its own, not only behind lhdIdentityFor.
    for (const email_verified of [false, undefined, 'true', 1, null]) {
      expect(await lhdAdminFor(d1(sqlite), { email: 'owner@example.com', email_verified, groups: ['3d4u-admin'] })).toBeNull();
    }
    expect(await lhdAdminFor(d1(sqlite), { email: 'owner@example.com', email_verified: true, groups: ['3d4u-admin'] })).toMatchObject({ id: adminId() });
    expect(await lhdAdminFor(d1(sqlite), null)).toBeNull();
    expect(await lhdAdminFor(d1(sqlite), { email_verified: true, groups: ['3d4u-admin'] })).toBeNull();
    expect(rows('SELECT COUNT(*) AS n FROM customers')).toEqual([{ n: 0 }]);
  });
});

describe('LeftHandDev sign-in: any other verified email is a customer', () => {
  const shopper = { email: 'Ann.Lee@Example.COM', email_verified: true, sub: 's1', name: 'Ann Lee' };

  it('makes a customers row by lower-cased email, verified, with the profile name', async () => {
    expect(await signIn(shopper)).toBe(true);
    const token = (await jwt(shopper, { pwdAt: 'x' }))!;
    const row = rows("SELECT * FROM customers WHERE email = 'ann.lee@example.com'")[0];
    expect(row).toMatchObject({ name: 'Ann Lee', email: 'ann.lee@example.com' });
    expect(row.email_verified_at).toBeTruthy();
    expect(row.password_hash).toBeNull();
    expect(token).toMatchObject({ id: String(row.id), email: 'ann.lee@example.com', role: 'customer', customerId: row.id });
    expect(token.pwdAt).toBeUndefined();
  });

  it('uses the email as the name when the profile has none', async () => {
    await jwt({ email: 'bob@example.com', email_verified: true });
    expect(rows("SELECT name FROM customers WHERE email = 'bob@example.com'")).toEqual([{ name: 'bob@example.com' }]);
  });

  it('finds the same customer on the next sign-in, whatever the letter case', async () => {
    const first = (await jwt(shopper))!;
    const again = (await jwt({ ...shopper, email: 'ANN.LEE@example.com', name: 'Someone Else' }))!;
    expect(again.customerId).toBe(first.customerId);
    expect(rows('SELECT COUNT(*) AS n FROM customers')).toEqual([{ n: 1 }]);
    // Never overwrites what the shop already holds.
    expect(rows('SELECT name FROM customers')).toEqual([{ name: 'Ann Lee' }]);
  });

  it('matches a legacy mixed-case row instead of adding a second one', async () => {
    sqlite.exec("INSERT INTO customers (name, email) VALUES ('Old Ann', 'Ann.Lee@Example.com')");
    const token = (await jwt(shopper))!;
    expect(rows('SELECT COUNT(*) AS n FROM customers')).toEqual([{ n: 1 }]);
    expect(token.customerId).toBe((rows('SELECT id FROM customers')[0] as { id: number }).id);
    expect(rows('SELECT email_verified_at AS v FROM customers')[0].v).toBeTruthy();
  });

  it('claiming a never-verified password row drops that password and its reset links', async () => {
    // register used to make rows without proving the address: whoever set that password may not own the mailbox.
    sqlite.exec(`INSERT INTO customers (name, email, password_hash, salt) VALUES ('Ann', 'ann.lee@example.com', 'h', 's');
      INSERT INTO password_reset_tokens (token, email, expires_at) VALUES ('t1', 'ann.lee@example.com', '2999-01-01');`);
    await jwt(shopper);
    expect(rows('SELECT password_hash, salt FROM customers')[0]).toEqual({ password_hash: null, salt: null });
    expect(rows('SELECT consumed_at AS c FROM password_reset_tokens')[0].c).toBeTruthy();
  });

  it('keeps the password of an already verified row', async () => {
    sqlite.exec("INSERT INTO customers (name, email, password_hash, salt, email_verified_at) VALUES ('Ann', 'ann.lee@example.com', 'h', 's', '2026-01-01')");
    await jwt(shopper);
    expect(rows('SELECT password_hash FROM customers')[0].password_hash).toBe('h');
  });

  it('refuses an unverified or missing email and makes no customer', async () => {
    for (const profile of [
      { ...shopper, email_verified: false },
      { ...shopper, email_verified: undefined },
      { ...shopper, email_verified: 'true' },
      { email_verified: true },
      { email: '   ', email_verified: true },
      { email: 42, email_verified: true },
      null,
    ]) {
      expect(await signIn(profile)).toBe(LHD_REFUSED_URL);
      expect(await jwt(profile)).toBeNull();
    }
    expect(rows('SELECT COUNT(*) AS n FROM customers')).toEqual([{ n: 0 }]);
  });
});

describe('a customer session only lasts while the customers row does', () => {
  const customerToken = async () => (await jwt({ email: 'ann@example.com', email_verified: true, name: 'Ann' }))!;

  it('keeps a customer whose row is there', async () => {
    const t = await customerToken();
    expect(await recheck({ ...t })).toMatchObject({ role: 'customer', customerId: t.customerId });
  });

  it('signs out a customer whose row was removed', async () => {
    const t = await customerToken();
    sqlite.exec('DELETE FROM customers');
    expect(await recheck({ ...t })).toBeNull();
  });

  it('signs out a customer who deleted their account (the row stays as an anonymised stub)', async () => {
    const t = await customerToken();
    expect(await deleteCustomerAccount(d1(sqlite), t.customerId as number)).toEqual({ ok: true });
    expect(await recheck({ ...t })).toBeNull();
  });

  it('signs out a token whose email no longer matches the row, and a customer token with no id', async () => {
    const t = await customerToken();
    expect(await recheck({ ...t, email: 'other@example.com' })).toBeNull();
    expect(await recheck({ role: 'customer', email: 'ann@example.com' })).toBeNull();
  });

  it('fails open when D1 is down (an outage must not sign every customer out)', async () => {
    const t = await customerToken();
    dbDown = true;
    expect(await recheck({ ...t })).toEqual(t);
  });

  it('leaves admin and anonymous tokens alone', async () => {
    const admin = { id: '1', email: 'owner@example.com', role: 'admin' };
    expect(await recheck({ ...admin })).toEqual(admin);
    expect(await recheck({})).toEqual({});
  });

  it('a password-era token still ends when the password was changed after it was issued', async () => {
    sqlite.exec("INSERT INTO customers (id, name, email, password_hash, salt, password_changed_at) VALUES (7, 'P', 'p@example.com', 'h', 's', '2026-02-01 00:00:00')");
    const token = { id: '7', email: 'p@example.com', role: 'customer', customerId: 7 };
    expect(await recheck({ ...token, pwdAt: '2026-02-01 00:00:00' })).toMatchObject({ customerId: 7 });
    expect(await recheck({ ...token, pwdAt: '2026-01-01 00:00:00' })).toBeNull();
    // LeftHandDev tokens carry no pwdAt and are not held to it.
    expect(await recheck({ ...token })).toMatchObject({ customerId: 7 });
  });
});
