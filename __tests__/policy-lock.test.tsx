// The policy picker, slice 3 (docs/policy-picker-design.md): the platform owner locks a hosted site's wording from
// publiSH's owner board, through a signed call to the site (lib/policy-lock.ts, app/api/publish/policy-lock). The
// site stores the lock (site_policy.locked_kind, migration 0082); the picker and the copy editor become read-only.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let sqlite: DatabaseSync;
let cookieHeader = '';
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { role: 'admin' } }) }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(cookieHeader ? { cookie: cookieHeader } : {}) }));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('NOT_FOUND'); }, redirect: (to: string) => { throw new Error(`REDIRECT ${to}`); }, useRouter: () => ({ refresh: () => {}, push: () => {} }) }));

const sr = await import('@/lib/signed-report');
const pl = await import('@/lib/policy-lock');
const { getSitePolicy, pickPolicyKind, setPolicyLock, setSitePolicyKind } = await import('@/lib/privacy-policy');
const { editedPolicy } = await import('@/components/policies/EditedPolicy');
const { setSiteKey, site } = await import('@/lib/site');
const { SITES } = await import('@/lib/sites');
const owner = await import('@/lib/publish-owner');
const lockRoute = await import('@/app/api/publish/policy-lock/route');
const ownerRoute = await import('@/app/api/publish/owner/policy-lock/route');
const { POST: policiesApi } = await import('@/app/api/admin/policies/route');
const { POST: copyApi, PUT: saveApi } = await import('@/app/api/admin/policies/[page]/route');
const { default: PoliciesPage } = await import('@/app/(admin)/admin/policies/page');
const { default: EditorPage } = await import('@/app/(admin)/admin/policies/[page]/page');
const { default: PolicyLocksBoard } = await import('@/components/owner/PolicyLocksBoard');

const MASTER = 'm'.repeat(48);
const SESSION = 's'.repeat(48);
const KEY = 'testcandles';
const URL_ = 'https://testcandles.example/api/publish/policy-lock';
const testSite = () => (SITES as unknown as Record<string, { policyLock?: string }>)[KEY];
const db = () => d1(sqlite);
const rows = (sql: string) => sqlite.prepare(sql).all();

beforeEach(async () => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  setSiteKey(KEY);
  vi.stubEnv('REPORT_KEY', await sr.siteReportKey(MASTER, KEY));
  vi.stubEnv('PUBLISH_REPORT_SECRET', '');
  vi.stubEnv('PUBLISH_OWNER_SESSION_SECRET', SESSION);
});
afterEach(() => {
  delete testSite().policyLock;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  setSiteKey(undefined);
  cookieHeader = '';
});

const keyFor = (siteKey = KEY) => sr.siteReportKey(MASTER, siteKey);
const body = (b: unknown) => JSON.stringify(b);
/** A request as publiSH would send it, signed over `signedBody`, carrying `sentBody`. */
async function ask(sentBody: unknown, opts: { key?: string; signFor?: string; signedBody?: unknown; nowSec?: number } = {}) {
  const sent = typeof sentBody === 'string' ? sentBody : body(sentBody);
  const signed = opts.signedBody === undefined ? sent : typeof opts.signedBody === 'string' ? opts.signedBody : body(opts.signedBody);
  const headers = await pl.signLockRequest(opts.key ?? (await keyFor()), opts.signFor ?? KEY, signed, opts.nowSec);
  const res = await lockRoute.POST(new Request(URL_, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: sent }));
  return { res, nonce: headers[sr.H.nonce] };
}
const status = async (sentBody: unknown, opts?: Parameters<typeof ask>[1]) => (await ask(sentBody, opts)).res.status;
const READ = { op: 'read' };
const lock = (kind: string | null) => ({ op: 'lock', kind });

describe('POST /api/publish/policy-lock answers only a request signed with this site’s own key', () => {
  it('a signed read gets the state, signed back, and nothing else', async () => {
    const { res, nonce } = await ask(READ);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const text = await res.text();
    expect(await pl.checkLockResponse(await keyFor(), nonce, text, res.headers.get(sr.H.sig) ?? '')).toBe(true);
    expect(pl.readLockState(text)).toEqual({ locked: null, by: null, shown: site().businessKind, underlying: site().businessKind });
    expect(Object.keys(JSON.parse(text)).sort()).toEqual(['by', 'locked', 'shown', 'underlying']);
  });

  it('refuses no signature, a wrong key, an old time, a changed body, another site’s name and a second use', async () => {
    expect((await lockRoute.POST(new Request(URL_, { method: 'POST', body: body(READ) }))).status).toBe(401);
    expect(await status(READ, { key: 'k'.repeat(64) })).toBe(401);
    expect(await status(READ, { nowSec: Math.floor(Date.now() / 1000) - 120 })).toBe(401);
    // Signed for a read, sent as a lock to services: the body's hash no longer matches.
    expect(await status(lock('services'), { signedBody: READ })).toBe(401);
    expect(rows('SELECT locked_kind FROM site_policy')).toEqual([]);
    // This site's own key, signing for another site's name.
    expect(await status(READ, { signFor: '4u3d' })).toBe(401);
    // A key made for another site opens nothing here.
    expect(await status(READ, { key: await keyFor('4u3d'), signFor: '4u3d' })).toBe(401);
    const once = await pl.signLockRequest(await keyFor(), KEY, body(READ));
    const send = () => lockRoute.POST(new Request(URL_, { method: 'POST', headers: once, body: body(READ) }));
    expect((await send()).status).toBe(200);
    expect((await send()).status).toBe(409);
  });

  it('a monthly report’s signature cannot open it, nor a lock’s signature open a report', async () => {
    const report = await sr.signReportRequest(await keyFor(), KEY, '2026-11');
    expect((await lockRoute.POST(new Request(URL_, { method: 'POST', headers: report, body: body(READ) }))).status).toBe(401);
    const { signLockRequest } = pl;
    const headers = await signLockRequest(await keyFor(), KEY, body(READ));
    const reportRoute = await import('@/app/api/publish/report/route');
    expect((await reportRoute.GET(new Request('https://testcandles.example/api/publish/report?month=2026-11', { headers }))).status).toBe(401);
  });

  it('refuses a body that says more than read or lock, and an unknown pack', async () => {
    for (const bad of [{ op: 'delete' }, { op: 'read', extra: 1 }, { op: 'lock' }, { op: 'lock', kind: 'platform' }, { op: 'lock', kind: 'x', y: 1 }, [], 'not json']) {
      expect(await status(typeof bad === 'string' ? bad : bad)).toBe(400);
    }
    expect(await status('x'.repeat(pl.MAX_BODY + 1))).toBe(400);
    expect(await status('x'.repeat(pl.MAX_BODY * 4 + 1))).toBe(413);
    expect(rows('SELECT locked_kind FROM site_policy')).toEqual([]);
  });

  it('is off without its own key, with a master pasted in its place, and on publiSH’s own site', async () => {
    vi.stubEnv('REPORT_KEY', '');
    expect(await status(READ)).toBe(404);
    vi.stubEnv('REPORT_KEY', MASTER);
    vi.stubEnv('PUBLISH_REPORT_SECRET', MASTER);
    expect(await status(READ, { key: MASTER })).toBe(404);
    vi.stubEnv('REPORT_KEY', await keyFor());
    setSiteKey('showcase');
    expect(await status(READ)).toBe(404);
  });

  it('answers a new request only 120 an hour, with its own nonce table', async () => {
    for (let i = 0; i < pl.PER_HOUR; i++) expect(await status(READ)).toBe(200);
    expect(await status(READ)).toBe(429);
    expect(rows('SELECT COUNT(*) AS n FROM report_requests')).toEqual([{ n: 0 }]);
  });
});

describe('locking a site', () => {
  it('the lock shows that wording, keeps the pick and the template behind it, and lifting it gives them back', async () => {
    await pickPolicyKind(db(), 'food');
    expect((await ask(lock('services'))).res.status).toBe(200);
    expect(rows('SELECT kind, pinned, locked_kind AS l FROM site_policy')).toEqual([{ kind: 'food', pinned: 1, l: 'services' }]);
    expect(await getSitePolicy(db())).toMatchObject({ kind: 'services', lock: 'services', lockBy: 'owner', underlying: 'food', by: 'lock', pinned: true });
    // A Home template published while locked only remembers its kind.
    expect(await setSitePolicyKind(db(), 'events')).toBe(false);
    expect(await getSitePolicy(db())).toMatchObject({ kind: 'services', templateKind: 'events' });
    const lifted = await ask(lock(null));
    expect(pl.readLockState(await lifted.res.text())).toMatchObject({ locked: null, by: null, shown: 'food', underlying: 'food' });
    expect(await getSitePolicy(db())).toMatchObject({ kind: 'food', lock: null, by: 'pick' });
  });

  it('locking a site that has never picked works without a row, and answers what it now shows', async () => {
    expect(rows('SELECT * FROM site_policy')).toEqual([]);
    const { res } = await ask(lock('events'));
    expect(pl.readLockState(await res.text())).toMatchObject({ locked: 'events', by: 'owner', shown: 'events', underlying: site().businessKind });
    expect(JSON.parse(await (await ask(READ)).res.text()).locked).toBe('events');
    // The row it made does not look like a pick.
    expect(await getSitePolicy(db())).toMatchObject({ pinned: false, templateKind: null });
  });

  it('the date the policy shows moves when the wording shown changes, and not when it does not', async () => {
    const same = site().businessKind;
    await setPolicyLock(db(), same, new Date('2026-12-20T10:00:00Z'));
    expect((await getSitePolicy(db())).switchedAt).toBeNull();
    await setPolicyLock(db(), same === 'events' ? 'food' : 'events', new Date('2026-12-21T10:00:00Z'));
    expect((await getSitePolicy(db())).switchedAt).toBe('2026-12-21T10:00:00.000Z');
    await setPolicyLock(db(), null, new Date('2026-12-22T10:00:00Z'));
    expect((await getSitePolicy(db())).switchedAt).toBe('2026-12-22T10:00:00.000Z');
    // Lifting a lock that was not changing anything leaves the date alone.
    await setPolicyLock(db(), same, new Date('2026-12-23T10:00:00Z'));
    await setPolicyLock(db(), null, new Date('2026-12-24T10:00:00Z'));
    expect((await getSitePolicy(db())).switchedAt).toBe('2026-12-22T10:00:00.000Z');
  });

  it('a lock in lib/sites.ts wins, shows as the code’s, and the owner button cannot lift it', async () => {
    await ask(lock('events'));
    testSite().policyLock = 'shops';
    expect(await getSitePolicy(db())).toMatchObject({ kind: 'shops', lock: 'shops', lockBy: 'code' });
    const refused = await ask(lock(null));
    expect(refused.res.status).toBe(409);
    const text = await refused.res.text();
    expect(JSON.parse(text)).toMatchObject({ error: expect.stringContaining('set in its code') });
    expect(await pl.checkLockResponse(await keyFor(), refused.nonce, text, refused.res.headers.get(sr.H.sig) ?? '')).toBe(true);
    expect(rows('SELECT locked_kind AS l FROM site_policy')).toEqual([{ l: 'events' }]);
  });

  it('a site without migration 0082 still shows its wording, and the lock call says what is missing', async () => {
    sqlite.exec('DROP TABLE site_policy; CREATE TABLE site_policy (id INTEGER PRIMARY KEY CHECK (id = 1), kind TEXT NOT NULL, changed_at TEXT NOT NULL, pinned INTEGER NOT NULL DEFAULT 0, template_kind TEXT);');
    sqlite.exec("INSERT INTO site_policy (id, kind, changed_at, pinned) VALUES (1, 'food', '1970-01-01T00:00:00.000Z', 1)");
    expect(await getSitePolicy(db())).toMatchObject({ kind: 'food', lock: null, pinned: true });
    const { res } = await ask(lock('events'));
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ error: expect.stringContaining('0082') });
  });
});

describe('what a locked site’s owner can do', () => {
  const adminCall = (url: string, method: string, b?: unknown) =>
    new Request(`http://localhost${url}`, { method, headers: { 'content-type': 'application/json', origin: 'http://localhost' }, body: b === undefined ? undefined : JSON.stringify(b) });
  const pageCtx = (page: string) => ({ params: Promise.resolve({ page }) });
  const html = (el: unknown) => renderToStaticMarkup(el as ReactElement);

  it('cannot pick or follow, and the picker page reads “Chosen by Left Hand Dev”', async () => {
    await ask(lock('services'));
    const pick = await policiesApi(adminCall('/api/admin/policies', 'POST', { action: 'use', kind: 'food' }));
    expect(pick.status).toBe(403);
    expect((await policiesApi(adminCall('/api/admin/policies', 'POST', { action: 'follow' }))).status).toBe(403);
    expect(await getSitePolicy(db())).toMatchObject({ kind: 'services', pinned: false });
    const page = html(await PoliciesPage({ searchParams: Promise.resolve({}) }));
    expect(page).toContain('Chosen by Left Hand Dev');
    expect(page).toContain('Left Hand Dev locked this for your site');
  });

  it('cannot copy or save, and a copy made before the lock is not shown while it holds, but comes back after', async () => {
    expect((await copyApi(adminCall('/api/admin/policies/terms', 'POST', { action: 'copy' }), pageCtx('terms'))).status).toBe(200);
    expect(await editedPolicy(db(), 'terms')).not.toBeNull();
    await ask(lock('events'));
    expect(await editedPolicy(db(), 'terms')).toBeNull();
    expect((await copyApi(adminCall('/api/admin/policies/privacy', 'POST', { action: 'copy' }), pageCtx('privacy'))).status).toBe(403);
    expect((await saveApi(adminCall('/api/admin/policies/terms', 'PUT', { blocks: [] }), pageCtx('terms'))).status).toBe(403);
    expect(html(await EditorPage({ params: Promise.resolve({ page: 'terms' }) }))).toContain('Your copy is not shown while it is locked');
    await ask(lock(null));
    expect(await editedPolicy(db(), 'terms')).not.toBeNull();
    expect((await copyApi(adminCall('/api/admin/policies/privacy', 'POST', { action: 'copy' }), pageCtx('privacy'))).status).toBe(200);
  });
});

describe('the owner board', () => {
  const ORIGIN = 'https://publish.lefthanddev.com';
  const post = (form: Record<string, string>, headers: Record<string, string> = { origin: ORIGIN }) =>
    ownerRoute.POST(new Request(`${ORIGIN}/api/publish/owner/policy-lock`, { method: 'POST', headers: { ...headers, 'content-type': 'application/x-www-form-urlencoded', cookie: cookieHeader }, body: new URLSearchParams(form) }));
  /** publiSH's fetch to a site: the site's own route, answering as that site. One at a time, as only one site is "this" site here. */
  let queue: Promise<unknown> = Promise.resolve();
  const siteFetch = (mangle?: (b: string) => string) =>
    ((input: RequestInfo | URL, init?: RequestInit) => {
      const run = queue.then(async () => {
        setSiteKey(KEY);
        try {
          const res = await lockRoute.POST(new Request(String(input), init));
          const text = await res.text();
          return new Response(mangle ? mangle(text) : text, { status: res.status, headers: res.headers });
        } finally {
          setSiteKey('showcase');
        }
      });
      queue = run.catch(() => null);
      return run;
    }) as typeof fetch;
  beforeEach(async () => {
    setSiteKey('showcase');
    vi.stubEnv('PUBLISH_REPORT_SECRET', MASTER);
    cookieHeader = (await owner.ownerSessionCookie({ email: 'owner@example.com', name: 'Owner' }, SESSION)).split(';')[0];
    vi.stubGlobal('fetch', siteFetch());
  });
  const state = () => {
    const before = site().key;
    setSiteKey(KEY);
    try {
      return rows('SELECT locked_kind AS l FROM site_policy');
    } finally {
      setSiteKey(before);
    }
  };

  it('locks a site and lifts the lock through the signed call, for the signed-in owner only', async () => {
    expect((await post({ site: KEY, kind: 'events' })).headers.get('location')).toContain('did=locked');
    expect(state()).toEqual([{ l: 'events' }]);
    expect((await post({ site: KEY, kind: '' })).headers.get('location')).toContain('did=unlocked');
    expect(state()).toEqual([{ l: null }]);
    cookieHeader = '';
    expect((await post({ site: KEY, kind: 'food' })).headers.get('location')).toContain('error=signed_out');
    cookieHeader = (await owner.ownerSessionCookie({ email: 'owner@example.com', name: 'Owner' }, SESSION)).split(';')[0];
    expect((await post({ site: KEY, kind: 'food' }, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await post({ site: 'nope', kind: 'food' })).headers.get('location')).toContain('error=failed');
    expect((await post({ site: KEY, kind: 'platform' })).headers.get('location')).toContain('error=failed');
    expect((await post({ site: `${KEY}-staging`, kind: 'food' })).headers.get('location')).toContain('error=failed');
    expect(state()).toEqual([{ l: null }]);
  });

  it('says why when the site cannot be asked, or does not accept it, or answers wrongly', async () => {
    vi.stubEnv('PUBLISH_REPORT_SECRET', '');
    expect(decodeURIComponent((await post({ site: KEY, kind: 'food' })).headers.get('location') ?? '')).toContain('PUBLISH_REPORT_SECRET is not set');
    vi.stubEnv('PUBLISH_REPORT_SECRET', MASTER);
    vi.stubGlobal('fetch', siteFetch((t) => t.replace('"events"', '"food"')));
    expect(decodeURIComponent((await post({ site: KEY, kind: 'events' })).headers.get('location') ?? '')).toContain('not signed');
    vi.stubGlobal('fetch', (async () => { throw new Error('down'); }) as unknown as typeof fetch);
    expect(decodeURIComponent((await post({ site: KEY, kind: 'events' })).headers.get('location') ?? '')).toContain('did not answer');
    // A lock in the site's code: the site says so, signed, and the board shows its words.
    vi.stubGlobal('fetch', siteFetch());
    testSite().policyLock = 'shops';
    expect(decodeURIComponent((await post({ site: KEY, kind: '' })).headers.get('location') ?? '')).toContain('set in its code');
  });

  it('scoped policy reads and saves never contact an unlisted live site', async () => {
    vi.stubEnv('PUBLISH_LOGIN_SITES', '{}');
    const network = vi.fn(async () => new Response(null, { status: 500 }));
    vi.stubGlobal('fetch', network);
    const html = renderToStaticMarkup((await PoliciesPage({ searchParams: Promise.resolve({}) })) as ReactElement);
    expect(html).toContain('Only configured test sites');
    expect(decodeURIComponent((await post({ site: KEY, kind: 'events' })).headers.get('location') ?? '')).toContain('outside the configured test scope');
    expect(network).not.toHaveBeenCalled();
  });

  it('the tab lists each live site with its lock, a form for the lock, and the code lock as read-only', async () => {
    const tab = async () => renderToStaticMarkup((await PoliciesPage({ searchParams: Promise.resolve({}) })) as ReactElement);
    const first = await tab();
    expect(first).toContain('Policies');
    expect(first).toContain('Lock this site’s wording to');
    expect(first).toContain('No lock (its owner chooses)');
    await ask(lock('services')).catch(() => null);
    cookieHeader = '';
    await expect(PoliciesPage({ searchParams: Promise.resolve({}) })).rejects.toThrow('REDIRECT /admin');
    const board = renderToStaticMarkup(
      <PolicyLocksBoard
        owner={{ email: 'owner@example.com', name: 'Owner' } as never}
        cards={[
          { key: 'a', name: 'Alpha', url: 'https://alpha.example', state: { ok: true, state: { locked: 'food', by: 'code', shown: 'food', underlying: 'shops' } } },
          { key: 'b', name: 'Bravo', url: 'https://bravo.example', state: { ok: true, state: { locked: 'events', by: 'owner', shown: 'events', underlying: 'shops' } } },
          { key: 'c', name: 'Charlie', url: 'https://charlie.example', state: { ok: false, why: 'The site did not answer.' } },
        ]}
        locksOff
      />
    );
    expect(board).toContain('Locked: Food and drink');
    expect(board).toContain('only a deploy lifts it');
    expect(board).toContain('Without the lock it would show Shops and makers');
    expect(board).toContain('The site did not answer.');
    expect(board).toContain('Locking is off');
    expect(board.match(/Save lock/g)?.length).toBe(1);
  });
});

describe('publiSH’s gate lets the Policies tab through', () => {
  it('the /admin/policies page and its lock POST pass the showcase gate, with owner-only headers; nothing else under it', async () => {
    const { showcaseGate, withOwnerAdminHeaders } = await import('@/lib/showcase');
    const ORIGIN = 'https://publish.lefthanddev.com';
    // Without these the live board redirected the tab to the gallery and refused the lock with a 405 (2026-12-11).
    expect(showcaseGate(new Request(`${ORIGIN}/admin/policies`))).toBeNull();
    expect(showcaseGate(new Request(`${ORIGIN}/api/publish/owner/policy-lock`, { method: 'POST' }))).toBeNull();
    expect(showcaseGate(new Request(`${ORIGIN}/admin/policies/x`))!.status).toBe(302);
    const page = withOwnerAdminHeaders(new Request(`${ORIGIN}/admin/policies`), new Response('ok'));
    expect(page.headers.get('cache-control')).toBe('private, no-store');
    expect(page.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  });
});
