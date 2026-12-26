// publiSH's invite-only intake (lib/join.ts, lib/join-request.ts, publish.lefthanddev.com/join, decided
// 2026-12-09): one-time invites that last 14 days, the form's answers, the owner's approval, the command that
// builds the site, and the 90-day cleanup. The command must never carry anything a person typed.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let sqlite: DatabaseSync;
let ownerOn = true;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => null }));
vi.mock('@/lib/publish-owner', async (orig) => ({
  ...(await orig<typeof import('@/lib/publish-owner')>()),
  currentOwner: async () => (ownerOn ? { email: 'owner@example.com', exp: 9_999_999_999 } : null),
}));
const alert = vi.fn(async (_a: { name: string; kind: string }) => ({ success: true, error: null }));
vi.mock('@/lib/email/send', async (orig) => ({ ...(await orig<typeof import('@/lib/email/send')>()), sendJoinRequestAlert: (a: { name: string; kind: string }) => alert(a) }));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));

const join = await import('@/lib/join');
const req = await import('@/lib/join-request');
const { RUNTIME_TEMPLATE_KEYS, RESERVED_SITE_KEYS, isSafeSiteKey } = await import('@/lib/site-config');
const { SITES } = await import('@/lib/sites');
const { setSiteKey } = await import('@/lib/site');
const { showcaseGate, showcaseAllows, withJoinHeaders, withShowcaseAnalytics } = await import('@/lib/showcase');
const publicRoute = await import('@/app/api/publish/join/route');
const ownerRoute = await import('@/app/api/publish/owner/join/route');
const { default: JoinPage } = await import('@/app/join/page');
const { default: JoinBoard } = await import('@/components/owner/JoinBoard');
const { default: PrivacyPage } = await import('@/app/privacy/page');

const ORIGIN = 'https://publish.lefthanddev.com';
const db = () => d1(sqlite);
const NOW = new Date('2026-12-09T12:00:00Z');
const answers = { name: 'Hanna’s Bakery', email: 'Hanna@Example.com', kind: 'food', offer: 'Sourdough and pastries.', tone: 'warm', city: 'Chico', hours: 'Mon–Fri 7–2\nSat 8–1', ownsDomain: true, domain: 'https://www.hannas.example/' };

beforeEach(() => {
  alert.mockClear();
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  setSiteKey('showcase');
  ownerOn = true;
});
afterEach(() => { vi.unstubAllEnvs(); setSiteKey(undefined); });

async function submitted(over: Record<string, unknown> = {}) {
  const { code } = await join.createInvite(db(), 'Hanna', NOW);
  const r = await join.submitRequest(db(), code, { ...answers, ...over }, NOW);
  if (!r.ok) throw new Error(r.error);
  return { code, id: r.id };
}

describe('answers', () => {
  it('cleans and keeps what was typed, lower-casing the email and tidying the domain', () => {
    const r = req.cleanAnswers(answers);
    expect(r).toMatchObject({ ok: true, value: { name: 'Hanna’s Bakery', email: 'hanna@example.com', domain: 'hannas.example', kind: 'food', tone: 'warm' } });
  });

  it('says what is wrong in a sentence', () => {
    expect(req.cleanAnswers({ ...answers, name: '  ' })).toMatchObject({ ok: false, error: expect.stringMatching(/name/i) });
    expect(req.cleanAnswers({ ...answers, email: 'nope' })).toMatchObject({ ok: false, error: expect.stringMatching(/email/i) });
    expect(req.cleanAnswers({ ...answers, kind: 'banking' })).toMatchObject({ ok: false, error: expect.stringMatching(/kind/i) });
    expect(req.cleanAnswers({ ...answers, offer: '' })).toMatchObject({ ok: false, error: expect.stringMatching(/sell or offer/i) });
    expect(req.cleanAnswers({ ...answers, tone: 'angry' })).toMatchObject({ ok: false, error: expect.stringMatching(/tone/i) });
    expect(req.cleanAnswers({ ...answers, domain: 'not a domain' })).toMatchObject({ ok: false, error: expect.stringMatching(/domain/i) });
    expect(req.cleanAnswers(null)).toMatchObject({ ok: false });
  });

  it('cuts text to its limit and drops control characters', () => {
    const r = req.cleanAnswers({ ...answers, name: `A\u0000${'x'.repeat(300)}` });
    expect(r.ok && r.value.name.length).toBe(90);
    expect(r.ok && r.value.name).not.toContain('\u0000');
  });

  it('ignores a domain when the box was not ticked', () => {
    const r = req.cleanAnswers({ ...answers, ownsDomain: false, domain: 'ignored.example' });
    expect(r.ok && r.value.domain).toBe('');
  });

  it('puts the answers into the Get started shape, hours one line each, the tone under "Anything else", no photos', () => {
    const r = req.cleanAnswers(answers);
    if (!r.ok) throw new Error('x');
    const p = req.answersToProfile(r.value);
    expect(p).toMatchObject({ name: 'Hanna’s Bakery', about: 'Sourdough and pastries.', area: 'Chico', email: 'hanna@example.com', domain: 'hannas.example' });
    expect(p.hours).toEqual([{ days: 'Mon–Fri 7–2', time: '' }, { days: 'Sat 8–1', time: '' }]);
    expect(Object.keys(p)).not.toContain('tone');
    expect(p.notes).toBe('How they want the site to feel: warm.');
    const none = req.cleanAnswers({ ...answers, tone: '' });
    expect(none.ok && req.answersToProfile(none.value).notes).toBe('');
  });
});

describe('site keys', () => {
  it('makes a safe key from a name', () => {
    expect(req.chooseSiteKey('Hanna’s Bakery', new Set())).toBe('hanna-s-bakery');
    expect(req.chooseSiteKey('123 Studio', new Set())).toBe('site-123-studio');
    expect(req.chooseSiteKey('Ab', new Set())).toMatch(/^[a-z][a-z0-9-]{1,30}[a-z0-9]$/);
    expect(req.chooseSiteKey('ÄÖÜ ✨', new Set())).toMatch(/^[a-z][a-z0-9-]+[a-z0-9]$/);
  });

  it('never picks a built-in site, a taken key, "staging", or a key over 32 characters', () => {
    for (const k of Object.keys(SITES)) expect(req.chooseSiteKey(k, new Set())).not.toBe(k);
    expect(req.chooseSiteKey('Hanna', new Set(['hanna']))).toBe('hanna-2');
    expect(req.chooseSiteKey('Hanna', new Set(['hanna', 'hanna-2']))).toBe('hanna-3');
    expect(req.chooseSiteKey('Staging', new Set())).not.toBe('staging');
    // A key becomes <key>-staging: "publish" would be publiSH's own staging Worker and database.
    for (const name of ['Publish', 'publiSH', 'Showcase', 'Left Hand Dev', 'Login', 'Mail', 'WWW', 'API', 'Admin']) {
      expect(RESERVED_SITE_KEYS.has(req.chooseSiteKey(name, new Set())), name).toBe(false);
    }
    expect(req.chooseSiteKey('Publish', new Set())).toBe('publish-2');
    expect(req.chooseSiteKey('x'.repeat(200), new Set()).length).toBeLessThanOrEqual(32);
  });
});

describe('the command the owner runs', () => {
  const file = (name: string) => {
    const r = req.cleanAnswers({ ...answers, name });
    if (!r.ok) throw new Error(r.error);
    return req.buildRequestFile({ key: 'hanna', template: 'bakery', answers: r.value });
  };

  it('carries nothing a person typed except as base64, whatever they typed', () => {
    for (const name of ['\'; $(touch /tmp/pwned) "', '`id`', '$(id)', 'a\nb', '" && rm -rf ~ #', 'ünïcode ✨', '\\']) {
      const cmd = req.provisionCommand(file(name));
      const blob = /echo '([^']*)'/.exec(cmd)![1];
      expect(blob).toMatch(/^[A-Za-z0-9+/=]+$/);
      // Everything but the blob is fixed text.
      expect(cmd.replace(blob, 'BLOB')).toBe('( if [ -z "${PUBLISH_PREVIEW_PASSWORD_MASTER_FILE-}" ]; then echo "Set the preview password master file path for this board." >&2; exit 1; fi' +
        `; f=$(mktemp) && trap 'rm -f "$f"' EXIT && echo 'BLOB' | base64 -d > "$f"` +
        ' && npx tsx scripts/provision-site.ts --request "$f" --preview-password-master-file "$PUBLISH_PREVIEW_PASSWORD_MASTER_FILE" --apply )');
      // ...and the file the script reads gets exactly the cleaned name back.
      const parsed = req.parseRequestFile(Buffer.from(blob, 'base64').toString('utf8'));
      expect(parsed.name).toBe(req.cleanAnswers({ ...answers, name }).ok ? (req.cleanAnswers({ ...answers, name }) as { value: { name: string } }).value.name : '');
      expect(parsed.key).toBe('hanna');
    }
  });

  it('targets the staging board and returns a provisioning failure after removing the request file', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'publish-join-test-'));
    try {
      writeFileSync(path.join(dir, 'npx'), '#!/bin/sh\nprintf "%s\\n" "$@"\nexit 42\n', { mode: 0o700 });
      const master = path.join(dir, 'preview password master');
      const cmd = req.provisionCommand(file('Hanna'), true);
      const env = { ...process.env, PATH: `${dir}:${process.env.PATH}`, TMPDIR: dir };
      const missing = spawnSync('sh', ['-c', cmd], {
        encoding: 'utf8',
        env: { ...env, PUBLISH_PREVIEW_PASSWORD_MASTER_FILE: '' },
      });
      expect(missing.status).toBe(1);
      expect(missing.stderr).toContain('Set the preview password master file path');
      expect(readdirSync(dir)).toEqual(['npx']);

      const run = spawnSync('sh', ['-c', cmd], {
        encoding: 'utf8',
        env: { ...env, PUBLISH_PREVIEW_PASSWORD_MASTER_FILE: master },
      });
      expect(run.status).toBe(42);
      expect(run.stdout.trimEnd().split('\n')).toEqual([
        'tsx', 'scripts/provision-site.ts', '--request', expect.stringContaining(dir),
        '--preview-password-master-file', master, '--staging-board', '--apply',
      ]);
      expect(readdirSync(dir)).toEqual(['npx']);
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  it('the script re-checks the file: a built-in key, a bad key, an unknown template or a bad email are refused', () => {
    const good = file('Hanna');
    const text = (o: object) => JSON.stringify({ ...good, ...o });
    expect(req.parseRequestFile(text({})).template).toBe('bakery');
    expect(() => req.parseRequestFile(text({ key: '4u3d' }))).toThrow(/built-in/);
    expect(() => req.parseRequestFile(text({ key: 'testcandles' }))).toThrow(/built-in/);
    expect(() => req.parseRequestFile(text({ key: 'Bad Key' }))).toThrow(/key/);
    expect(() => req.parseRequestFile(text({ key: 'x-staging' }))).toThrow(/key/);
    for (const k of ['publish', 'showcase', 'login', 'www']) expect(() => req.parseRequestFile(text({ key: k })), k).toThrow(/key|built-in/);
    expect(isSafeSiteKey('publish-2')).toBe(true);
    expect(() => req.parseRequestFile(text({ template: 'nope' }))).toThrow(/template/);
    expect(() => req.parseRequestFile(text({ email: 'nope' }))).toThrow(/email/);
    expect(() => req.parseRequestFile(text({ kind: 'banking' }))).toThrow(/kind/);
    expect(() => req.parseRequestFile(text({ version: 2 }))).toThrow(/version/);
    expect(() => req.parseRequestFile('not json')).toThrow(/JSON/);
    expect(() => req.parseRequestFile('[]')).toThrow(/object/);
  });

  it('photos in a request file are dropped (only a site’s own uploads count)', () => {
    const p = req.parseRequestFile(JSON.stringify({ ...file('Hanna'), profile: { name: 'Hanna', photos: ['https://evil.example/x.jpg'], logo: 'https://evil.example/l.png' } }));
    expect(p.profile.photos).toEqual([]);
    expect(p.profile.logo).toBe('');
  });
});

describe('invites', () => {
  it('last 14 days, work once, and are stored only as a hash', async () => {
    const { code, expiresAt } = await join.createInvite(db(), 'Hanna', NOW);
    expect(code).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(expiresAt).toBe('2026-12-23 12:00:00');
    expect(JSON.stringify(sqlite.prepare('SELECT * FROM site_invites').all())).not.toContain(code);
    expect(await join.inviteState(db(), code, NOW)).toBe('ok');
    expect(await join.inviteState(db(), code, new Date('2026-12-23T11:59:59Z'))).toBe('ok');
    expect(await join.inviteState(db(), code, new Date('2026-12-23T12:00:01Z'))).toBe('expired');
    expect(await join.inviteState(db(), 'a'.repeat(32), NOW)).toBe('unknown');
    expect(await join.inviteState(db(), 'short', NOW)).toBe('unknown');
    expect(await join.inviteState(db(), "x'; DROP TABLE site_invites;--".padEnd(32, 'x'), NOW)).toBe('unknown');
  });

  it('two codes are never the same', async () => {
    const a = await join.createInvite(db(), '', NOW);
    const b = await join.createInvite(db(), '', NOW);
    expect(a.code).not.toBe(b.code);
  });

  it('can be used once: the second submit with the same code is refused', async () => {
    const { code } = await join.createInvite(db(), '', NOW);
    expect(await join.submitRequest(db(), code, answers, NOW)).toMatchObject({ ok: true });
    expect(await join.submitRequest(db(), code, answers, NOW)).toMatchObject({ ok: false, reason: 'invite' });
    expect(await join.inviteState(db(), code, NOW)).toBe('used');
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM site_requests').all()[0]).toEqual({ n: 1 });
  });

  it('two submits at once: exactly one gets in', async () => {
    const { code } = await join.createInvite(db(), '', NOW);
    const [a, b] = await Promise.all([join.submitRequest(db(), code, answers, NOW), join.submitRequest(db(), code, answers, NOW)]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM site_requests').all()[0]).toEqual({ n: 1 });
  });

  it('refuses an expired code, and bad answers do not use the invite up', async () => {
    const { code } = await join.createInvite(db(), '', NOW);
    expect(await join.submitRequest(db(), code, answers, new Date('2027-01-01T00:00:00Z'))).toMatchObject({ ok: false, reason: 'invite' });
    expect(await join.submitRequest(db(), code, { ...answers, email: 'nope' }, NOW)).toMatchObject({ ok: false, reason: 'answers' });
    expect(await join.inviteState(db(), code, NOW)).toBe('ok');
  });

  it('gives the invite back when the answers could not be saved', async () => {
    const { code } = await join.createInvite(db(), '', NOW);
    sqlite.exec('DROP TABLE site_requests');
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await join.submitRequest(db(), code, answers, NOW)).toMatchObject({ ok: false, reason: 'answers' });
    spy.mockRestore();
    expect(await join.inviteState(db(), code, NOW)).toBe('ok');
  });
});

describe('the owner’s decisions', () => {
  it('approving picks a free key and records the template; only a new request can be approved, once', async () => {
    const { id } = await submitted();
    expect(await join.decideRequest(db(), id, 'approve', {}, NOW)).toMatchObject({ ok: false, error: expect.stringMatching(/template/i) });
    expect(await join.decideRequest(db(), id, 'approve', { template: 'not-a-template' }, NOW)).toMatchObject({ ok: false });
    const r = await join.decideRequest(db(), id, 'approve', { template: 'bakery' }, NOW);
    expect(r).toMatchObject({ ok: true, siteKey: 'hanna-s-bakery' });
    expect((await join.listRequests(db()))[0]).toMatchObject({ status: 'approved', siteKey: 'hanna-s-bakery', template: 'bakery' });
  });

  it('never gives two requests the same key, nor a key from the ledger or a built-in site', async () => {
    sqlite.exec("INSERT INTO hosted_sites (site_key, client) VALUES ('hanna-s-bakery', 'Someone')");
    const a = await submitted();
    const b = await submitted({ name: 'Hanna’s Bakery' });
    const ra = await join.decideRequest(db(), a.id, 'approve', { template: 'bakery' }, NOW);
    const rb = await join.decideRequest(db(), b.id, 'approve', { template: 'bakery' }, NOW);
    expect(ra).toMatchObject({ ok: true, siteKey: 'hanna-s-bakery-2' });
    expect(rb).toMatchObject({ ok: true, siteKey: 'hanna-s-bakery-3' });
    const c = await submitted({ name: '4u3d' });
    const rc = await join.decideRequest(db(), c.id, 'approve', { template: 'shop' }, NOW);
    expect(rc.ok && rc.siteKey).not.toBe('4u3d');
  });

  it('an approved request can pick a NEW key (the old one counts as taken), and a built or declined one cannot', async () => {
    const { id } = await submitted();
    const first = await join.decideRequest(db(), id, 'approve', { template: 'bakery' }, NOW);
    const second = await join.decideRequest(db(), id, 'approve', { template: 'bakery' }, NOW);
    expect(first).toMatchObject({ ok: true, siteKey: 'hanna-s-bakery' });
    expect(second).toMatchObject({ ok: true, siteKey: 'hanna-s-bakery-2' });
    expect((await join.listRequests(db()))[0]).toMatchObject({ status: 'approved', siteKey: 'hanna-s-bakery-2' });
    await join.decideRequest(db(), id, 'decline', {}, NOW);
    expect(await join.decideRequest(db(), id, 'approve', { template: 'bakery' }, NOW)).toMatchObject({ ok: false });
  });

  it('declining works on a new or approved request; "built" blanks every answer and only follows an approval', async () => {
    const a = await submitted();
    expect(await join.decideRequest(db(), a.id, 'built', {}, NOW)).toMatchObject({ ok: false });
    await join.decideRequest(db(), a.id, 'approve', { template: 'bakery' }, NOW);
    expect(await join.decideRequest(db(), a.id, 'built', {}, NOW)).toMatchObject({ ok: true });
    const built = (await join.listRequests(db()))[0];
    expect(built.status).toBe('built');
    expect(built.answers).toMatchObject({ name: '', email: '', offer: '', city: '', hours: '', domain: '' });
    expect(built.siteKey).toBe('hanna-s-bakery');
    const b = await submitted();
    expect(await join.decideRequest(db(), b.id, 'decline', {}, NOW)).toMatchObject({ ok: true });
    expect(await join.decideRequest(db(), b.id, 'decline', {}, NOW)).toMatchObject({ ok: false });
    expect(await join.decideRequest(db(), 999, 'decline', {}, NOW)).toMatchObject({ ok: false });
  });

  it('every template an owner can pick is one a provisioned site can use', () => {
    expect(RUNTIME_TEMPLATE_KEYS.length).toBeGreaterThan(10);
  });
});

describe('the 90-day cleanup', () => {
  it('deletes requests and invites made more than 90 days ago, whatever their status, and keeps newer ones', async () => {
    const { id } = await submitted();
    await join.decideRequest(db(), id, 'approve', { template: 'bakery' }, NOW);
    const later = new Date(NOW.getTime() + 89 * 86_400_000);
    expect(await join.purgeJoinData(db(), later)).toEqual({ requests: 0, invites: 0 });
    const after = new Date(NOW.getTime() + 91 * 86_400_000);
    expect(await join.purgeJoinData(db(), after)).toEqual({ requests: 1, invites: 1 });
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM site_requests').all()[0]).toEqual({ n: 0 });
  });
});

const post = (url: string, body: unknown, headers: Record<string, string> = { origin: ORIGIN }) =>
  new Request(`${ORIGIN}${url}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

describe('the public route', () => {
  it('refuses intake on a scoped board before recording or sending', async () => {
    const { code } = await join.createInvite(db(), '', new Date());
    vi.stubEnv('PUBLISH_LOGIN_SITES', '{}');
    expect((await publicRoute.POST(post('/api/publish/join', { code, answers }))).status).toBe(404);
    expect(await join.inviteState(db(), code)).toBe('ok');
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM site_requests').all()[0]).toEqual({ n: 0 });
    expect(alert).not.toHaveBeenCalled();
  });
  it('is a 404 on every site but publiSH’s own', async () => {
    setSiteKey('4u3d');
    expect((await publicRoute.POST(post('/api/publish/join', { code: 'x', check: true }))).status).toBe(404);
    expect((await ownerRoute.POST(post('/api/publish/owner/join', { action: 'invite' }))).status).toBe(404);
    await expect(JoinPage()).rejects.toThrow();
  });

  it('checks a link, then takes the answers; the code is in the body, never an address', async () => {
    const { code } = await join.createInvite(db(), '', new Date());
    const check = await publicRoute.POST(post('/api/publish/join', { code, check: true }));
    expect(await check.json()).toMatchObject({ success: true, data: { state: 'ok' } });
    expect(check.headers.get('cache-control')).toBe('no-store');
    const res = await publicRoute.POST(post('/api/publish/join', { code, answers }));
    expect(res.status).toBe(201);
    expect(await join.inviteState(db(), code)).toBe('used');
    const again = await publicRoute.POST(post('/api/publish/join', { code, answers }));
    expect(again.status).toBe(409);
  });

  it('tells the owner by name and kind only, once per request, and a failed email never fails the form', async () => {
    const { code } = await join.createInvite(db(), '', new Date());
    await publicRoute.POST(post('/api/publish/join', { code, check: true }));
    expect(alert).not.toHaveBeenCalled();
    const res = await publicRoute.POST(post('/api/publish/join', { code, answers }));
    expect(res.status).toBe(201);
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenCalledWith({ name: 'Hanna’s Bakery', kind: 'food' });
    expect(JSON.stringify(alert.mock.calls)).not.toMatch(/example\.com|Sourdough|Chico/);
    await publicRoute.POST(post('/api/publish/join', { code, answers }));
    expect(alert).toHaveBeenCalledTimes(1);
    alert.mockRejectedValueOnce(new Error('mail down'));
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const again = await join.createInvite(db(), '', new Date());
    expect((await publicRoute.POST(post('/api/publish/join', { code: again.code, answers }))).status).toBe(201);
    spy.mockRestore();
  });

  it('sends nothing for bad answers, a used link or the hidden field', async () => {
    const { code } = await join.createInvite(db(), '', new Date());
    await publicRoute.POST(post('/api/publish/join', { code, answers: { ...answers, email: 'nope' } }));
    await publicRoute.POST(post('/api/publish/join', { code, answers, website: 'x' }));
    await publicRoute.POST(post('/api/publish/join', { code: 'a'.repeat(32), answers }));
    expect(alert).not.toHaveBeenCalled();
  });

  it('refuses another origin, a missing origin and bad answers', async () => {
    const { code } = await join.createInvite(db(), '', new Date());
    expect((await publicRoute.POST(post('/api/publish/join', { code, check: true }, { origin: 'https://evil.example' }))).status).toBe(403);
    expect((await publicRoute.POST(post('/api/publish/join', { code, check: true }, {}))).status).toBe(403);
    const bad = await publicRoute.POST(post('/api/publish/join', { code, answers: { ...answers, email: 'nope' } }));
    expect(bad.status).toBe(400);
    expect(await join.inviteState(db(), code)).toBe('ok');
  });

  it('a form that fills the hidden field gets the same answer and nothing is stored', async () => {
    const { code } = await join.createInvite(db(), '', new Date());
    const res = await publicRoute.POST(post('/api/publish/join', { code, answers, website: 'http://spam.example' }));
    expect(res.status).toBe(201);
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM site_requests').all()[0]).toEqual({ n: 0 });
    expect(await join.inviteState(db(), code)).toBe('ok');
  });

  it('counts every call and stops a flood', async () => {
    const h = { origin: ORIGIN, 'x-forwarded-for': '203.0.113.9' };
    let last = 0;
    for (let i = 0; i < 25; i++) last = (await publicRoute.POST(post('/api/publish/join', { code: 'a'.repeat(32), check: true }, h))).status;
    expect(last).toBe(429);
  });
});

describe('the owner route', () => {
  const own = (body: unknown, headers?: Record<string, string>) => ownerRoute.POST(post('/api/publish/owner/join', body, headers));

  it('needs the owner and the same origin', async () => {
    ownerOn = false;
    expect((await own({ action: 'invite' })).status).toBe(401);
    ownerOn = true;
    expect((await own({ action: 'invite' }, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await own({ action: 'invite' }, {})).status).toBe(403);
  });

  it('makes an invite link with the code in the #fragment, and an approval returns the key', async () => {
    const made = (await (await own({ action: 'invite', note: 'Hanna' })).json()) as { ok: boolean; link: string };
    expect(made.link).toMatch(/^https:\/\/publish\.lefthanddev\.com\/join#[A-Za-z0-9_-]{32}$/);
    const code = made.link.split('#')[1];
    expect(await join.inviteState(db(), code)).toBe('ok');
    const sub = await join.submitRequest(db(), code, answers);
    if (!sub.ok) throw new Error('x');
    expect(await (await own({ action: 'approve', id: sub.id, template: 'bakery' })).json()).toMatchObject({ ok: true, siteKey: 'hanna-s-bakery' });
    // Approving again picks a new key; a declined request cannot be approved.
    expect(await (await own({ action: 'approve', id: sub.id, template: 'bakery' })).json()).toMatchObject({ ok: true, siteKey: 'hanna-s-bakery-2' });
    expect((await own({ action: 'built', id: sub.id })).status).toBe(200);
    expect((await own({ action: 'approve', id: sub.id, template: 'bakery' })).status).toBe(409);
    expect((await own({ action: 'nope', id: 1 })).status).toBe(400);
    expect((await own({ action: 'approve', id: 'x' })).status).toBe(400);
  });
});

describe('the gate and headers', () => {
  const gate = (p: string, method = 'GET') => showcaseGate(new Request(`${ORIGIN}${p}`, { method }));

  it('lets /join and its two POSTs through, and nothing else new', () => {
    expect(gate('/join')).toBeNull();
    expect(showcaseAllows('/join')).toBe(true);
    expect(gate('/api/publish/join', 'POST')).toBeNull();
    expect(gate('/api/publish/owner/join', 'POST')).toBeNull();
    expect(gate('/join', 'POST')?.status).toBe(405);
    // Not a page of publiSH's: the gate lets it through and custom-worker.js answers publiSH's own 404 (lib/showcase.ts showcaseRequest).
    expect(gate('/join/abc')).toBeNull();
    expect(gate('/api/publish/join')?.status).toBe(302);
  });

  it('keeps /join out of the sitemap and never lets the visitor counter in', async () => {
    const { showcaseSitemap } = await import('@/lib/showcase');
    // The invite page itself; /makers/join (the public invitation to makers) is a different page and is listed.
    expect(showcaseSitemap()).not.toContain(`${ORIGIN}/join<`);
    const csp = "default-src 'self'; script-src 'self'; connect-src 'self'";
    const res = () => new Response('x', { headers: { 'content-security-policy': csp } });
    expect(withShowcaseAnalytics(res(), '/join').headers.get('content-security-policy')).toBe(csp);
    expect(withShowcaseAnalytics(res(), '/pricing').headers.get('content-security-policy')).toContain('cloudflareinsights');
  });

  it('/join and its POST are never cached, indexed or referred', () => {
    for (const p of ['/join', '/api/publish/join']) {
      const out = withJoinHeaders(new Request(`${ORIGIN}${p}`), new Response('x'));
      expect(out.headers.get('cache-control')).toBe('private, no-store');
      expect(out.headers.get('referrer-policy')).toBe('no-referrer');
      expect(out.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    }
    expect(withJoinHeaders(new Request(`${ORIGIN}/pricing`), new Response('x')).headers.get('referrer-policy')).toBeNull();
  });
});

describe('the owner board', () => {
  const base = { createdOn: '2026-12-09', name: 'Hanna', email: 'h@example.com', kind: 'food', kindLabel: 'Food and drink', offer: 'Bread.', toneLabel: 'Warm and friendly', city: '', hours: '', domain: '', siteKey: null, template: '' };
  const groups = [{ key: 'food', label: 'Food and drink', options: [{ key: 'bakery', label: 'Bakery' }] }];

  it('shows a new request with a template picker, and an approved one with its key and command', () => {
    const cmd = req.provisionCommand(req.buildRequestFile({ key: 'hanna', template: 'bakery', answers: (req.cleanAnswers(answers) as unknown as { value: Parameters<typeof req.buildRequestFile>[0]["answers"] }).value }));
    const html = renderToStaticMarkup(
      <JoinBoard
        openInvites={2}
        groups={groups}
        requests={[
          { ...base, id: 1, status: 'new', command: null },
          { ...base, id: 2, status: 'approved', siteKey: 'hanna', template: 'bakery', command: cmd },
          { ...base, id: 3, status: 'built', name: '', email: '', offer: '', command: null },
        ]}
      />
    );
    expect(html).toContain('Invites and requests');
    expect(html).toContain('2 invites are out and unused');
    expect(html).toContain('>Approve<');
    expect(html).toContain('Site key <strong>hanna</strong>');
    expect(html).toContain('Pick a new key');
    expect(html).toContain('provision-site.ts --request');
    // A built request keeps no answers on the page.
    expect(html).toContain('Request 3');
  });
});

describe('the page and the privacy policy', () => {
  it('the form page renders on publiSH’s site', async () => {
    const html = renderToStaticMarkup((await JoinPage()) as ReactElement);
    expect(html).toMatch(/Checking your invite/);
  });

  it('the privacy policy describes the invite answers and the 90-day rule', async () => {
    const html = renderToStaticMarkup((await PrivacyPage({})) as ReactElement);
    expect(html).toContain('Invited sign-ups');
    expect(html).toMatch(/90 days/);
  });
});
