// The owner board's "New password" (lib/preview-password.ts, app/api/publish/preview-password): publiSH asks a
// client site, signed with that site's own key, for a new password for its one preview login. Each refusal
// the coordination thread asked for is tested here, and each guard is mutation-checked (see the commit).
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import { TEST_LEDGER_SQL } from './helpers/test-sites';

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

// The board's side: who is signed in, and (for one test) which rows it has.
const owner = vi.hoisted(() => ({ signedIn: true, rows: null as null | { key: string; name: string; url: string; open: 'link'; staging: boolean }[] }));
vi.mock('@/lib/publish-owner', async (orig) => ({
  ...(await orig<typeof import('@/lib/publish-owner')>()),
  currentOwner: async () => (owner.signedIn ? { email: 'owner@lefthanddev.com' } : null),
}));
vi.mock('@/lib/publish-owner-sites', async (orig) => {
  const real = await orig<typeof import('@/lib/publish-owner-sites')>();
  return { ...real, ownerSiteRows: () => owner.rows ?? real.ownerSiteRows() };
});

await import('@/lib/auth/config');
const { POST } = await import('@/app/api/publish/preview-password/route');
const board = await import('@/app/api/publish/owner/preview-password/route');
const { setSiteKey } = await import('@/lib/site');
const { SITES } = await import('@/lib/sites');
const { verifyPassword, hashPassword } = await import('@/lib/auth/password');
const { checkResponse, claimNonce, H, ownPasswordKey, PER_HOUR, PREVIEW_PASSWORD_PATH, signRequest, signResponse, sitePasswordKey, newPreviewPassword } = await import('@/lib/preview-password');
const keyScript = await import('../scripts/preview-password-key');
const { makePreviewLoginKeys, openPassword, readSealedLogins } = await import('@/lib/preview-login');

const MASTER = 'handoff-secret-handoff-secret-handoff-1234';
const PREVIEW = 'testcandles@preview.lefthanddev.com';
const OTHER = 'owner@example.com';
const keyFor = (site: string) => sitePasswordKey(MASTER, site);

function migrated(): DatabaseSync {
  const db = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) db.exec(readFileSync(path.join(dir, f), 'utf8'));
  return db;
}
const row = (email: string, db = sqlite) =>
  db.prepare('SELECT password_hash, salt, password_changed_at FROM admin_users WHERE email = ?').all(email)[0] as
    | { password_hash: string; salt: string; password_changed_at: string | null }
    | undefined;
async function seedAdmin(email: string, password: string) {
  const { hash, salt } = await hashPassword(password);
  sqlite.prepare('INSERT INTO admin_users (email, password_hash, salt) VALUES (?, ?, ?)').run(email, hash, salt);
}
const setStage = (stage: string | null, db = sqlite) => {
  db.exec('DELETE FROM site_stage');
  if (stage) db.prepare('INSERT INTO site_stage (id, stage) VALUES (1, ?)').run(stage);
};

/** The client site's route, signed with `secret` (default: the site's own key) for `site`. */
async function ask(opts: { site?: string; secret?: string; headers?: Record<string, string>; path?: string } = {}) {
  const headers = opts.headers ?? (await signRequest(opts.secret ?? (await keyFor(opts.site ?? 'testcandles')), opts.site ?? 'testcandles'));
  return POST(new Request(`https://testcandles.lefthanddev.com${opts.path ?? PREVIEW_PASSWORD_PATH}`, { method: 'POST', headers }));
}

beforeEach(async () => {
  sqlite = migrated();
  setSiteKey('testcandles');
  process.env.PREVIEW_PASSWORD_KEY = await keyFor('testcandles');
  process.env.PREVIEW = 'open';
  setStage('preview');
  await seedAdmin(PREVIEW, 'old-preview-pass');
  await seedAdmin(OTHER, 'owner-pass-1234');
});
afterEach(() => {
  setSiteKey(undefined);
  for (const k of ['PREVIEW_PASSWORD_KEY', 'PUBLISH_HANDOFF_SECRET', 'PREVIEW', 'PASSWORD_LOGIN', 'PREVIEW_LOGIN_PUBLIC_KEY']) delete process.env[k];
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('a good request', () => {
  it('sets a new password on the preview login only, answers it once, signed and bound to the request', async () => {
    const k = await keyFor('testcandles');
    const headers = await signRequest(k, 'testcandles');
    const res = await ask({ headers });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = await res.text();
    const { email, password } = JSON.parse(body) as { email: string; password: string };
    expect(email).toBe(PREVIEW);
    expect(password).toMatch(/^[a-z2-9]{5}-[a-z2-9]{5}-[a-z2-9]{5}$/);
    const r = row(PREVIEW)!;
    expect(await verifyPassword(password, r.password_hash, r.salt)).toBe(true);
    expect(r.password_changed_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(await verifyPassword('owner-pass-1234', row(OTHER)!.password_hash, row(OTHER)!.salt)).toBe(true);
    expect(row(OTHER)!.password_changed_at).toBeNull();
    expect(await checkResponse(k, headers[H.nonce], body, res.headers.get(H.sig)!)).toBe(true);
    expect(await checkResponse(k, 'f'.repeat(32), body, res.headers.get(H.sig)!)).toBe(false);
    expect(await checkResponse(k, headers[H.nonce], body.replace(password, 'x'), res.headers.get(H.sig)!)).toBe(false);
    // Another site's key can't vouch for this answer.
    expect(await checkResponse(await keyFor('testdiner'), headers[H.nonce], body, res.headers.get(H.sig)!)).toBe(false);
  });

  it('never makes an account: no preview login, no password', async () => {
    sqlite.exec(`DELETE FROM admin_users WHERE email = '${PREVIEW}'`);
    expect((await ask()).status).toBe(404);
    expect(row(PREVIEW)).toBeUndefined();
  });

  it('logs no password, hash or signature', async () => {
    const logs: string[] = [];
    for (const m of ['log', 'error', 'warn', 'info'] as const) vi.spyOn(console, m).mockImplementation((...a) => void logs.push(a.map(String).join(' ')));
    const headers = await signRequest(await keyFor('testcandles'), 'testcandles');
    const { password } = (await (await ask({ headers })).json()) as { password: string };
    await ask({ headers });
    await ask({ secret: 'x'.repeat(64) });
    const all = logs.join('\n');
    expect(all).not.toContain(password);
    expect(all).not.toContain(row(PREVIEW)!.password_hash);
    expect(all).not.toContain(headers[H.sig]);
  });
});

describe('refusals on the site', () => {
  it('a bad signature: the shared secret itself, another site’s key, another site, path, nonce or time', async () => {
    process.env.PUBLISH_HANDOFF_SECRET = MASTER; // even when present, the site never takes the shared secret
    expect((await ask({ secret: MASTER })).status).toBe(401);
    expect((await ask({ secret: await keyFor('testdiner') })).status).toBe(401);
    expect((await ask({ site: 'testdiner', secret: await keyFor('testcandles') })).status).toBe(401);
    const h = await signRequest(await keyFor('testcandles'), 'testcandles');
    expect((await ask({ headers: { ...h, [H.nonce]: 'a'.repeat(32) } })).status).toBe(401);
    expect((await ask({ headers: { ...h, [H.ts]: String(Number(h[H.ts]) - 1) } })).status).toBe(401);
    expect((await ask({ headers: h, path: '/api/publish/other' })).status).toBe(401);
    expect((await ask({ headers: {} })).status).toBe(401);
    expect(await verifyPassword('old-preview-pass', row(PREVIEW)!.password_hash, row(PREVIEW)!.salt)).toBe(true);
  });

  it('a stale or future time (more than 60 seconds off)', async () => {
    // The clock is frozen (Date only; promises and crypto run as usual), so the site reads the same second the test
    // signed with, however slow the machine. Checked just before and exactly at a second boundary.
    const k = await keyFor('testcandles');
    try {
      for (const at of ['2026-12-11T10:00:59.999Z', '2026-12-11T10:01:00.000Z']) {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date(at));
        const now = Math.floor(Date.now() / 1000);
        expect((await ask({ headers: await signRequest(k, 'testcandles', now - 61) })).status, at).toBe(401);
        expect((await ask({ headers: await signRequest(k, 'testcandles', now + 61) })).status, at).toBe(401);
        // Exactly 60 seconds off is still inside the window, both ways.
        expect((await ask({ headers: await signRequest(k, 'testcandles', now - 60) })).status, at).toBe(200);
        expect((await ask({ headers: await signRequest(k, 'testcandles', now + 60) })).status, at).toBe(200);
        vi.useRealTimers();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('a replayed nonce', async () => {
    const headers = await signRequest(await keyFor('testcandles'), 'testcandles');
    expect((await ask({ headers })).status).toBe(200);
    const hash = row(PREVIEW)!.password_hash;
    expect((await ask({ headers })).status).toBe(409);
    expect(row(PREVIEW)!.password_hash).toBe(hash);
  });

  it('more than a few an hour', async () => {
    for (let i = 0; i < PER_HOUR; i++) expect((await ask()).status).toBe(200);
    expect((await ask()).status).toBe(429);
  });

  it('not a preview or trial by the board’s stored word: none stored, or live, even with PREVIEW = "open"', async () => {
    setStage(null);
    expect((await ask()).status).toBe(403);
    setStage('live');
    expect((await ask()).status).toBe(403);
    setStage('trial');
    expect((await ask()).status).toBe(200);
  });

  it('live by its vars, not the board’s site, 4U3D (even marked as the board’s), and once passwords have ended', async () => {
    delete process.env.PREVIEW;
    expect((await ask()).status).toBe(403);
    process.env.PREVIEW = 'open';
    // Their preview logins exist, so a refusal here is the guard's, not a missing account's 404.
    await seedAdmin('example@preview.lefthanddev.com', 'jt-old-pass-1');
    await seedAdmin('4u3d@preview.lefthanddev.com', '4u-old-pass-1');
    setSiteKey('example');
    process.env.PREVIEW_PASSWORD_KEY = await keyFor('example');
    // Made a site whose stage is not the board's for this check, then put back.
    const unflagged = SITES.example as { stageFromBoard?: true };
    delete unflagged.stageFromBoard;
    try {
      expect((await ask({ site: 'example' })).status).toBe(403);
      expect(row('example@preview.lefthanddev.com')!.password_changed_at).toBeNull();
    } finally {
      unflagged.stageFromBoard = true;
    }
    const fourU3D = SITES['4u3d'] as { stageFromBoard?: true };
    fourU3D.stageFromBoard = true;
    try {
      setSiteKey('4u3d');
      process.env.PREVIEW_PASSWORD_KEY = await keyFor('4u3d');
      expect((await ask({ site: '4u3d' })).status).toBe(403);
      expect(row('4u3d@preview.lefthanddev.com')!.password_changed_at).toBeNull();
    } finally {
      delete fourU3D.stageFromBoard;
    }
    setSiteKey('testcandles');
    process.env.PREVIEW_PASSWORD_KEY = await keyFor('testcandles');
    process.env.PASSWORD_LOGIN = 'off';
    expect((await ask()).status).toBe(403);
    expect(await verifyPassword('old-preview-pass', row(PREVIEW)!.password_hash, row(PREVIEW)!.salt)).toBe(true);
  });

  it('the shared secret pasted in place of the site’s own key: not set up', async () => {
    process.env.PUBLISH_HANDOFF_SECRET = MASTER;
    process.env.PREVIEW_PASSWORD_KEY = MASTER;
    expect((await ask({ secret: MASTER })).status).toBe(404);
    expect(ownPasswordKey({ PREVIEW_PASSWORD_KEY: MASTER, PUBLISH_HANDOFF_SECRET: MASTER })).toBeNull();
    expect(ownPasswordKey({ PREVIEW_PASSWORD_KEY: MASTER })).toBe(MASTER); // a site without the master can't tell
    const own = await keyFor('testcandles');
    expect(ownPasswordKey({ PREVIEW_PASSWORD_KEY: own, PUBLISH_HANDOFF_SECRET: MASTER })).toBe(own);
  });

  it('no key of its own, or a short one: not set up', async () => {
    delete process.env.PREVIEW_PASSWORD_KEY;
    process.env.PUBLISH_HANDOFF_SECRET = MASTER;
    expect((await ask()).status).toBe(404);
    process.env.PREVIEW_PASSWORD_KEY = 'short';
    expect((await ask({ secret: 'short' })).status).toBe(404);
  });
});

describe('nonces and the hourly quota, over time', () => {
  const NOW = 1_800_000_000;
  const n = (i: number) => i.toString(16).padStart(32, '0');
  it('a nonce seen at any time in the last hour is a replay; after the hour it is forgotten', async () => {
    expect(await claimNonce(d1(sqlite), n(1), NOW)).toBe('ok');
    expect(await claimNonce(d1(sqlite), n(1), NOW + 30)).toBe('replay');
    expect(await claimNonce(d1(sqlite), n(1), NOW + 3599)).toBe('replay');
    expect(await claimNonce(d1(sqlite), n(1), NOW + 3601)).toBe('ok');
  });
  it('the quota counts the whole last hour: a sixth a minute later is limited, an hour later is fine', async () => {
    for (let i = 0; i < PER_HOUR; i++) expect(await claimNonce(d1(sqlite), n(10 + i), NOW + i)).toBe('ok');
    expect(await claimNonce(d1(sqlite), n(20), NOW + 60)).toBe('limited');
    expect(await claimNonce(d1(sqlite), n(21), NOW + 3599)).toBe('limited');
    expect(await claimNonce(d1(sqlite), n(22), NOW + 3600 + PER_HOUR)).toBe('ok');
  });
});

describe('the key-setting script', () => {
  it('backfills a provisioned preview only with its matching generated config', async () => {
    const site = 'provisioned-candle-shop';
    const args = [site, '--master-file', '/master', '--provisioned-config', '/worker.toml', '--apply'];
    const config = [
      `name = "${site}-staging"`, `database_name = "${site}-staging"`,
      `SITE = "${site}"`, 'STAGE_FROM = "publish"',
    ].join('\n');
    const put = vi.fn();
    const read = (file: string) => file === '/master' ? MASTER : config;
    expect((await keyScript.run(args, put, read)).code).toBe(0);
    expect(put).toHaveBeenCalledWith(site, await keyFor(site), '/worker.toml');
    const mismatched = (file: string) => read(file).replace(`database_name = "${site}-staging"`, 'database_name = "another-staging"');
    expect((await keyScript.run(args, put, mismatched)).code).toBe(1);
    expect(keyScript.readArgs(['4u3d', ...args.slice(1)])).toHaveProperty('error');
    expect(put).toHaveBeenCalledTimes(1);
  });

  it('derives each site’s own key from the shared secret, never prints it, and refuses 4U3D and non-board sites', async () => {
    const k = await keyFor('testcandles');
    expect(k).toMatch(/^[0-9a-f]{64}$/);
    expect(k).not.toBe(await keyFor('testdiner'));
    expect(keyScript.fingerprint(k)).toMatch(/^[0-9a-f]{8}$/);
    expect(k).not.toContain(keyScript.fingerprint(k).repeat(8));
    expect(keyScript.readArgs(['testcandles', '--master-file', '/tmp/x'])).toEqual({ site: 'testcandles', masterFile: '/tmp/x', apply: false });
    expect(keyScript.readArgs(['testcandles', '--master-file', '/tmp/x', '--apply'])).toMatchObject({ apply: true });
    expect(keyScript.readArgs(['4u3d', '--master-file', '/tmp/x'])).toHaveProperty('error');
    expect(keyScript.readArgs(['showcase', '--master-file', '/tmp/x'])).toHaveProperty('error');
    expect(keyScript.readArgs(['testcandles'])).toHaveProperty('error');
    // A run never shows the key or the shared secret; --apply hands the key to wrangler and nothing else.
    const put = vi.fn();
    const read = () => `${MASTER}\n`;
    const dry = await keyScript.run(['testcandles', '--master-file', '/x'], put, read);
    const applied = await keyScript.run(['testcandles', '--master-file', '/x', '--apply'], put, read);
    for (const r of [dry, applied]) {
      expect(r.code).toBe(0);
      expect(r.out).not.toContain(k);
      expect(r.out).not.toContain(MASTER);
      expect(r.out).toContain(keyScript.fingerprint(k));
    }
    expect(put).toHaveBeenCalledTimes(1);
    expect(put).toHaveBeenCalledWith('testcandles', k);
    expect((await keyScript.run(['testcandles', '--master-file', '/x', '--apply'], put, () => 'short')).code).toBe(1);
    expect((await keyScript.run(['4u3d', '--master-file', '/x', '--apply'], put, read)).code).toBe(1);
    // 4U3D is refused by name too, even if it were ever marked as the board's.
    const fourU3D = SITES['4u3d'] as { stageFromBoard?: true };
    fourU3D.stageFromBoard = true;
    try {
      expect((await keyScript.run(['4u3d', '--master-file', '/x', '--apply'], put, read)).code).toBe(1);
    } finally {
      delete fourU3D.stageFromBoard;
    }
    expect(put).toHaveBeenCalledTimes(1);
  });
});

describe('sessions end when the password changes', () => {
  const jwt = (token: Record<string, unknown>) => captured.cfg!.callbacks.jwt({ token });

  it('a sign-in records when the session began, to the millisecond', async () => {
    const t0 = Date.now();
    const token = (await captured.cfg!.callbacks.jwt({ token: {}, user: { id: '1', email: PREVIEW, role: 'admin' } })) as Record<string, unknown>;
    expect(typeof token.authAtMs).toBe('number');
    expect(token.authAtMs as number).toBeGreaterThanOrEqual(t0);
    expect(token.authAtMs as number).toBeLessThanOrEqual(Date.now());
  });

  it('the preview login’s session begun before the change ends, to the millisecond; one begun after carries on', async () => {
    const before = Date.now() - 10_000;
    const preview = { id: '1', email: PREVIEW, role: 'admin', authAtMs: before };
    expect(await jwt({ ...preview })).toMatchObject({ email: PREVIEW });
    expect((await ask()).status).toBe(200);
    const changed = Date.parse(row(PREVIEW)!.password_changed_at!);
    expect(await jwt({ ...preview })).toBeNull();
    expect(await jwt({ ...preview, authAtMs: changed - 1 })).toBeNull(); // same second, just before
    expect(await jwt({ ...preview, authAtMs: changed + 1 })).toMatchObject({ email: PREVIEW });
    // A token from before authAtMs existed falls back to its iat (seconds).
    expect(await jwt({ id: '1', email: PREVIEW, role: 'admin', iat: Math.floor(before / 1000) })).toBeNull();
  });

  it('the password-change check is the preview login’s alone: any other admin, or the site once live, only has its row checked', async () => {
    expect((await ask()).status).toBe(200);
    const spy = vi.spyOn(sqlite, 'prepare');
    const old = Date.now() - 10_000;
    expect(await jwt({ id: '2', email: OTHER, role: 'admin', authAtMs: old })).toMatchObject({ email: OTHER });
    delete process.env.PREVIEW;
    expect(await jwt({ id: '1', email: PREVIEW, role: 'admin', authAtMs: old })).toMatchObject({ email: PREVIEW });
    // Only the row check (lib/auth/config.ts, every admin session): never the preview login's password_changed_at.
    for (const [sql] of spy.mock.calls) expect(String(sql)).not.toMatch(/password_changed_at/);
  });

  it('fails open when the database can’t be read', async () => {
    sqlite.exec('DROP TABLE admin_users');
    expect(await jwt({ id: '1', email: PREVIEW, role: 'admin', authAtMs: 1 })).toMatchObject({ email: PREVIEW });
  });
});

describe('passwords', () => {
  it('three groups of five from the no-look-alike alphabet, all different', () => {
    const seen = new Set(Array.from({ length: 200 }, () => newPreviewPassword()));
    expect(seen.size).toBe(200);
    for (const p of seen) expect(p).toMatch(/^[abcdefghjkmnpqrstuvwxyz23456789]{5}(-[abcdefghjkmnpqrstuvwxyz23456789]{5}){2}$/);
  });
});

describe('the board asks, checks the answer, and keeps the password sealed', async () => {
  const keys = await makePreviewLoginKeys();
  const BOARD = 'https://publish.lefthanddev.com';
  const press = (site: string, headers: Record<string, string> = { origin: BOARD }) => {
    const form = new FormData();
    form.set('site', site);
    return board.POST(new Request(`${BOARD}/api/publish/owner/preview-password`, { method: 'POST', headers, body: form }));
  };
  let boardDb: DatabaseSync;
  let clientDb: DatabaseSync;
  /** The board's request reaches the real client route, on the client's database and key. */
  const clientAnswers = (rewrite?: (r: Response) => Promise<Response>) =>
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      const was = sqlite;
      sqlite = clientDb;
      setSiteKey('testcandles');
      process.env.PREVIEW = 'open';
      process.env.PREVIEW_PASSWORD_KEY = await keyFor('testcandles');
      try {
        const res = await POST(new Request(url, init));
        return rewrite ? rewrite(res) : res;
      } finally {
        setSiteKey('showcase');
        delete process.env.PREVIEW;
        delete process.env.PREVIEW_PASSWORD_KEY;
        sqlite = was;
      }
    }));
  const onBoard = async (fn: () => Promise<Response>) => {
    const was = sqlite;
    sqlite = boardDb;
    setSiteKey('showcase');
    delete process.env.PREVIEW;
    delete process.env.PREVIEW_PASSWORD_KEY;
    try {
      return await fn();
    } finally {
      sqlite = was;
    }
  };
  const where = (res: Response) => res.headers.get('location') ?? '';

  beforeEach(() => {
    owner.signedIn = true;
    owner.rows = null;
    clientDb = sqlite;
    boardDb = migrated();
    boardDb.exec(TEST_LEDGER_SQL);
    process.env.PUBLISH_HANDOFF_SECRET = MASTER;
    process.env.PREVIEW_LOGIN_PUBLIC_KEY = keys.publicKey;
  });

  it('a press makes a password the board can open, signed with the site’s own key, and the site signs it in', async () => {
    clientAnswers();
    const res = await onBoard(() => press('testcandles'));
    expect(res.status).toBe(303);
    expect(where(res)).toBe(`${BOARD}/admin?saved=testcandles&did=password#site-testcandles`);
    const password = (await openPassword(keys.privateKey, (await readSealedLogins(d1(boardDb))).get('testcandles')!))!;
    const r = row(PREVIEW, clientDb)!;
    expect(await verifyPassword(password, r.password_hash, r.salt)).toBe(true);
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe('https://testcandles.lefthanddev.com/api/publish/preview-password');
  });

  it('does not reset an unlisted site password from a scoped test board', async () => {
    vi.stubEnv('PUBLISH_LOGIN_SITES', '{}');
    const fetcher = vi.fn(async () => new Response(null, { status: 500 }));
    vi.stubGlobal('fetch', fetcher);
    expect(where(await onBoard(() => press('testcandles')))).toContain('error=password_scoped');
    expect(fetcher).not.toHaveBeenCalled();
    expect((await readSealedLogins(d1(boardDb))).size).toBe(0);
  });

  it('keeps nothing when the answer is not the site’s own, or names another login', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ email: PREVIEW, password: 'chosen-by-someone' })));
    expect(where(await onBoard(() => press('testcandles')))).toContain('error=password_failed');
    // Signed correctly with the site's key, but for another login.
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: RequestInit) => {
      const nonce = (init.headers as Record<string, string>)[H.nonce];
      const body = JSON.stringify({ email: 'someone@example.com', password: 'abcde-fghjk-mnpqr' });
      return new Response(body, { headers: { [H.sig]: await signResponse(await keyFor('testcandles'), nonce, body) } });
    }));
    expect(where(await onBoard(() => press('testcandles')))).toContain('error=password_failed');
    expect((await readSealedLogins(d1(boardDb))).size).toBe(0);
  });

  it('refuses a press from another site, or with no Origin (its only CSRF guard), without asking anyone', async () => {
    clientAnswers();
    expect((await onBoard(() => press('testcandles', { origin: 'https://evil.example' }))).status).toBe(403);
    expect((await onBoard(() => press('testcandles', {}))).status).toBe(403);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refuses 4U3D, a site the board does not stage, a staging row, a customer, a custom editor login, no owner, and a board without its key', async () => {
    clientAnswers();
    expect(where(await onBoard(() => press('4u3d')))).toContain('error=password_failed');
    expect(where(await onBoard(() => press('showcase')))).toContain('error=password_failed');
    owner.rows = [{ key: 'testcandles', name: 'Test Candle Co staging', url: 'https://testcandles-staging.your-account.workers.dev', open: 'link', staging: true }];
    expect(where(await onBoard(() => press('testcandles')))).toContain('error=password_failed');
    owner.rows = null;
    boardDb.exec("UPDATE hosted_sites SET status = 'customer' WHERE site_key = 'testcandles'");
    expect(where(await onBoard(() => press('testcandles')))).toContain('error=password_not_preview');
    boardDb.exec("UPDATE hosted_sites SET status = 'preview', editor_email = 'client@example.com' WHERE site_key = 'testcandles'");
    expect(where(await onBoard(() => press('testcandles')))).toContain('error=password_other_login');
    boardDb.exec("UPDATE hosted_sites SET editor_email = '' WHERE site_key = 'testcandles'");
    delete process.env.PREVIEW_LOGIN_PUBLIC_KEY;
    expect(where(await onBoard(() => press('testcandles')))).toContain('error=password_off');
    owner.signedIn = false;
    expect(where(await onBoard(() => press('testcandles')))).toContain('error=signed_out');
    expect(fetch).not.toHaveBeenCalled();
  });
});
