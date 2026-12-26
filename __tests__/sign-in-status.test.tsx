// Which ways a site can be signed in to (lib/sign-in-status.ts): the site's own answer to publiSH (GET
// /api/auth/handoff, behind the shared secret), publiSH's reading of it, the board's line on each card, and the site's
// /login sending "Sign in with LeftHandDev" to publiSH's login page when it has no button of its own. A live site keeps
// LeftHandDev AND username and password (owner, 2026-12-12). Made-up sites only.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import { TEST_LEDGER_SQL } from './helpers/test-sites';

let sqlite: DatabaseSync;
let cookieHeader = '';
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => null, signIn: vi.fn() }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(cookieHeader ? { cookie: cookieHeader } : {}) }));
vi.mock('next/navigation', () => ({ redirect: () => { throw new Error('NEXT_REDIRECT'); }, useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: () => {}, replace: () => {} }) }));
vi.mock('next-auth/react', () => ({ signIn: vi.fn(), useSession: () => ({ data: null, status: 'unauthenticated' }) }));

const { SITES } = await import('@/lib/sites');
const { parseSignIn, readSignIns, signInLine, publishLoginUrlFor, hasCustomers, PUBLISH_LOGIN_PAGE } = await import('@/lib/sign-in-status');
const { siteHandoffSecret, usableMaster } = await import('@/lib/handoff-secret');
const { choiceAllowed } = await import('@/lib/publish-login-sites');
const { setSiteKey } = await import('@/lib/site');
const handoffRoute = await import('@/app/api/auth/handoff/route');
const { default: LoginClient } = await import('@/app/login/LoginClient');
const owner = await import('@/lib/publish-owner');
const { default: AdminPage } = await import('@/app/(admin)/admin/page');

const SECRET = 'h'.repeat(40);
const SESSION = 's'.repeat(48);
const site = (k: string) => SITES[k as keyof typeof SITES] as { publishLogin?: boolean; legal: { siteUrl: string } };
const ask = (secret: string | null = SECRET) => handoffRoute.GET(new Request('https://testclub.lefthanddev.com/api/auth/handoff', { headers: secret ? { 'x-publish-handoff': secret } : {} }));

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  sqlite.exec(TEST_LEDGER_SQL);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  delete site('testclub').publishLogin;
  delete site('testcandles').publishLogin;
  setSiteKey(undefined);
});

describe('the site’s own answer to publiSH', () => {
  beforeEach(() => {
    setSiteKey('testclub');
    site('testclub').publishLogin = true;
    vi.stubEnv('PUBLISH_HANDOFF_SECRET', SECRET);
  });

  it('two booleans, only with the shared secret', async () => {
    const res = await ask();
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ ok: true, signIn: { lhdOwn: false, password: true } });
    for (const s of [null, 'x'.repeat(40), SECRET + 'x']) expect((await ask(s)).status, String(s)).toBe(404);
  });

  it('says what is really on: its own LeftHandDev client, and the password switch', async () => {
    vi.stubEnv('AUTH_LHD_ID', 'client');
    vi.stubEnv('AUTH_LHD_SECRET', 'secret');
    vi.stubEnv('PASSWORD_LOGIN', 'off');
    expect(await (await ask()).json()).toEqual({ ok: true, signIn: { lhdOwn: true, password: false } });
  });

  it('a site without publishLogin, or without the secret, answers nothing (404)', async () => {
    delete site('testclub').publishLogin;
    expect((await ask()).status).toBe(404);
    site('testclub').publishLogin = true;
    vi.stubEnv('PUBLISH_HANDOFF_SECRET', 'short');
    expect((await ask('short')).status).toBe(404);
  });
});

describe('each site’s own secret (lib/handoff-secret.ts, #92 review)', () => {
  it('is hex(HMAC-SHA256(master, key)): different per site, never the master, the same every time', async () => {
    const a = await siteHandoffSecret(SECRET, 'testclub');
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).toBe(await siteHandoffSecret(SECRET, 'testclub'));
    expect(a).not.toBe(await siteHandoffSecret(SECRET, 'testcandles'));
    expect(a).not.toBe(await siteHandoffSecret('g'.repeat(40), 'testclub'));
    const { createHmac } = await import('node:crypto');
    expect(a).toBe(createHmac('sha256', SECRET).update('testclub').digest('hex'));
    expect(usableMaster(SECRET)).toBe(true);
    for (const m of [undefined, null, '', 'x'.repeat(31), 42]) expect(usableMaster(m), String(m)).toBe(false);
  });

  it('a test copy’s value is for its address too: never the live site’s, and the script agrees', async () => {
    const live = await siteHandoffSecret(SECRET, 'testclub');
    const copy = await siteHandoffSecret(SECRET, 'testclub', 'https://testclub-staging.example');
    expect(copy).not.toBe(live);
    expect(copy).not.toBe(await siteHandoffSecret(SECRET, 'testclub', 'https://other.example'));
    const { execFileSync, spawnSync } = await import('node:child_process');
    expect(execFileSync('node', ['scripts/handoff-secret.mjs', 'testclub', 'https://testclub-staging.example'], { input: SECRET, encoding: 'utf8' })).toBe(copy);
    // https://host:443 is https://host, as publiSH's new URL(base).origin has it.
    expect(execFileSync('node', ['scripts/handoff-secret.mjs', 'testclub', 'https://testclub-staging.example:443'], { input: SECRET, encoding: 'utf8' })).toBe(copy);
    expect(execFileSync('node', ['scripts/handoff-secret.mjs', 'testclub', 'https://testclub-staging.example/'], { input: SECRET, encoding: 'utf8' })).toBe(copy);
    for (const bad of ['http://plain.example', 'https://x.example/path', 'https://x.example?q=1', 'nope'])
      expect(spawnSync('node', ['scripts/handoff-secret.mjs', 'testclub', bad], { input: SECRET }).status, bad).toBe(2);
    // The board's read sends a moved key its own value too.
    const fetchImpl = vi.fn(async (_u: RequestInfo | URL, init?: RequestInit) => {
      expect(new Headers(init?.headers).get('x-publish-handoff')).toBe(copy);
      return Response.json({ ok: true, signIn: { lhdOwn: false, password: true } });
    });
    expect(await readSignIns([{ key: 'testclub', open: 'handoff', staging: false }], [{ key: 'testclub', base: 'https://testclub-staging.example', binding: null, overrideOrigin: 'https://testclub-staging.example' }], SECRET, fetchImpl as typeof fetch)).toEqual([{ kind: 'answered', signIn: { lhdOwn: false, password: true } }]);
  });

  it('scripts/handoff-secret.mjs prints the same value with no newline, and refuses a short master or a bad key', async () => {
    const { execFileSync, spawnSync } = await import('node:child_process');
    // The master comes on stdin (a trailing newline is fine), never from the command line or the environment.
    const out = execFileSync('node', ['scripts/handoff-secret.mjs', 'testclub'], { input: SECRET + '\n', encoding: 'utf8' });
    expect(out).toBe(await siteHandoffSecret(SECRET, 'testclub'));
    expect(spawnSync('node', ['scripts/handoff-secret.mjs', 'testclub'], { input: 'short' }).status).toBe(2);
    expect(spawnSync('node', ['scripts/handoff-secret.mjs', '../x'], { input: SECRET }).status).toBe(2);
    expect(spawnSync('node', ['scripts/handoff-secret.mjs', 'testclub'], { input: '', env: { ...process.env, PUBLISH_HANDOFF_MASTER: SECRET } }).status).toBe(2);
    // --master-file instead of stdin.
    const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
    const dir = mkdtempSync(path.join((await import('node:os')).homedir(), '.cache', 'hs-'));
    writeFileSync(path.join(dir, 'm'), SECRET, { mode: 0o600 });
    expect(execFileSync('node', ['scripts/handoff-secret.mjs', 'testclub', '--master-file', path.join(dir, 'm')], { input: '', encoding: 'utf8' })).toBe(out);
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('publiSH reading it', () => {
  const rows = [
    { key: 'a', open: 'handoff' as const, staging: false },
    { key: 'b', open: 'handoff' as const, staging: false },
    { key: 'c', open: 'link' as const, staging: false },
    { key: 'a-staging', open: 'link' as const, staging: true },
    { key: 'd', open: 'handoff' as const, staging: false },
    // A staging copy is never asked, even one that would open through the handoff.
    { key: 'd-staging', open: 'handoff' as const, staging: true },
    // Not one of the sites publiSH hands off to: no address to ask.
    { key: 'e', open: 'handoff' as const, staging: false },
    // Only https (or the site's service binding).
    { key: 'f', open: 'handoff' as const, staging: false },
  ];
  const targets = [
    { key: 'a', base: 'https://a.example', binding: null },
    { key: 'b', base: 'https://b.example/', binding: null },
    { key: 'd', base: 'https://d.example', binding: null },
    { key: 'f', base: 'http://f.example', binding: null },
  ];

  it('asks each site at the login page’s address with that site’s own secret; an odd or missing answer is no answer', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const u = String(input);
      const key = /^https:\/\/([a-z])\./.exec(u)?.[1] ?? '';
      expect(new Headers(init?.headers).get('x-publish-handoff')).toBe(await siteHandoffSecret(SECRET, key));
      if (u === 'https://a.example/api/auth/handoff') return Response.json({ ok: true, signIn: { lhdOwn: false, password: true } });
      if (u === 'https://b.example/api/auth/handoff') return Response.json({ ok: false }, { status: 404 });
      throw new Error('down');
    });
    expect(await readSignIns(rows, targets, SECRET, fetchImpl as typeof fetch)).toEqual([
      { kind: 'answered', signIn: { lhdOwn: false, password: true } },
      { kind: 'no-answer' },
      null,
      null,
      { kind: 'no-answer' },
      null,
      { kind: 'no-answer' },
      { kind: 'no-answer' },
    ]);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('a site’s service binding is used when publiSH has one (any base)', async () => {
    const binding = { fetch: vi.fn(async () => Response.json({ ok: true, signIn: { lhdOwn: true, password: false } })) };
    const fetchImpl = vi.fn();
    expect(await readSignIns([{ key: 'g', open: 'handoff', staging: false }], [{ key: 'g', base: 'http://internal', binding: binding as unknown as { fetch: typeof fetch } }], SECRET, fetchImpl)).toEqual([{ kind: 'answered', signIn: { lhdOwn: true, password: false } }]);
    expect(binding.fetch).toHaveBeenCalledTimes(1);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('without a usable master it asks no one', async () => {
    const fetchImpl = vi.fn();
    const none = [{ kind: 'no-secret' }, { kind: 'no-secret' }, null, null, { kind: 'no-secret' }, null, { kind: 'no-secret' }, { kind: 'no-secret' }];
    expect(await readSignIns(rows, targets, undefined, fetchImpl)).toEqual(none);
    expect(await readSignIns(rows, targets, 'short', fetchImpl)).toEqual(none);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('trusts two booleans and nothing else', () => {
    expect(parseSignIn({ ok: true, signIn: { lhdOwn: true, password: false } })).toEqual({ lhdOwn: true, password: false });
    for (const b of [null, {}, { ok: true }, { ok: false, signIn: { lhdOwn: true, password: true } }, { ok: true, signIn: { lhdOwn: 'yes', password: true } }, { ok: true, signIn: { lhdOwn: true } }])
      expect(parseSignIn(b), JSON.stringify(b)).toBeNull();
  });
});

describe('the board’s line', () => {
  const live = { open: 'handoff' as const, staging: false };
  it('says what works, or exactly what is missing', () => {
    expect(signInLine(live, { kind: 'answered', signIn: { lhdOwn: false, password: true } })).toEqual({ ok: true, text: 'Sign-in: LeftHandDev (through publiSH’s login page) · username and password on.' });
    expect(signInLine(live, { kind: 'answered', signIn: { lhdOwn: true, password: false } })?.text).toBe('Sign-in: LeftHandDev (publiSH’s login page and its own button) · username and password off.');
    expect(signInLine(live, { kind: 'no-answer' })).toMatchObject({ ok: false, text: expect.stringMatching(/its own PUBLISH_HANDOFF_SECRET \(scripts\/handoff-secret\.mjs\), or it’s down/) });
    expect(signInLine(live, { kind: 'no-secret' })).toMatchObject({ ok: false, text: expect.stringMatching(/publiSH has no PUBLISH_HANDOFF_SECRET/) });
    expect(signInLine({ open: 'link', staging: false }, null)).toMatchObject({ ok: false, text: expect.stringMatching(/no publishLogin/) });
    expect(signInLine({ open: 'link', staging: true }, null)).toBeNull();
  });

  it('shows on the site’s card on publiSH’s board', async () => {
    setSiteKey('showcase');
    site('testcandles').publishLogin = true;
    vi.stubEnv('PUBLISH_OWNER_SESSION_SECRET', SESSION);
    vi.stubEnv('PUBLISH_HANDOFF_SECRET', SECRET);
    const base = site('testcandles').legal.siteUrl.replace(/\/$/, '');
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === `${base}/api/auth/handoff` && new Headers(init?.headers).get('x-publish-handoff') === (await siteHandoffSecret(SECRET, 'testcandles'))) return Response.json({ ok: true, signIn: { lhdOwn: false, password: true } });
      throw new Error('offline');
    }));
    cookieHeader = (await owner.ownerSessionCookie({ email: 'owner@example.com', name: 'Owner' }, SESSION)).split(';')[0];
    const html = renderToStaticMarkup((await AdminPage({ searchParams: Promise.resolve({}) })) as ReactElement);
    const from = html.indexOf('id="site-testcandles"');
    const card = html.slice(from, html.indexOf('id="site-', from + 1) > from ? html.indexOf('id="site-', from + 1) : undefined);
    expect(card).toContain('data-part="sign-in"');
    expect(card).toContain('Sign-in: LeftHandDev (through publiSH’s login page) · username and password on.');
  });
});

describe('the site’s own /login', () => {
  it('with no button of its own, goes to publiSH’s login page, only when publiSH can hand back and the site has no customers', () => {
    const base = { lhdOwn: false, publishLogin: true, handoffSecret: SECRET, customers: false };
    expect(publishLoginUrlFor(base)).toBe(PUBLISH_LOGIN_PAGE);
    expect(publishLoginUrlFor({ ...base, lhdOwn: true })).toBeUndefined();
    expect(publishLoginUrlFor({ ...base, publishLogin: false })).toBeUndefined();
    expect(publishLoginUrlFor({ ...base, handoffSecret: null })).toBeUndefined();
    // publiSH's page hands back admins only: a customer would end at "no site" (owner, 2026-12-12, Q3).
    expect(publishLoginUrlFor({ ...base, customers: true })).toBeUndefined();
    expect(PUBLISH_LOGIN_PAGE).toBe('https://publish.lefthanddev.com/login');
  });

  it('a site has customers when something is for sale or it has classes', () => {
    expect(hasCustomers({ noShop: true })).toBe(false);
    expect(hasCustomers({ noShop: true, classes: true })).toBe(true);
    expect(hasCustomers({})).toBe(true);
    expect(hasCustomers({ noShop: false })).toBe(true);
  });

  it('the button is a link there, beside the username and password form', () => {
    const html = renderToStaticMarkup(<LoginClient passwordLogin lhdReady={false} publishLoginUrl={PUBLISH_LOGIN_PAGE} />);
    expect(html).toMatch(/<a href="https:\/\/publish\.lefthanddev\.com\/login"[^>]*>Sign in with LeftHandDev<\/a>/);
    expect(html).not.toContain('isn’t set up on this site yet');
    expect(html).toContain('type="password"');
    // Not set up is said only when nothing else works: beside a working form it reads as if something is broken.
    const form = renderToStaticMarkup(<LoginClient passwordLogin lhdReady={false} />);
    expect(form).not.toContain('LeftHandDev');
    expect(form).toContain('type="password"');
    const none = renderToStaticMarkup(<LoginClient passwordLogin={false} lhdReady={false} />);
    expect(none).toContain('isn’t set up on this site yet');
  });
});

describe('publiSH’s chooser (several sites)', () => {
  const ORIGINS = ['https://a.example', 'https://b.example'];
  const pass = 'e'.repeat(64);
  it('keeps only links to a site publiSH hands off to, to its /login with a pass', () => {
    expect(choiceAllowed(`https://a.example/login#handoff=${pass}`, ORIGINS)).toBe(true);
    for (const u of [`https://evil.example/login#handoff=${pass}`, `https://a.example.evil.example/login#handoff=${pass}`, `http://a.example/login#handoff=${pass}`, `https://a.example/admin#handoff=${pass}`, `https://a.example/login#handoff=xyz`, 42, null])
      expect(choiceAllowed(u, ORIGINS), String(u)).toBe(false);
    expect(choiceAllowed(`https://a.example/login#handoff=${pass}`, [])).toBe(false);
  });

  it('carries the choices in a short HttpOnly cookie, read back only through the same check (#101 review)', async () => {
    const { choicesCookie, readChoices, CHOICES_COOKIE } = await import('@/lib/publish-login-sites');
    const good = { name: 'A', url: `https://a.example/login#handoff=${pass}` };
    const bad = { name: 'Evil', url: `https://evil.example/login#handoff=${pass}` };
    const set = choicesCookie([good, bad]);
    expect(set.startsWith(`${CHOICES_COOKIE}=`)).toBe(true);
    expect(set).toMatch(/HttpOnly/);
    const value = set.split(';')[0].slice(CHOICES_COOKIE.length + 1);
    expect(readChoices(value, ORIGINS)).toEqual([good]);
    expect(readChoices(value, [])).toEqual([]);
    for (const v of [undefined, '', '!!!', Buffer.from('{"a":1}').toString('base64url'), Buffer.from('not json').toString('base64url')]) expect(readChoices(v, ORIGINS), String(v)).toEqual([]);
    const enc = (x: unknown) => Buffer.from(JSON.stringify(x)).toString('base64url');
    // Too big a cookie is refused whole; a long name is cut to 80.
    expect(readChoices(enc(Array.from({ length: 80 }, (_, i) => ({ name: 'n'.repeat(200) + i, url: good.url }))), ORIGINS)).toEqual([]);
    expect(readChoices(enc([{ name: 'n'.repeat(200), url: good.url }]), ORIGINS)[0].name).toHaveLength(80);
    const short = { name: 'a', url: `https://a.example/login#handoff=${pass}` };
    expect(readChoices(enc(Array.from({ length: 55 }, () => short)), ['https://a.example']).length).toBeLessThanOrEqual(50);
  });

  it('the login page shows server-checked choices, never ones read from the address (#101 review)', () => {
    const page = readFileSync('app/login/page.tsx', 'utf8');
    expect(page).toMatch(/readChoices\(/);
    expect(page).toMatch(/CHOICES_COOKIE/);
    const client = readFileSync('components/showcase/PublishLogin.tsx', 'utf8');
    expect(client).not.toMatch(/location\.hash|#sites=/);
    const pw = readFileSync('app/api/publish/login/route.ts', 'utf8');
    expect(pw).toMatch(/\.filter\(\(c\) => choiceAllowed\(c\.url, origins\)\)/);
  });

  it('a list too long for one cookie is never sent; the login page says so instead (#101 review)', async () => {
    const { choicesCookie, choicesFit, CHOICES_MAX_BYTES } = await import('@/lib/publish-login-sites');
    const list = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `A made-up site number ${i}`, url: `https://made-up-site-${i}.example/login#handoff=${pass}` }));
    expect(choicesFit(choicesCookie(list(10)))).toBe(true);
    expect(choicesFit(choicesCookie(list(25)))).toBe(false);
    expect(CHOICES_MAX_BYTES).toBeLessThan(4000);
    let n = 1;
    while (choicesFit(choicesCookie(list(n + 1)))) n++;
    expect(new TextEncoder().encode(choicesCookie(list(n))).length).toBeLessThanOrEqual(CHOICES_MAX_BYTES);
    const cb = readFileSync('app/api/publish/login/callback/route.ts', 'utf8');
    expect(cb).toMatch(/if \(!choicesFit\(choices\)\) return back\('too_many_sites'\);\s*return done\(`\$\{origin\}\/login\?choose=1`, undefined, choices\)/);
    const client = readFileSync('components/showcase/PublishLogin.tsx', 'utf8');
    expect(client).toMatch(/too_many_sites: '[^']*publiSH board/);
    expect(client).toMatch(/choices_expired: '[^']*expired/);
  });

  it('back with several sites but no list to show, the login page says it expired (#101 review)', () => {
    const page = readFileSync('app/login/page.tsx', 'utf8');
    expect(page).toMatch(/q\?\.error \?\? \(q\?\.choose && !choices \? 'choices_expired' : undefined\)/);
  });

  it('once /login has shown the list, the cookie is cleared (#101 review)', async () => {
    const { withChoicesCleared, CHOICES_COOKIE } = await import('@/lib/publish-login-sites');
    const res = () => new Response('page', { headers: { 'content-type': 'text/html' } });
    const req = (p: string, cookie?: string) => new Request(`https://publish.example${p}`, { headers: cookie ? { cookie } : {} });
    const cleared = withChoicesCleared(req('/login?choose=1', `a=1; ${CHOICES_COOKIE}=abc`), res());
    expect(cleared.headers.getSetCookie()).toEqual([`${CHOICES_COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0`]);
    expect(await cleared.text()).toBe('page');
    const plain = res();
    expect(withChoicesCleared(req('/login'), plain)).toBe(plain);
    const other = res();
    expect(withChoicesCleared(req('/admin', `${CHOICES_COOKIE}=abc`), other)).toBe(other);
    expect(readFileSync('custom-worker.js', 'utf8')).toMatch(/const res =\s*showcaseGate\(request\) \?\?\s*withChoicesCleared\(request, /);
  });

  it('a taken-down site shows no sign-in line on the board (#101 review)', () => {
    expect(readFileSync('app/(admin)/admin/page.tsx', 'utf8')).toMatch(/status === 'taken_down' \? null : signInLine\(/);
  });
});
