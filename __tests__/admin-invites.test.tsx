// Admin → Settings → Admins (lib/admin-invites.ts, migration 0104): a signed-in admin invites an email address, the
// invited person chooses their own password from a one-time link (hashed token, 24 hours, single use) and becomes an
// admin; an admin can remove another, never themselves and never the last one. Made-up sites only.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let sqlite: DatabaseSync;
let session: unknown = null;
const sent = vi.hoisted(() => ({ invites: [] as { email: string; token: string }[], fail: false }));
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));
vi.mock('@/lib/email/send', async (orig) => ({
  ...(await orig<typeof import('@/lib/email/send')>()),
  sendAdminInvite: async (email: string, token: string) => {
    sent.invites.push({ email, token });
    return sent.fail ? { success: false } : { success: true };
  },
}));

const invites = await import('@/lib/admin-invites');
const admins = await import('@/app/api/admin/admins/route');
const one = await import('@/app/api/admin/admins/[id]/route');
const accept = await import('@/app/api/auth/admin-invite/route');
const cancel = await import('@/app/api/admin/admins/invites/route');
const { adminByPassword } = await import('@/lib/auth/handoff');
const { setSiteKey } = await import('@/lib/site');

const HOME = 'https://testclub.lefthanddev.com';
const sha = async (s: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');
let ip = 1;
const req = (url: string, method: string, body?: unknown, origin: string | null = HOME) =>
  new Request(`${HOME}${url}`, { method, headers: { 'content-type': 'application/json', 'x-forwarded-for': `198.51.100.${ip}`, ...(origin ? { origin } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const rows = (sql: string, ...a: unknown[]) => sqlite.prepare(sql).all(...a) as Record<string, unknown>[];
const ctx = (id: number | string) => ({ params: Promise.resolve({ id: String(id) }) });
const signedIn = (id: number, email: string) => (session = { user: { id: String(id), email, role: 'admin' } });

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  sqlite.exec("INSERT INTO admin_users (id, email, password_hash, salt) VALUES (1, 'first@example.com', 'h', 's')");
  process.env.AUTH_URL = HOME;
  setSiteKey('testclub');
  signedIn(1, 'first@example.com');
  sent.invites = [];
  sent.fail = false;
  ip++;
});
afterEach(() => {
  delete process.env.AUTH_URL;
  vi.unstubAllEnvs();
  setSiteKey(undefined);
});

describe('the rules (lib/admin-invites.ts)', () => {
  it('keeps only the token’s hash; a new invite for the same address replaces the old one', async () => {
    const a = await invites.createInvite(d1(sqlite), 'new@example.com', 'first@example.com');
    if (!a.ok) throw new Error('no invite');
    expect(a.token).toMatch(/^[0-9a-f]{64}$/);
    expect(rows('SELECT token_hash FROM admin_invites')).toEqual([{ token_hash: await sha(a.token) }]);
    expect(JSON.stringify(rows('SELECT * FROM admin_invites'))).not.toContain(a.token);
    const b = await invites.createInvite(d1(sqlite), 'new@example.com', 'first@example.com');
    if (!b.ok) throw new Error('no invite');
    expect(await invites.inviteFor(d1(sqlite), a.token)).toBeNull();
    expect(await invites.inviteFor(d1(sqlite), b.token)).toEqual({ email: 'new@example.com' });
    expect(await invites.createInvite(d1(sqlite), 'first@example.com', 'x')).toEqual({ ok: false, error: 'already_admin' });
  });

  it('a link works once, for 24 hours, with a password of 10 to 128 characters', async () => {
    const now = 1_000_000;
    const a = await invites.createInvite(d1(sqlite), 'new@example.com', 'first@example.com', now);
    if (!a.ok) throw new Error('no invite');
    expect(await invites.acceptInvite(d1(sqlite), a.token, 'short', now)).toEqual({ ok: false, error: 'short' });
    expect(await invites.acceptInvite(d1(sqlite), a.token, 'x'.repeat(129), now)).toEqual({ ok: false, error: 'long' });
    expect(await invites.acceptInvite(d1(sqlite), 'f'.repeat(64), 'long enough pw', now)).toEqual({ ok: false, error: 'invalid' });
    expect(await invites.acceptInvite(d1(sqlite), 'nothex', 'long enough pw', now)).toEqual({ ok: false, error: 'invalid' });
    expect(await invites.acceptInvite(d1(sqlite), a.token, 'long enough pw', now + invites.INVITE_TTL_SEC)).toEqual({ ok: false, error: 'invalid' });
    expect(await invites.acceptInvite(d1(sqlite), a.token, 'long enough pw', now + 60)).toEqual({ ok: true, email: 'new@example.com' });
    expect(await invites.acceptInvite(d1(sqlite), a.token, 'another password', now + 61)).toEqual({ ok: false, error: 'invalid' });
    // The new admin signs in with the password they chose (the ordinary password sign-in, lib/auth/handoff.ts).
    expect(await adminByPassword(d1(sqlite), 'new@example.com', 'long enough pw')).toMatchObject({ email: 'new@example.com' });
    expect(await adminByPassword(d1(sqlite), 'new@example.com', 'another password')).toBeNull();
  });

  it('two uses of one link at the same moment make one admin (the claim decides)', async () => {
    const a = await invites.createInvite(d1(sqlite), 'race@example.com', 'first@example.com');
    if (!a.ok) throw new Error('no invite');
    const both = await Promise.all([invites.acceptInvite(d1(sqlite), a.token, 'first password!'), invites.acceptInvite(d1(sqlite), a.token, 'second password')]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(both.filter((r) => !r.ok)).toEqual([{ ok: false, error: 'invalid' }]);
    expect(rows("SELECT email FROM admin_users WHERE email = 'race@example.com'")).toHaveLength(1);
  });

  it('if another request claims the link between this one’s check and its claim, this one makes nothing', async () => {
    const a = await invites.createInvite(d1(sqlite), 'late@example.com', 'first@example.com');
    if (!a.ok) throw new Error('no invite');
    const real = d1(sqlite);
    // The other request wins: just before this one's claim, the link is used.
    const racing = { ...real, prepare: (sql: string) => {
      if (sql.startsWith('UPDATE admin_invites SET used_at')) sqlite.exec('UPDATE admin_invites SET used_at = 1');
      return real.prepare(sql);
    } } as unknown as D1Database;
    expect(await invites.acceptInvite(racing, a.token, 'a long password')).toEqual({ ok: false, error: 'invalid' });
    expect(rows("SELECT email FROM admin_users WHERE email = 'late@example.com'")).toHaveLength(0);
  });

  it('removing: never yourself, never the last one, and an unknown id is missing', async () => {
    sqlite.exec("INSERT INTO admin_users (id, email, password_hash, salt) VALUES (2, 'second@example.com', 'h', 's')");
    expect(await invites.removeAdmin(d1(sqlite), 1, 1)).toEqual({ ok: false, error: 'self' });
    expect(await invites.removeAdmin(d1(sqlite), 9, 1)).toEqual({ ok: false, error: 'missing' });
    expect(await invites.removeAdmin(d1(sqlite), 2, 1)).toEqual({ ok: true });
    // The platform owner (id 0, no row) can't remove the last one either.
    expect(await invites.removeAdmin(d1(sqlite), 1, 0)).toEqual({ ok: false, error: 'last' });
    expect(rows('SELECT id FROM admin_users')).toEqual([{ id: 1 }]);
  });

  it('removing an admin takes back the invites they sent and nobody used; a refused removal takes nothing', async () => {
    sqlite.exec("INSERT INTO admin_users (id, email, password_hash, salt) VALUES (2, 'Rogue@Example.com', 'h', 's')");
    const a = await invites.createInvite(d1(sqlite), 'friend@example.com', 'rogue@example.com');
    const b = await invites.createInvite(d1(sqlite), 'other@example.com', 'first@example.com');
    if (!a.ok || !b.ok) throw new Error('no invite');
    const used = await invites.createInvite(d1(sqlite), 'already@example.com', 'rogue@example.com');
    if (!used.ok) throw new Error('no invite');
    await invites.acceptInvite(d1(sqlite), used.token, 'a long password');
    expect(await invites.removeAdmin(d1(sqlite), 2, 1)).toEqual({ ok: true });
    expect(await invites.inviteFor(d1(sqlite), a.token)).toBeNull();
    expect(await invites.inviteFor(d1(sqlite), b.token)).toEqual({ email: 'other@example.com' });
    expect(rows("SELECT email FROM admin_invites WHERE email = 'already@example.com'")).toHaveLength(1);
    // The last admin can't be removed, and their invites stay.
    sqlite.exec("DELETE FROM admin_users WHERE id <> 1");
    const c = await invites.createInvite(d1(sqlite), 'third@example.com', 'first@example.com');
    if (!c.ok) throw new Error('no invite');
    expect(await invites.removeAdmin(d1(sqlite), 1, 0)).toEqual({ ok: false, error: 'last' });
    expect(await invites.inviteFor(d1(sqlite), c.token)).toEqual({ email: 'third@example.com' });
  });

  it('a waiting invite can be cancelled: its link stops working', async () => {
    const a = await invites.createInvite(d1(sqlite), 'new@example.com', 'first@example.com');
    if (!a.ok) throw new Error('no invite');
    expect(await invites.cancelInvite(d1(sqlite), 'new@example.com')).toBe(true);
    expect(await invites.inviteFor(d1(sqlite), a.token)).toBeNull();
    expect(await invites.cancelInvite(d1(sqlite), 'new@example.com')).toBe(false);
  });

  it('if the admin row can’t be made after the claim, the link is given back and the answer is plain', async () => {
    const a = await invites.createInvite(d1(sqlite), 'retry@example.com', 'first@example.com');
    if (!a.ok) throw new Error('no invite');
    const real = d1(sqlite);
    const broken = { ...real, prepare: (sql: string) => {
      if (sql.startsWith('INSERT INTO admin_users')) throw new Error('UNIQUE constraint failed');
      return real.prepare(sql);
    } } as unknown as D1Database;
    expect(await invites.acceptInvite(broken, a.token, 'a long password')).toEqual({ ok: false, error: 'failed' });
    expect(await invites.inviteFor(d1(sqlite), a.token)).toEqual({ email: 'retry@example.com' });
    expect(await invites.acceptInvite(d1(sqlite), a.token, 'a long password')).toEqual({ ok: true, email: 'retry@example.com' });
  });

  // A database whose admin_users INSERT runs `during` first (another admin acting mid-try), then fails, or commits then fails.
  const failingInsert = (during: () => Promise<unknown> | void, commitFirst = false) => {
    const real = d1(sqlite);
    return { ...real, prepare: (sql: string) => {
      const stmt = real.prepare(sql);
      if (!sql.startsWith('INSERT INTO admin_users')) return stmt;
      return { ...stmt, bind: (...a: unknown[]) => ({ run: async () => {
        if (commitFirst) await stmt.bind(...a).run();
        await during();
        throw new Error('insert failed');
      } }) };
    } } as unknown as D1Database;
  };

  it('an invite cancelled while a try at it fails is never given back (#98 follow-up)', async () => {
    const a = await invites.createInvite(d1(sqlite), 'mid@example.com', 'first@example.com');
    if (!a.ok) throw new Error('no invite');
    const db = failingInsert(() => invites.cancelInvite(d1(sqlite), 'mid@example.com'));
    expect(await invites.acceptInvite(db, a.token, 'a long password')).toEqual({ ok: false, error: 'failed' });
    expect(await invites.inviteFor(d1(sqlite), a.token)).toBeNull();
    expect(rows("SELECT * FROM admin_invites WHERE email = 'mid@example.com'")).toHaveLength(0);
  });

  it('an invite whose sender is removed while a try at it fails is never given back', async () => {
    sqlite.exec("INSERT INTO admin_users (id, email, password_hash, salt) VALUES (2, 'sender@example.com', 'h', 's')");
    const a = await invites.createInvite(d1(sqlite), 'mid@example.com', 'sender@example.com');
    if (!a.ok) throw new Error('no invite');
    const db = failingInsert(() => invites.removeAdmin(d1(sqlite), 2, 1));
    expect(await invites.acceptInvite(db, a.token, 'a long password')).toEqual({ ok: false, error: 'failed' });
    expect(await invites.inviteFor(d1(sqlite), a.token)).toBeNull();
    // The removal itself took the claimed invite away, not only the give-back's checks.
    expect(rows("SELECT * FROM admin_invites WHERE email = 'mid@example.com'")).toHaveLength(0);
  });

  it('an insert that commits and then throws keeps its invite used: no live link to re-admin someone after removal', async () => {
    const a = await invites.createInvite(d1(sqlite), 'twice@example.com', 'first@example.com');
    if (!a.ok) throw new Error('no invite');
    expect(await invites.acceptInvite(failingInsert(() => {}, true), a.token, 'a long password')).toEqual({ ok: false, error: 'failed' });
    expect(await invites.inviteFor(d1(sqlite), a.token)).toBeNull();
    const id = (rows("SELECT id FROM admin_users WHERE email = 'twice@example.com'")[0] as { id: number }).id;
    expect(await invites.removeAdmin(d1(sqlite), id, 1)).toEqual({ ok: true });
    expect(await invites.acceptInvite(d1(sqlite), a.token, 'a long password')).toEqual({ ok: false, error: 'invalid' });
  });

  it('an invite the platform owner sent (no row of their own) isn’t given back after a failed try', async () => {
    const a = await invites.createInvite(d1(sqlite), 'fromowner@example.com', 'owner@lefthanddev.com');
    if (!a.ok) throw new Error('no invite');
    expect(await invites.acceptInvite(failingInsert(() => {}), a.token, 'a long password')).toEqual({ ok: false, error: 'failed' });
    expect(await invites.inviteFor(d1(sqlite), a.token)).toBeNull();
  });

  it('removal still works without migration 0104 (no invites to take back)', async () => {
    sqlite.exec("INSERT INTO admin_users (id, email, password_hash, salt) VALUES (2, 'second@example.com', 'h', 's')");
    sqlite.exec('DROP TABLE admin_invites');
    expect(await invites.removeAdmin(d1(sqlite), 2, 1)).toEqual({ ok: true });
    expect(rows('SELECT id FROM admin_users')).toEqual([{ id: 1 }]);
  });

  it('the Admins card’s list fails soft without migration 0104 (Settings never 500s)', async () => {
    sqlite.exec('DROP TABLE admin_invites');
    expect(await invites.adminsOverview(d1(sqlite))).toEqual({ admins: [{ id: 1, email: 'first@example.com' }], invites: [] });
  });

  it('cleans an address, or refuses it', () => {
    expect(invites.cleanEmail('  New@Example.COM ')).toBe('new@example.com');
    for (const e of ['', 'no-at', 'a@b', 'a b@example.com', '<a>@example.com', 'x'.repeat(250) + '@example.com', 42]) expect(invites.cleanEmail(e), String(e)).toBeNull();
  });
});

describe('inviting (POST /api/admin/admins)', () => {
  it('a signed-in admin invites an address: the link’s token goes only in the email', async () => {
    const res = await admins.POST(req('/api/admin/admins', 'POST', { email: ' New@Example.com ' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, data: { invited: 'new@example.com' } });
    expect(sent.invites).toHaveLength(1);
    expect(sent.invites[0].email).toBe('new@example.com');
    expect(rows('SELECT email, invited_by, token_hash FROM admin_invites')).toEqual([{ email: 'new@example.com', invited_by: 'first@example.com', token_hash: await sha(sent.invites[0].token) }]);
  });

  it('refused without an admin, from another page, while passwords are off, for a bad or existing address, and when the email fails', async () => {
    session = { user: { id: '3', email: 'c@example.com', role: 'customer' } };
    expect((await admins.POST(req('/api/admin/admins', 'POST', { email: 'a@example.com' }))).status).toBe(401);
    signedIn(1, 'first@example.com');
    expect((await admins.POST(req('/api/admin/admins', 'POST', { email: 'a@example.com' }, 'https://evil.example'))).status).toBe(403);
    vi.stubEnv('PASSWORD_LOGIN', 'off');
    expect((await admins.POST(req('/api/admin/admins', 'POST', { email: 'a@example.com' }))).status).toBe(403);
    vi.unstubAllEnvs();
    expect((await admins.POST(req('/api/admin/admins', 'POST', { email: 'nope' }))).status).toBe(400);
    expect((await admins.POST(req('/api/admin/admins', 'POST', { email: 'first@example.com' }))).status).toBe(409);
    sent.fail = true;
    expect((await admins.POST(req('/api/admin/admins', 'POST', { email: 'b@example.com' }))).status).toBe(502);
  });

  it('is rate-limited per visitor', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 11; i++) codes.push((await admins.POST(req('/api/admin/admins', 'POST', { email: `p${i}@example.com` }))).status);
    expect(codes.slice(0, 10).every((c) => c === 200)).toBe(true);
    expect(codes[10]).toBe(429);
  });

  it('the list fails soft without migration 0104', async () => {
    sqlite.exec('DROP TABLE admin_invites');
    const res = await admins.GET();
    expect(res.status).toBe(200);
    expect(((await res.json()) as { data: { invites: unknown[] } }).data.invites).toEqual([]);
  });

  it('lists the admins and the waiting invites, ids and emails only', async () => {
    await admins.POST(req('/api/admin/admins', 'POST', { email: 'new@example.com' }));
    const body = (await (await admins.GET()).json()) as { data: { admins: unknown[]; invites: { email: string }[]; you: number } };
    expect(body.data.admins).toEqual([{ id: 1, email: 'first@example.com' }]);
    expect(body.data.invites.map((i) => i.email)).toEqual(['new@example.com']);
    expect(body.data.you).toBe(1);
    expect(JSON.stringify(body)).not.toMatch(/password|salt|token/);
  });
});

describe('the invited person’s link (POST /api/auth/admin-invite)', () => {
  it('shows whose invite it is, then makes the admin once', async () => {
    await admins.POST(req('/api/admin/admins', 'POST', { email: 'new@example.com' }));
    const { token } = sent.invites[0];
    session = null;
    expect(await (await accept.POST(req('/api/auth/admin-invite', 'POST', { token }))).json()).toEqual({ ok: true, email: 'new@example.com' });
    expect((await accept.POST(req('/api/auth/admin-invite', 'POST', { token, password: 'short' }))).status).toBe(400);
    expect(await (await accept.POST(req('/api/auth/admin-invite', 'POST', { token, password: 'a good long password' }))).json()).toEqual({ ok: true, email: 'new@example.com' });
    expect(rows("SELECT email FROM admin_users WHERE email = 'new@example.com'")).toHaveLength(1);
    expect((await accept.POST(req('/api/auth/admin-invite', 'POST', { token, password: 'a good long password' }))).status).toBe(404);
    expect((await accept.POST(req('/api/auth/admin-invite', 'POST', { token }))).status).toBe(404);
  });

  it('refused from another site, while passwords are off, and rate-limited', async () => {
    expect((await accept.POST(req('/api/auth/admin-invite', 'POST', { token: 'f'.repeat(64) }, 'https://evil.example'))).status).toBe(403);
    vi.stubEnv('PASSWORD_LOGIN', 'off');
    expect((await accept.POST(req('/api/auth/admin-invite', 'POST', { token: 'f'.repeat(64) }))).status).toBe(403);
    vi.unstubAllEnvs();
    const codes: number[] = [];
    for (let i = 0; i < 11; i++) codes.push((await accept.POST(req('/api/auth/admin-invite', 'POST', { token: 'f'.repeat(64) }))).status);
    expect(codes.slice(0, 10).every((c) => c === 404)).toBe(true);
    expect(codes[10]).toBe(429);
  });
});

describe('cancelling (DELETE /api/admin/admins/invites)', () => {
  it('a signed-in admin cancels a waiting invite; refused without an admin, from another page, or with nothing to cancel', async () => {
    await admins.POST(req('/api/admin/admins', 'POST', { email: 'new@example.com' }));
    const token = sent.invites[0].token;
    session = null;
    expect((await cancel.DELETE(req('/api/admin/admins/invites', 'DELETE', { email: 'new@example.com' }))).status).toBe(401);
    signedIn(1, 'first@example.com');
    expect((await cancel.DELETE(req('/api/admin/admins/invites', 'DELETE', { email: 'new@example.com' }, 'https://evil.example'))).status).toBe(403);
    expect((await cancel.DELETE(req('/api/admin/admins/invites', 'DELETE', { email: 'nope' }))).status).toBe(400);
    expect((await cancel.DELETE(req('/api/admin/admins/invites', 'DELETE', { email: 'new@example.com' }))).status).toBe(200);
    expect(await invites.inviteFor(d1(sqlite), token)).toBeNull();
    expect((await cancel.DELETE(req('/api/admin/admins/invites', 'DELETE', { email: 'new@example.com' }))).status).toBe(404);
  });
});

describe('removing (DELETE /api/admin/admins/[id])', () => {
  beforeEach(() => sqlite.exec("INSERT INTO admin_users (id, email, password_hash, salt) VALUES (2, 'second@example.com', 'h', 's')"));

  it('removes another admin; never yourself; never the last', async () => {
    expect((await one.DELETE(req('/api/admin/admins/1', 'DELETE'), ctx(1))).status).toBe(409);
    expect((await one.DELETE(req('/api/admin/admins/2', 'DELETE'), ctx(2))).status).toBe(200);
    expect(rows('SELECT id FROM admin_users')).toEqual([{ id: 1 }]);
    signedIn(0, 'owner@lefthanddev.com');
    expect(await (await one.DELETE(req('/api/admin/admins/1', 'DELETE'), ctx(1))).json()).toMatchObject({ success: false, error: 'A site always keeps at least one admin.' });
  });

  it('refused without an admin, from another page, and for a bad id', async () => {
    session = null;
    expect((await one.DELETE(req('/api/admin/admins/2', 'DELETE'), ctx(2))).status).toBe(401);
    signedIn(1, 'first@example.com');
    expect((await one.DELETE(req('/api/admin/admins/2', 'DELETE', undefined, 'https://evil.example'), ctx(2))).status).toBe(403);
    for (const id of ['abc', '0', '-2', '1.5']) expect((await one.DELETE(req(`/api/admin/admins/${id}`, 'DELETE'), ctx(id))).status, id).toBe(404);
    expect(rows('SELECT id FROM admin_users')).toHaveLength(2);
  });
});
