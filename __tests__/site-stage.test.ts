// A client site's stage chosen on publiSH's owner board (lib/site-stage.ts): preview, trial or live, followed
// with no redeploy, and never changed by a failure to ask publiSH.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import stub from './helpers/open-next-worker-stub.js';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import { currentStage, resetStageMemo, stageVars, storedStage, STAGE_MEMO_MS } from '@/lib/site-stage';
import { applyAction, blankSite, stageFor, type HostedSite } from '@/lib/trials';
import { ownerSiteRows, stageFromBoard } from '@/lib/publish-owner-sites';
import './helpers/test-sites';
import * as newSite from '../scripts/new-site.mjs';
import { withHomeCache } from '@/lib/edge-cache';

const app = vi.spyOn(stub, 'fetch');
vi.mock('../lib/shop-gate.ts', () => ({ gateResponse: async () => null }));
let boardDb: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(boardDb) }));

function db(upTo = Infinity): DatabaseSync {
  const sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql') && Number(n.slice(0, 4)) <= upTo).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  return sqlite;
}
const shopLive = (sqlite: DatabaseSync) => (sqlite.prepare('SELECT live FROM shop_settings WHERE id = 1').all()[0] as { live: number }).live;
const answer = (body: unknown) => (async () => Response.json(body)) as unknown as typeof fetch;
const fails = (async () => { throw new Error('offline'); }) as unknown as typeof fetch;

beforeEach(() => resetStageMemo());

describe('what each stage sets', () => {
  it('preview hides, trial opens to search, live is production and obeys a billing pause', () => {
    expect(stageVars('preview')).toEqual({ PREVIEW: 'open', TRIAL: '', SHOP_ENV: 'staging', BILLING: '' });
    expect(stageVars('trial')).toEqual({ PREVIEW: 'open', TRIAL: 'live', SHOP_ENV: 'staging', BILLING: '' });
    expect(stageVars('live')).toEqual({ PREVIEW: '', TRIAL: '', SHOP_ENV: 'production', BILLING: 'live' });
  });
});

describe('asking publiSH', () => {
  it('follows the stage, stores it, and sets the Go Live switch to match', async () => {
    const sqlite = db();
    const env = { SITE: 'testcandles', STAGE_FROM: 'publish', DB: d1(sqlite) };
    expect((await currentStage(env, 0, answer({ state: 'open', stage: 'live' }))).stage).toBe('live');
    expect(await storedStage(d1(sqlite))).toBe('live');
    expect(shopLive(sqlite)).toBe(1);
    resetStageMemo();
    expect((await currentStage(env, 0, answer({ state: 'open', stage: 'trial' }))).stage).toBe('trial');
    expect(await storedStage(d1(sqlite))).toBe('trial');
    expect(shopLive(sqlite)).toBe(0);
  });

  it('asks at most every STAGE_MEMO_MS per Worker', async () => {
    const f = vi.fn(answer({ state: 'open', stage: 'trial' }));
    const env = { SITE: 'testcandles', DB: d1(db()) };
    await currentStage(env, 0, f as unknown as typeof fetch);
    await currentStage(env, STAGE_MEMO_MS - 1, f as unknown as typeof fetch);
    expect(f).toHaveBeenCalledTimes(1);
    await currentStage(env, STAGE_MEMO_MS, f as unknown as typeof fetch);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('a failure never changes the stage: it keeps this Worker’s last one, then the database’s, else none', async () => {
    const sqlite = db();
    const env = { SITE: 'testcandles', DB: d1(sqlite) };
    await currentStage(env, 0, answer({ state: 'open', stage: 'live' }));
    // Same Worker, publiSH down: still live, and open.
    expect(await currentStage(env, STAGE_MEMO_MS, fails)).toEqual({ status: { state: 'open', stage: null, domain: null, waiting: null, answered: false }, stage: 'live', domain: { domain: null, waiting: null } });
    // A new Worker (cold start), publiSH down: the database says live.
    resetStageMemo();
    expect((await currentStage(env, 0, fails)).stage).toBe('live');
    // An odd answer is a failure too.
    resetStageMemo();
    expect((await currentStage(env, 0, answer({ state: 'open', stage: 'everything' }))).stage).toBe('live');
    expect(await storedStage(d1(sqlite))).toBe('live');
    // Nothing known anywhere: no stage, so the site keeps its wrangler vars.
    resetStageMemo();
    expect((await currentStage({ SITE: 'x', DB: d1(db()) }, 0, fails)).stage).toBeNull();
  });

  it('an older publiSH that only says open/paused/down changes nothing', async () => {
    const sqlite = db();
    const r = await currentStage({ SITE: 'testcandles', DB: d1(sqlite) }, 0, answer({ state: 'paused' }));
    expect(r).toEqual({ status: { state: 'paused', stage: null, domain: null, waiting: null, answered: true }, stage: null, domain: { domain: null, waiting: null } });
    expect(await storedStage(d1(sqlite))).toBeNull();
  });

  it('works before migration 0069 (nothing stored, nothing breaks)', async () => {
    const env = { SITE: 'testcandles', DB: d1(db(68)) };
    expect((await currentStage(env, 0, answer({ state: 'open', stage: 'trial' }))).stage).toBe('trial');
  });
});

describe('the board', () => {
  const row = (p: Partial<HostedSite>): HostedSite => ({ ...blankSite('testcandles'), ...p });
  it('gives each status its stage; a paused customer stays live, a paused trial stays a trial', () => {
    expect(stageFor(undefined)).toBeNull();
    expect(stageFor(row({ status: 'preview' }))).toBe('preview');
    expect(stageFor(row({ status: 'trial' }))).toBe('trial');
    expect(stageFor(row({ status: 'customer' }))).toBe('live');
    expect(stageFor(row({ status: 'paused' }))).toBe('trial');
    expect(stageFor(row({ status: 'paused', billing: 'past_due', stripeSubscriptionId: 'sub_1' }))).toBe('live');
    expect(stageFor(row({ status: 'taken_down' }))).toBe('trial');
  });

  it('"Back to preview" puts a trial back to a preview', async () => {
    const sqlite = db();
    await applyAction(d1(sqlite), 'testcandles', 'start', null);
    await applyAction(d1(sqlite), 'testcandles', 'preview', null);
    expect((sqlite.prepare("SELECT status FROM hosted_sites WHERE site_key = 'testcandles'").all()[0] as { status: string }).status).toBe('preview');
  });

  it('the status answer carries the stage, and only for a site with a row', async () => {
    const sqlite = (boardDb = db());
    const { setSiteKey } = await import('@/lib/site');
    setSiteKey('showcase');
    const { GET } = await import('@/app/api/publish/trial-status/route');
    const ask = async (k: string) => (await GET(new Request(`https://publish.lefthanddev.com/api/publish/trial-status?site=${k}`))).json();
    await applyAction(d1(sqlite), 'testdiner', 'start', null);
    expect(await ask('testdiner')).toEqual({ state: 'open', stage: 'trial' });
    sqlite.exec("DELETE FROM hosted_sites WHERE site_key = 'example'");
    expect(await ask('example')).toEqual({ state: 'open' });
    setSiteKey(undefined);
  });

  it('a client site that moved off workers.dev is one row; 4U3D keeps its separate staging copy', () => {
    const rows = ownerSiteRows();
    expect(rows.filter((r) => r.key === 'testcandles').map((r) => r.url)).toEqual(['https://testcandles.lefthanddev.com']);
    expect(rows.filter((r) => r.key === 'testdiner').map((r) => r.url)).toEqual(['https://testdiner.lefthanddev.com']);
    expect(rows.filter((r) => r.key === '3d4u')).toHaveLength(2);
    expect(rows.some((r) => /testcandles-staging|testdiner-staging/.test(r.url))).toBe(false);
  });
});

describe('which sites the board can switch', () => {
  it('a new site takes its stage from the board from the start', () => {
    const entry = newSite.siteEntry({ key: 'bakery', name: 'Bakery', email: 'hello@example.com', template: 'shop' });
    expect(entry).toContain('stageFromBoard: true');
    expect(readFileSync(path.join(process.cwd(), 'scripts/new-site.mjs'), 'utf8')).toContain('STAGE_FROM = "publish"');
  });
});

describe('the real Worker', () => {
  let status: () => Promise<Response>;
  let asked: string[];
  let sqlite: DatabaseSync;
  const go = async (p: string, extra: Record<string, unknown> = {}) => {
    const { default: worker } = await import('../custom-worker.js');
    const env = { SITE: 'testcandles', SHOP_ENV: 'staging', PREVIEW: 'open', STAGE_FROM: 'publish', DB: d1(sqlite), ASSETS: { fetch: async () => new Response(null, { status: 404 }) }, ...extra };
    return worker.fetch(new Request(`https://testcandles.lefthanddev.com${p}`, { headers: { accept: 'text/html' } }), env, { waitUntil: () => {} });
  };
  // The Worker's own copy of the module (an earlier test reset the module graph).
  const resetWorkerMemo = async () => (await import('@/lib/site-stage')).resetStageMemo();
  beforeEach(async () => {
    await resetWorkerMemo();
    sqlite = db();
    asked = [];
    app.mockClear();
    status = async () => Response.json({ state: 'open', stage: 'preview' });
    vi.stubGlobal('fetch', vi.fn(async (u: RequestInfo | URL) => {
      asked.push(String(u));
      return status();
    }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.PREVIEW;
    delete process.env.TRIAL;
    delete process.env.SHOP_ENV;
    delete process.env.BILLING;
  });

  it('a preview is hidden from search; switched live, the same Worker opens up with no redeploy', async () => {
    let res = await go('/menus');
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(process.env.PREVIEW).toBe('open');
    status = async () => Response.json({ state: 'open', stage: 'live' });
    await resetWorkerMemo();
    res = await go('/menus');
    expect(res.headers.get('x-robots-tag')).toBeNull();
    expect(process.env.SHOP_ENV).toBe('production');
    expect(process.env.PREVIEW).toBe('');
    expect((app.mock.calls.at(-1) as unknown[] | undefined)?.[1]).toMatchObject({ SHOP_ENV: 'production', BILLING: 'live', PREVIEW: '' });
    expect(shopLive(sqlite)).toBe(1);
  });

  it('a trial is findable', async () => {
    status = async () => Response.json({ state: 'open', stage: 'trial' });
    const res = await go('/menus');
    expect(res.headers.get('x-robots-tag')).toBeNull();
    expect(process.env.TRIAL).toBe('live');
  });

  it('one question to publiSH answers both the stage and a pause', async () => {
    status = async () => Response.json({ state: 'paused', stage: 'trial' });
    const res = await go('/menus');
    expect(res.status).toBe(503);
    expect(asked).toHaveLength(1);
    expect(app).not.toHaveBeenCalled();
  });

  it('a site without STAGE_FROM never asks for a stage (4U3D, Example Studio)', async () => {
    const res = await go('/menus', { SITE: '3d4u', STAGE_FROM: undefined, PREVIEW: undefined, SHOP_ENV: 'production' });
    expect(await res.text()).toBe('app');
    expect(asked).toEqual([]);
  });
});

describe('home page cache', () => {
  it('keeps one copy per stage', async () => {
    const keys: string[] = [];
    const store = { match: async (k: Request) => { keys.push(k.url); return undefined; }, put: async () => {} };
    const req = new Request('https://testcandles.lefthanddev.com/', { headers: { accept: 'text/html' } });
    await withHomeCache(req, { waitUntil: () => {} }, async () => new Response('x'), store, 'preview');
    await withHomeCache(req, { waitUntil: () => {} }, async () => new Response('x'), store, 'live');
    await withHomeCache(req, { waitUntil: () => {} }, async () => new Response('x'), store);
    expect(keys).toEqual(['https://testcandles.lefthanddev.com/?stage=preview', 'https://testcandles.lefthanddev.com/?stage=live', 'https://testcandles.lefthanddev.com/']);
  });
});
