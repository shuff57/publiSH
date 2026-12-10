// Pausing and taking down a trial site for real: the word publiSH answers with, and what the site does with it.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import { TEST_LEDGER_SQL } from './helpers/test-sites';
import { blankSite, siteState, type HostedSite } from '@/lib/trials';
import { endedResponse, trialState } from '@/lib/trial-state';
import { showcaseAllows, showcaseGate } from '@/lib/showcase';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
const { setSiteKey } = await import('@/lib/site');
const route = await import('@/app/api/publish/trial-status/route');

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  sqlite.exec(TEST_LEDGER_SQL);
  setSiteKey('showcase');
});

const NOW = new Date('2027-02-10T12:00:00Z');
const site = (over: Partial<HostedSite>): HostedSite => ({ ...blankSite('x'), ...over });

describe('the state a site should be in', () => {
  it('open for no row, a preview, a running trial and a customer', () => {
    expect(siteState(null, NOW)).toBe('open');
    expect(siteState(site({}), NOW)).toBe('open');
    expect(siteState(site({ status: 'trial', trialEndsAt: '2027-03-01T12:00:00Z' }), NOW)).toBe('open');
    expect(siteState(site({ status: 'customer' }), NOW)).toBe('open');
  });
  it('paused by hand, or by itself once the last day has passed', () => {
    expect(siteState(site({ status: 'paused' }), NOW)).toBe('paused');
    expect(siteState(site({ status: 'trial', trialEndsAt: '2027-02-09T12:00:00Z' }), NOW)).toBe('paused');
    // The last day itself is still open.
    expect(siteState(site({ status: 'trial', trialEndsAt: '2027-02-10T18:00:00Z' }), NOW)).toBe('open');
  });
  it('down when taken down, and a customer is never paused by a stale trial date', () => {
    expect(siteState(site({ status: 'taken_down' }), NOW)).toBe('down');
    expect(siteState(site({ status: 'customer', trialEndsAt: '2026-01-01T00:00:00Z' }), NOW)).toBe('open');
  });
});

describe('the answer publiSH gives', () => {
  const ask = async (key: string) => (await (await route.GET(new Request(`https://publish.lefthanddev.com/api/publish/trial-status?site=${key}`))).json()) as { state: string };
  it('is one word and the site’s stage (lib/site-stage.ts), from the ledger, cached for a minute', async () => {
    sqlite.exec("UPDATE hosted_sites SET status = 'paused' WHERE site_key = 'testcandles'");
    sqlite.exec("UPDATE hosted_sites SET status = 'taken_down' WHERE site_key = 'testdiner'");
    expect(await ask('testcandles')).toEqual({ state: 'paused', stage: 'trial' });
    expect(await ask('testdiner')).toEqual({ state: 'down', stage: 'trial' });
    expect(await ask('3d4u')).toEqual({ state: 'open', stage: 'live' });
    const res = await route.GET(new Request('https://publish.lefthanddev.com/api/publish/trial-status?site=testcandles'));
    expect(res.headers.get('cache-control')).toBe('public, max-age=60');
    // Nothing else: no names, dates or prices.
    expect(Object.keys(await res.json())).toEqual(['state', 'stage']);
  });
  it('says open for a site it does not know, so nothing is revealed and nothing is taken down', async () => {
    expect(await ask('nope')).toEqual({ state: 'open' });
    expect(await ask('')).toEqual({ state: 'open' });
  });
  it('says open when the ledger cannot be read', async () => {
    sqlite.exec('DROP TABLE hosted_sites');
    expect(await ask('testcandles')).toEqual({ state: 'open' });
  });
  it('is a 404 on a hosted site, and the only trial thing publiSH’s gate lets through', () => {
    expect(showcaseAllows('/api/publish/trial-status')).toBe(true);
    expect(showcaseGate(new Request('https://publish.lefthanddev.com/api/publish/trial-status?site=x'))).toBeNull();
    expect(showcaseGate(new Request('https://publish.lefthanddev.com/api/publish/trial-status', { method: 'POST' }))!.status).toBe(405);
  });
  it('a hosted site does not answer', async () => {
    setSiteKey('3d4u');
    expect((await route.GET(new Request('https://x.example/api/publish/trial-status?site=testcandles'))).status).toBe(404);
  });
});

describe('what the site does with it', () => {
  const answer = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
  it('reads paused and down', async () => {
    expect(await trialState({}, 'testcandles', answer({ state: 'paused' }))).toBe('paused');
    expect(await trialState({}, 'testcandles', answer({ state: 'down' }))).toBe('down');
  });
  it('stays up on anything else: an error, junk, a timeout, no network', async () => {
    expect(await trialState({}, 'k', answer({ state: 'open' }))).toBe('open');
    expect(await trialState({}, 'k', answer({ state: 'banana' }))).toBe('open');
    expect(await trialState({}, 'k', answer({}, 500))).toBe('open');
    expect(await trialState({}, 'k', (async () => { throw new Error('x'); }) as unknown as typeof fetch)).toBe('open');
    expect(await trialState({}, 'k', (async () => new Response('not json')) as unknown as typeof fetch)).toBe('open');
  });
  it('asks publiSH for this site only, with the key encoded, and can be pointed elsewhere', async () => {
    const f = answer({ state: 'open' });
    await trialState({ TRIAL_STATUS_URL: 'https://publish-staging.example/' }, 'a&b', f);
    expect((f as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0]).toBe('https://publish-staging.example/api/publish/trial-status?site=a%26b');
  });
  it('the ended page is a 503 that can come back, never indexed, says nothing was deleted and escapes the name', async () => {
    const r = endedResponse('paused', '<b>C&N</b>');
    expect(r.status).toBe(503);
    expect(r.headers.get('x-robots-tag')).toBe('noindex');
    expect(r.headers.get('cache-control')).toBe('no-store');
    const html = await r.text();
    expect(html).toContain('This preview has ended');
    expect(html).toContain('Nothing has been deleted');
    expect(html).toContain('&lt;b&gt;C&amp;N&lt;/b&gt;');
  });
  it('only a trial site asks, and only health passes while it is ended', () => {
    const w = readFileSync('custom-worker.js', 'utf8');
    // Which requests ask is lib/site-pause.ts (tested in site-pause.test.ts); the Worker only calls it.
    expect(w).toContain('pauseKind(env, new URL(request.url).pathname)');
    // Before anything is served: the files, the session check and the page itself.
    expect(w.indexOf('trialState(env, env.SITE)')).toBeGreaterThan(0);
    expect(w.indexOf('trialState(env, env.SITE)')).toBeLessThan(w.indexOf('await assetWithRange'));
  });
});
