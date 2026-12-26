// SEO tracking, automated (owner 2026-12-12, "automate now"): the job's month (payload v1) and the signed routes it
// talks to. The job asks publiSH for the list (domain, competitor, phrases of each ticked client); publiSH asks each
// ticked site for its phrases; the job sends each month back. Plus the shared byte-capped body reader, and Checks / Ask
// AI using only the phrases the owner can see. Every site, domain and key here is made up.
import { createHmac, createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { role: 'admin' } }) }));
const flags = vi.hoisted(() => ({ addons: [] as string[] }));
vi.mock('@/lib/marketing-todo', async (orig) => ({ ...(await orig<typeof import('@/lib/marketing-todo')>()), ownFlags: async () => ({ addons: flags.addons, boardReportOff: false }) }));

const seo = await import('@/lib/seo-tracking');
const signed = await import('@/lib/signed-seo-results');
const st = await import('@/lib/signed-seo-targets');
const targets = await import('@/lib/seo-targets');
const { siteReportKey } = await import('@/lib/signed-report');
const { readCapped } = await import('@/lib/body-size');
const { shownPhrases } = await import('@/lib/seo-phrase-boxes');
const { ADD_ON_READY } = await import('@/lib/hosting-plans');
const sp = await import('@/lib/site-profile');
const { setSiteKey } = await import('@/lib/site');
const { showcaseGate } = await import('@/lib/showcase');
const resultsRoute = await import('@/app/api/publish/seo-results/route');
const targetsRoute = await import('@/app/api/publish/seo-targets/route');
const phrasesRoute = await import('@/app/api/publish/seo-phrases/route');
const mailRoute = await import('@/app/api/publish/mail-records/route');
const aiRoute = await import('@/app/api/admin/ai/description/route');
const store = await import('@/lib/builder/store');
const sender = await import('../scripts/send-seo-results');

const SITE = 'testcandles';
const SITE_URL = 'https://testcandles.lefthanddev.com';
const BOARD = 'https://publish.lefthanddev.com';
const SEO_MASTER = 'q'.repeat(40);
const REPORT_MASTER = 'r'.repeat(40);
const db = () => d1(sqlite);
const ready = ADD_ON_READY as Record<string, boolean>;
const month = new Date().toISOString().slice(0, 7);
const checkedAt = new Date(Date.now() - 60_000).toISOString().replace(/\.\d{3}Z$/, 'Z');

const tick = (key: string, competitor = 'rivalbakery.example') =>
  sqlite.prepare("INSERT INTO marketing_clients (site_key, enabled, report_email, notes, seo, seo_competitor) VALUES (?, 1, '', '', 1, ?) ON CONFLICT(site_key) DO UPDATE SET seo = 1, seo_competitor = excluded.seo_competitor").run(key, competitor);
const ownDomain = (key: string, host: string) =>
  sqlite.prepare("INSERT INTO site_domains (site, hostname, cf_id, status, records_json, problem, verified_at, in_use_at) VALUES (?, ?, 'cf', 'verified', '[]', '', '2026-12-01', '2026-12-02')").run(key, host);

/** A month as the job sends it (payload v1), for `domain`. */
const payload = (domain: string, extra: Record<string, unknown> = {}) => ({
  v: 1,
  site: SITE,
  month,
  checkedAt,
  domain,
  competitor: 'rivalbakery.example',
  device: 'mobile',
  depth: 40,
  phrases: [
    { q: 'soy candles chico', pos: 4, chg: 2, comp: 7 },
    { q: 'hand poured candles', pos: null, chg: null, comp: 12 },
  ],
  audit: { pages: 20, findings: [{ type: 'broken-internal-link', page: '/menu', count: 3 }, { type: 'images-missing-alt', page: '/', count: 5 }] },
  totals: { phrases: 2, top3: 0, top10: 1, notFound: 1, improved: 1, declined: 0, competitorAhead: 1, auditFindings: 8 },
  ...extra,
});

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  setSiteKey('showcase');
  vi.stubEnv('PUBLISH_SEO_SECRET', SEO_MASTER);
  vi.stubEnv('PUBLISH_REPORT_SECRET', REPORT_MASTER);
  flags.addons = [];
  ready.seo = false;
});
afterEach(() => {
  ready.seo = false;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  setSiteKey(undefined);
});

describe('a month from the job (payload v1)', () => {
  it('keeps the aggregates, drops audit types publiSH’s Checks already show, and nothing it doesn’t know', () => {
    const m = seo.readSeoPush({ ...payload('candles.example'), visitors: ['someone@example.com'], lighthouse: { score: 1 } })!;
    expect(m).toEqual({
      v: 1,
      month,
      checkedAt,
      domain: 'candles.example',
      competitor: 'rivalbakery.example',
      device: 'mobile',
      depth: 40,
      phrases: payload('x').phrases,
      audit: { pages: 20, findings: [{ type: 'broken-internal-link', severity: 'critical', page: '/menu', count: 3 }], incomplete: [] },
      // Worked out from what was kept: the dropped finding doesn't count.
      totals: { phrases: 2, top3: 0, top10: 1, notFound: 1, improved: 1, declined: 0, competitorAhead: 1, auditFindings: 3 },
    });
    expect(JSON.stringify(m)).not.toContain('someone@');
    for (const t of seo.CHECKS_ALREADY_SHOW) expect(seo.readSeoPush(payload('candles.example', { audit: { pages: 1, findings: [{ type: t, page: '/', count: 1 }] } }))!.audit!.findings, t).toEqual([]);
    // Exactly the ones publiSH's Checks and Page settings already show; the other candidates stay.
    expect([...seo.CHECKS_ALREADY_SHOW].sort()).toEqual(['images-missing-alt', 'meta-description-too-long', 'missing-h1', 'missing-meta-description', 'noindex-page']);
    for (const t of seo.CHECKS_ALREADY_SHOW) expect(seo.AUDIT_ISSUE_TYPES[t], t).toBeDefined();
    // No competitor: its positions are dropped. Our own lefthanddev.com addresses are real sites here.
    expect(seo.readSeoPush(payload('candles.example', { competitor: null }))!.phrases.map((p) => p.comp)).toEqual([null, null]);
    expect(seo.readSeoPush(payload('testcandles.lefthanddev.com'))).not.toBeNull();
    expect(seo.readSeoPush(payload('candles.example', { audit: null }))!.audit).toBeNull();
    // A stored month reads back.
    expect(seo.readSeoPush(JSON.parse(JSON.stringify(m)))).toEqual(m);
  });

  it('refuses the whole month for anything out of shape or out of range', () => {
    const p = payload('candles.example');
    const phrase = (x: Record<string, unknown>) => ({ ...p, phrases: [{ ...p.phrases[0], ...x }], totals: { ...p.totals, phrases: 1 } });
    const cases: [string, unknown][] = [
      ['not an object', 'x'],
      ['version 2', { ...p, v: 2 }],
      ['no version', { ...p, v: undefined }],
      ['desktop', { ...p, device: 'desktop' }],
      ['depth 0', { ...p, depth: 0 }],
      ['depth 101', { ...p, depth: 101 }],
      ['a month to come', { ...p, month: '2999-01' }],
      ['a bad month', { ...p, month: '2026-13' }],
      ['checked in the future', { ...p, checkedAt: '2999-01-01T00:00:00Z' }],
      ['a time that isn’t one', { ...p, checkedAt: 'yesterday' }],
      ['a domain with a scheme', { ...p, domain: 'https://candles.example' }],
      ['a domain in capitals', { ...p, domain: 'Candles.example' }],
      ['an IP address', { ...p, domain: '10.0.0.1' }],
      ['a competitor that isn’t a host', { ...p, competitor: 'rival bakery' }],
      ['pos past the depth', phrase({ pos: 41 })],
      ['pos 0', phrase({ pos: 0 })],
      ['chg as large as the depth', phrase({ chg: 40 })],
      ['chg below', phrase({ chg: -40 })],
      ['comp past the depth', phrase({ comp: 41 })],
      ['pos as text', phrase({ pos: '4' })],
      ['no q', phrase({ q: undefined })],
      ['q over 80', phrase({ q: 'x'.repeat(81) })],
      ['a repeated phrase', { ...p, phrases: [p.phrases[0], { ...p.phrases[1], q: 'SOY candles chico' }] }],
      ['11 phrases', { ...p, phrases: Array.from({ length: 11 }, (_, i) => ({ q: `p${i}`, pos: 1, chg: 0, comp: null })), totals: { ...p.totals, phrases: 11 } }],
      ['totals that don’t count the phrases', { ...p, totals: { ...p.totals, phrases: 3 } }],
      ['a total missing', { ...p, totals: { ...p.totals, top3: undefined } }],
      ['a negative total', { ...p, totals: { ...p.totals, declined: -1 } }],
      ['top3 over the phrases', { ...p, totals: { ...p.totals, top3: 999999 } }],
      ['notFound over the phrases', { ...p, totals: { ...p.totals, notFound: 3 } }],
      ['competitorAhead over the phrases', { ...p, totals: { ...p.totals, competitorAhead: 3 } }],
      ['201 findings', { ...p, audit: { pages: 1, findings: Array.from({ length: 201 }, () => ({ type: 'broken-internal-link', page: '/', count: 1 })) } }],
      ['a finding on a page with a query', { ...p, audit: { pages: 1, findings: [{ type: 'broken-internal-link', page: '/a?email=x', count: 1 }] } }],
      ['a finding on another site', { ...p, audit: { pages: 1, findings: [{ type: 'broken-internal-link', page: 'https://rival.example/', count: 1 }] } }],
      ['a page that is another host', { ...p, audit: { pages: 1, findings: [{ type: 'broken-internal-link', page: '//evil.example/x', count: 1 }] } }],
      ['a finding without a count', { ...p, audit: { pages: 1, findings: [{ type: 'broken-internal-link', page: '/' }] } }],
    ];
    for (const [name, raw] of cases) expect(seo.readSeoPush(raw), name).toBeNull();
    expect(seo.readSeoPush(phrase({ pos: 40, chg: -39, comp: 1 }))).not.toBeNull();
    // Totals in range but not true are worked out again from the phrases: what is kept is what the month holds.
    const lying = seo.readSeoPush({ ...p, totals: { phrases: 2, top3: 2, top10: 2, notFound: 0, improved: 0, declined: 2, competitorAhead: 0, auditFindings: 0 } })!;
    expect(lying.totals).toEqual({ phrases: 2, top3: 0, top10: 1, notFound: 1, improved: 1, declined: 0, competitorAhead: 1, auditFindings: 3 });
    expect(seo.readSeoPush({ ...p, audit: { pages: 1, findings: Array.from({ length: 200 }, (_, i) => ({ type: 'broken-internal-link', page: `/p${i}`, count: 1 })) } })).not.toBeNull();
    expect(seo.readSeoPush(phrase({ pos: 1, chg: 39, comp: 40 }))).not.toBeNull();
  });
});

describe('openSEO’s audit types', () => {
  const audit = (findings: unknown[], incomplete?: unknown) => seo.readSeoPush(payload('candles.example', { audit: { pages: 9, findings, ...(incomplete === undefined ? {} : { incomplete }) } }))!.audit!;

  it('gives each finding openSEO’s severity, and keeps a type it doesn’t know as "other" (never refusing the month)', () => {
    const a = audit([
      { type: 'server-error', page: '/', count: 1 },
      { type: 'redirect-chain', page: '/old', count: 2 },
      { type: 'deep-page', page: '/a/b/c/d', count: 1 },
      { type: 'new-kind-from-a-later-openseo', page: '/x', count: 4 },
      { type: 'Not A Code!', page: '/y', count: 1 },
      { type: 7, page: '/z', count: 1 },
      { type: '__proto__', page: '/w', count: 1 },
    ]);
    expect(a.findings).toEqual([
      { type: 'server-error', severity: 'critical', page: '/', count: 1 },
      { type: 'redirect-chain', severity: 'warning', page: '/old', count: 2 },
      { type: 'deep-page', severity: 'info', page: '/a/b/c/d', count: 1 },
      { type: 'other', severity: 'other', page: '/x', count: 4 },
      { type: 'other', severity: 'other', page: '/y', count: 1 },
      { type: 'other', severity: 'other', page: '/z', count: 1 },
      { type: 'other', severity: 'other', page: '/w', count: 1 },
    ]);
    expect(Object.keys(seo.AUDIT_ISSUE_TYPES)).toHaveLength(26);
    expect(Object.keys(seo.AUDIT_ISSUE_TYPES).every((t) => /^[a-z]+(-[a-z0-9]+)*$/.test(t))).toBe(true);
  });

  it('puts the check’s own stops in `incomplete`, not with the findings, and keeps them on read-back', () => {
    const stops = ['crawl-rate-limited', 'crawl-time-limit', 'crawl-credits-exhausted', 'crawl-page-limit', 'rate-limited-page', 'blocked-page', 'javascript-rendering-suspected'];
    expect([...seo.AUDIT_INCOMPLETE].sort()).toEqual([...stops].sort());
    const a = audit([...stops.map((type) => ({ type, count: 1 })), { type: 'crawl-time-limit', count: 1 }, { type: 'broken-page', page: '/gone', count: 1 }]);
    expect(a.incomplete).toEqual(stops);
    expect(a.findings).toEqual([{ type: 'broken-page', severity: 'warning', page: '/gone', count: 1 }]);
    const m = seo.readSeoPush(payload('candles.example', { audit: { pages: 9, findings: [{ type: 'crawl-page-limit', count: 1 }] } }))!;
    expect(seo.readSeoPush(JSON.parse(JSON.stringify(m)))!.audit!.incomplete).toEqual(['crawl-page-limit']);
    // Only known stops are kept from a list sent that way.
    expect(audit([], ['crawl-time-limit', 'made-up', 3]).incomplete).toEqual(['crawl-time-limit']);
  });
});

describe('the results route, as the job signs it', () => {
  const URL_ = `${BOARD}/api/publish/seo-results`;
  /** The signature exactly as the coordinator gave it to the job: label, POST, path, site, month, ts, nonce, sha256(body). */
  const handSigned = (site: string, m: string, body: string, nowSec = Math.floor(Date.now() / 1000), nonce = createHash('sha256').update(body + Math.random()).digest('hex').slice(0, 32)) => {
    const key = createHmac('sha256', SEO_MASTER).update(`seo-results:${site}`).digest('hex');
    const text = ['publiSH seo-results request', 'POST', '/api/publish/seo-results', site, m, String(nowSec), nonce, createHash('sha256').update(body).digest('hex')].join('\n');
    return { 'x-publish-ts': String(nowSec), 'x-publish-nonce': nonce, 'x-publish-sig': createHmac('sha256', key).update(text).digest('hex') };
  };
  const post = (body: string, headers: Record<string, string>) => resultsRoute.POST(new Request(URL_, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body }));
  const stored = () => sqlite.prepare('SELECT site_key, results_json FROM seo_results').all() as { site_key: string; results_json: string }[];

  it('takes the month for a ticked site’s own domain, signed exactly as agreed, and keeps it cleaned', async () => {
    tick(SITE);
    const body = JSON.stringify(payload('testcandles.lefthanddev.com'));
    const res = await post(body, handSigned(SITE, month, body));
    expect(res.status).toBe(200);
    const kept = JSON.parse(stored()[0].results_json);
    expect(kept.audit.findings).toEqual([{ type: 'broken-internal-link', severity: 'critical', page: '/menu', count: 3 }]);
    expect(kept).not.toHaveProperty('site');
    // Its own domain once that is in use (without www): the lefthanddev.com address no longer counts.
    ownDomain(SITE, 'www.candles.example');
    const old = JSON.stringify(payload('testcandles.lefthanddev.com'));
    expect((await post(old, handSigned(SITE, month, old))).status).toBe(409);
    const now = JSON.stringify(payload('candles.example'));
    expect((await post(now, handSigned(SITE, month, now))).status).toBe(200);
  });

  it('refuses another site’s domain, a site that isn’t ticked, and a body naming another site than the signer', async () => {
    tick(SITE);
    const wrong = JSON.stringify(payload('rivalbakery.example'));
    expect(await (await post(wrong, handSigned(SITE, month, wrong))).json()).toMatchObject({ error: 'wrong_domain' });
    sqlite.exec(`UPDATE marketing_clients SET seo = 0 WHERE site_key = '${SITE}'`);
    const body = JSON.stringify(payload('testcandles.lefthanddev.com'));
    expect((await post(body, handSigned(SITE, month, body))).status).toBe(409);
    tick(SITE);
    // Signed with tryout-x's key, naming testcandles in the body: the key the route derives is testcandles's.
    expect((await post(body, handSigned('tryout-x', month, body))).status).toBe(401);
    // The signed month and the body's month must be the same.
    const other = JSON.stringify({ ...payload('testcandles.lefthanddev.com'), month: '2026-01' });
    expect((await post(other, handSigned(SITE, month, other))).status).toBe(401);
    expect(stored()).toHaveLength(0);
  });

  it('holds any body to 16 KB, a chunked one with no length included, before reading it whole', async () => {
    tick(SITE);
    expect(signed.MAX_BODY).toBe(16 * 1024);
    const big = 'x'.repeat(signed.MAX_BODY + 1);
    const chunked = (text: string) => new ReadableStream({ start(c) { for (let i = 0; i < text.length; i += 1000) c.enqueue(new TextEncoder().encode(text.slice(i, i + 1000))); c.close(); } });
    // The mail-records route shares the reader, with its own 64 KB cap.
    const mailMax = (await import('@/lib/signed-mail-records')).MAX_BODY;
    vi.stubEnv('PUBLISH_MAIL_SECRET', 'm'.repeat(40));
    for (const [route, max] of [[resultsRoute, signed.MAX_BODY], [mailRoute, mailMax]] as const) {
      const res = await route.POST(new Request(URL_, { method: 'POST', body: chunked('x'.repeat(max + 1)), duplex: 'half' } as RequestInit));
      expect(res.status).toBe(413);
    }
    // A Content-Length that lies is still held to the cap.
    const liar = await resultsRoute.POST(new Request(URL_, { method: 'POST', headers: { 'content-length': '10' }, body: chunked(big), duplex: 'half' } as RequestInit));
    expect(liar.status).toBe(413);
  });
});

describe('the shared byte-capped reader', () => {
  it('reads up to the cap, refuses past it without reading the rest, and stops at a declared length over it', async () => {
    let pulled = 0;
    const stream = new ReadableStream({ pull(c) { pulled++; c.enqueue(new Uint8Array(100)); } });
    const big = { ok: false, why: 'too_big' };
    expect(await readCapped(new Request('https://x.example', { method: 'POST', body: stream, duplex: 'half' } as RequestInit), 250)).toEqual(big);
    expect(pulled).toBeLessThanOrEqual(4);
    expect(await readCapped(new Request('https://x.example', { method: 'POST', body: 'héllo' }), 6)).toEqual({ ok: true, text: 'héllo' });
    expect(await readCapped(new Request('https://x.example', { method: 'POST', body: 'héllo' }), 5)).toEqual(big);
    expect(await readCapped(new Request('https://x.example', { method: 'POST', headers: { 'content-length': '999' }, body: 'x' }), 10)).toEqual(big);
    expect(await readCapped(new Request('https://x.example', { method: 'POST' }), 10)).toEqual({ ok: true, text: '' });
    // A response too, and a stream that breaks is "unreadable", not "too big".
    expect(await readCapped(new Response('x'.repeat(11)), 10)).toEqual(big);
    const broken = new ReadableStream({ pull(c) { c.error(new Error('reset')); } });
    expect(await readCapped(new Response(broken), 10)).toEqual({ ok: false, why: 'unreadable' });
  });

  it('a body that breaks while reading is a 400, not a 413', async () => {
    vi.stubEnv('PUBLISH_MAIL_SECRET', 'm'.repeat(40));
    const broken = () => new ReadableStream({ pull(c) { c.error(new Error('reset')); } });
    for (const route of [resultsRoute, mailRoute]) expect((await route.POST(new Request(`${BOARD}/x`, { method: 'POST', body: broken(), duplex: 'half' } as RequestInit))).status).toBe(400);
  });
});

describe('the list for the job, and each site’s phrases', () => {
  const TARGETS_URL = `${BOARD}/api/publish/seo-targets`;
  /** The board's fetch to a site: answered by that site's own route, on its own key. */
  const sites = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url !== `${SITE_URL}/api/publish/seo-phrases`) return new Response('unexpected', { status: 599 });
    setSiteKey(SITE);
    try {
      return await phrasesRoute.GET(new Request(url, init));
    } finally {
      setSiteKey('showcase');
    }
  };
  const getTargets = async (headers: Record<string, string>) => targetsRoute.GET(new Request(TARGETS_URL, { headers }));
  const jobKey = () => st.seoTargetsKey(SEO_MASTER);

  beforeEach(async () => {
    vi.stubEnv('REPORT_KEY', await siteReportKey(REPORT_MASTER, SITE));
    vi.stubGlobal('fetch', vi.fn(sites));
    await sp.saveProfile(db(), sp.cleanProfile({ name: 'Test Candle Co', phrases: ['soy candles chico', 'hand poured candles'] }, () => false, 10));
  });

  it('gives the job each ticked client’s domain, competitor and phrases, signed, and nothing else', async () => {
    tick(SITE);
    const headers = await st.signTargetsRequest(await jobKey());
    const res = await getTargets(headers);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(await st.checkTargetsAnswer(await jobKey(), headers[st.H.nonce], body, res.headers.get(st.H.sig) ?? '')).toBe(true);
    expect(JSON.parse(body)).toEqual({ v: 1, sites: [{ site: SITE, domain: 'testcandles.lefthanddev.com', competitor: 'rivalbakery.example', phrases: ['soy candles chico', 'hand poured candles'] }] });
    expect(body).not.toMatch(/@|address|email/i);
  });

  it('leaves out clients without SEO tracking; a site only at workers.dev has no domain yet; one that can’t be asked has no phrases', async () => {
    expect(JSON.parse(await (await getTargets(await st.signTargetsRequest(await jobKey()))).text()).sites).toEqual([]);
    tick(SITE, '');
    sqlite.prepare("INSERT INTO hosted_sites (site_key, client, status) VALUES ('tryout-w1', 'Tryout', 'trial')").run();
    tick('tryout-w1');
    const asked = vi.mocked(fetch).mock.calls.length;
    const list = JSON.parse(await (await getTargets(await st.signTargetsRequest(await jobKey()))).text()).sites;
    expect(list).toEqual([
      { site: SITE, domain: 'testcandles.lefthanddev.com', competitor: null, phrases: ['soy candles chico', 'hand poured candles'] },
    ]);
    // The workers.dev-only site isn't listed, and isn't even asked for its phrases.
    expect(vi.mocked(fetch).mock.calls.slice(asked).some((c) => String(c[0]).includes('tryout-w1'))).toBe(false);
  });

  it('takes a request signed by hand from the agreed format (what the job’s own signer writes)', async () => {
    tick(SITE);
    const ts = String(Math.floor(Date.now() / 1000));
    const nonce = 'c'.repeat(32);
    const key = createHmac('sha256', SEO_MASTER).update('seo-targets').digest('hex');
    const sig = createHmac('sha256', key).update(['publiSH seo-targets request', 'GET', '/api/publish/seo-targets', ts, nonce].join('\n')).digest('hex');
    const res = await getTargets({ 'x-publish-ts': ts, 'x-publish-nonce': nonce, 'x-publish-sig': sig });
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(res.headers.get('x-publish-sig')).toBe(createHmac('sha256', key).update(['publiSH seo-targets answer', nonce, body].join('\n')).digest('hex'));
  });

  it('refuses the job without its key: unsigned, the results key, late, replayed, a query; 503 without both secrets', async () => {
    tick(SITE);
    expect((await getTargets({})).status).toBe(401);
    expect((await getTargets(await st.signTargetsRequest(await signed.siteSeoKey(SEO_MASTER, SITE)))).status).toBe(401);
    expect((await getTargets(await st.signTargetsRequest(SEO_MASTER))).status).toBe(401);
    expect((await getTargets(await st.signTargetsRequest(await jobKey(), Math.floor(Date.now() / 1000) - 120))).status).toBe(401);
    const once = await st.signTargetsRequest(await jobKey());
    expect((await getTargets(once)).status).toBe(200);
    expect((await getTargets(once)).status).toBe(401);
    expect((await targetsRoute.GET(new Request(`${TARGETS_URL}?site=${SITE}`, { headers: await st.signTargetsRequest(await jobKey()) }))).status).toBe(401);
    vi.stubEnv('PUBLISH_REPORT_SECRET', '');
    expect((await getTargets(await st.signTargetsRequest(await jobKey()))).status).toBe(503);
    vi.stubEnv('PUBLISH_REPORT_SECRET', REPORT_MASTER);
    vi.stubEnv('PUBLISH_SEO_SECRET', '');
    expect((await getTargets(await st.signTargetsRequest(await jobKey()))).status).toBe(503);
    setSiteKey(SITE);
    expect((await getTargets(await st.signTargetsRequest(await jobKey()))).status).toBe(404);
  });

  it('a site answers only publiSH’s phrases request on its phrases key, signed back; never a report signature', async () => {
    setSiteKey(SITE);
    const pk = await st.sitePhrasesKey(await siteReportKey(REPORT_MASTER, SITE));
    const ask = async (key: string, site = SITE) => {
      const { headers, nonce } = await st.signPhrasesRequest(key, site);
      const res = await phrasesRoute.GET(new Request(`${SITE_URL}/api/publish/seo-phrases`, { headers }));
      return { res, nonce };
    };
    const { res, nonce } = await ask(pk);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(JSON.parse(body)).toEqual({ phrases: ['soy candles chico', 'hand poured candles'] });
    expect(await st.checkPhrasesAnswer(pk, nonce, body, res.headers.get(st.H.sig) ?? '')).toBe(true);
    // The report key itself, another site's phrases key, or a request naming another site: refused.
    expect((await ask(await siteReportKey(REPORT_MASTER, SITE))).res.status).toBe(401);
    expect((await ask(await st.sitePhrasesKey(await siteReportKey(REPORT_MASTER, 'testdiner')))).res.status).toBe(401);
    expect((await ask(pk, 'testdiner')).res.status).toBe(401);
    const { signReportRequest } = await import('@/lib/signed-report');
    expect((await phrasesRoute.GET(new Request(`${SITE_URL}/api/publish/seo-phrases`, { headers: await signReportRequest(await siteReportKey(REPORT_MASTER, SITE), SITE, month) }))).status).toBe(401);
    // The same request twice: refused.
    const once = await st.signPhrasesRequest(pk, SITE);
    expect((await phrasesRoute.GET(new Request(`${SITE_URL}/api/publish/seo-phrases`, { headers: once.headers }))).status).toBe(200);
    expect((await phrasesRoute.GET(new Request(`${SITE_URL}/api/publish/seo-phrases`, { headers: once.headers }))).status).toBe(409);
    // Signed by hand from the agreed format.
    const ts = String(Math.floor(Date.now() / 1000));
    const handNonce = 'd'.repeat(32);
    const hand = createHmac('sha256', pk).update(['publiSH seo-phrases request', 'GET', '/api/publish/seo-phrases', SITE, ts, handNonce].join('\n')).digest('hex');
    const byHand = await phrasesRoute.GET(new Request(`${SITE_URL}/api/publish/seo-phrases`, { headers: { 'x-publish-ts': ts, 'x-publish-nonce': handNonce, 'x-publish-sig': hand } }));
    expect(byHand.status).toBe(200);
    expect(byHand.headers.get('x-publish-sig')).toBe(createHmac('sha256', pk).update(['publiSH seo-phrases answer', handNonce, await byHand.text()].join('\n')).digest('hex'));
    expect(pk).toBe(createHmac('sha256', await siteReportKey(REPORT_MASTER, SITE)).update('seo-phrases').digest('hex'));
    // Never on publiSH's own site, key or not.
    setSiteKey('showcase');
    expect((await ask(pk)).res.status).toBe(404);
    setSiteKey(SITE);
    vi.stubEnv('REPORT_KEY', '');
    expect((await ask(pk)).res.status).toBe(404);
  });

  it('the board trusts only a signed answer with real phrases', async () => {
    const answer = (body: string, sig = '0'.repeat(64)) => vi.fn(async () => new Response(body, { headers: { [st.H.sig]: sig } })) as unknown as typeof fetch;
    expect(await targets.fetchSitePhrases(SITE_URL, SITE, REPORT_MASTER, answer('{"phrases":["x"]}'))).toBeNull();
    expect(targets.readPhrases({ phrases: Array.from({ length: 11 }, (_, i) => `p${i}`) })).toBeNull();
    expect(targets.readPhrases({ phrases: ['ok', 7] })).toBeNull();
    expect(targets.readPhrases({ phrases: ['a', 'A', 'b'] })).toEqual(['a', 'b']);
    expect(targets.seoDomain('https://x-staging.your-account.workers.dev', null)).toBeNull();
    expect(targets.seoDomain('https://x-staging.your-account.workers.dev', { hostname: 'www.candles.example', inUseAt: '2026-12-01' })).toBe('candles.example');
    expect(targets.seoDomain('https://x-staging.your-account.workers.dev', { hostname: 'www.candles.example', inUseAt: null })).toBeNull();
  });

  it('reads a site’s answer with a cap, only over https', async () => {
    const pk = await st.sitePhrasesKey(await siteReportKey(REPORT_MASTER, SITE));
    const answering = (body: string) =>
      vi.fn(async (_u: string, init?: RequestInit) => {
        const nonce = new Headers(init?.headers).get(st.H.nonce) ?? '';
        return new Response(body, { headers: { [st.H.sig]: await st.signPhrasesAnswer(pk, nonce, body) } });
      }) as unknown as typeof fetch;
    expect(await targets.fetchSitePhrases(SITE_URL, SITE, REPORT_MASTER, answering('{"phrases":["soy candles"]}'))).toEqual(['soy candles']);
    const huge = JSON.stringify({ phrases: ['x'], pad: 'y'.repeat(targets.PHRASES_ANSWER_MAX) });
    expect(await targets.fetchSitePhrases(SITE_URL, SITE, REPORT_MASTER, answering(huge))).toBeNull();
    const f = answering('{"phrases":["soy candles"]}');
    expect(await targets.fetchSitePhrases('http://testcandles.lefthanddev.com', SITE, REPORT_MASTER, f)).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });

  it('a SEO secret that is another master is not set up', async () => {
    tick(SITE);
    for (const other of ['PUBLISH_REPORT_SECRET', 'PUBLISH_HANDOFF_SECRET', 'PUBLISH_MAIL_SECRET']) {
      vi.stubEnv(other, SEO_MASTER);
      expect((await getTargets(await st.signTargetsRequest(await jobKey()))).status, other).toBe(503);
      vi.stubEnv(other, other === 'PUBLISH_REPORT_SECRET' ? REPORT_MASTER : '');
    }
    expect((await getTargets(await st.signTargetsRequest(await jobKey()))).status).toBe(200);
  });

  it('passes publiSH’s showcase gate as a GET', () => {
    expect(showcaseGate(new Request(TARGETS_URL))).toBeNull();
  });
});

describe('the job’s script', () => {
  const files = { '/secret': SEO_MASTER, '/short': 'x' };
  const read = (f: string) => files[f as keyof typeof files];
  /** The board's routes, answering the script's requests. */
  const board = async (url: string, init: { method: 'GET' | 'POST'; headers: Record<string, string>; body?: string }) => {
    const res = init.method === 'GET' ? await targetsRoute.GET(new Request(url, { headers: init.headers })) : await resultsRoute.POST(new Request(url, { method: 'POST', headers: init.headers, body: init.body }));
    return { status: res.status, text: await res.text(), sig: res.headers.get('x-publish-sig') ?? '' };
  };

  it('gets the list and sends a month that the board keeps', async () => {
    vi.stubEnv('REPORT_KEY', await siteReportKey(REPORT_MASTER, SITE));
    vi.stubGlobal('fetch', vi.fn(async () => new Response('down', { status: 503 })));
    tick(SITE);
    const list = await sender.run(['targets', '--master-file', '/secret'], '', board, read);
    expect(list.code).toBe(0);
    expect(JSON.parse(list.out).sites[0]).toMatchObject({ site: SITE, domain: 'testcandles.lefthanddev.com', phrases: null });
    const sent = await sender.run(['results', '--master-file', '/secret'], JSON.stringify(payload('testcandles.lefthanddev.com')), board, read);
    expect(sent).toEqual({ out: `Sent: the board has ${SITE}'s ${month} (2 phrases).`, code: 0 });
    expect((sqlite.prepare('SELECT COUNT(*) AS n FROM seo_results').all()[0] as { n: number }).n).toBe(1);
  });

  it('signs and sends the stable key when a supplied month names 4u3d', async () => {
    const send = vi.fn(async (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => {
      const body = init.body!;
      const wire = JSON.parse(body);
      expect(wire).toEqual(payload('4u3d.lefthanddev.com', { site: '3d4u' }));
      expect(await signed.checkSeoResults(new Request(url, init), SEO_MASTER, wire.site, wire.month, body)).toMatchObject({ ok: true });
      return { status: 200, text: '{}', sig: '' };
    });
    const input = JSON.stringify(payload('4u3d.lefthanddev.com', { site: '4u3d' }));
    expect((await sender.run(['results', '--master-file', '/secret'], input, send, read)).code).toBe(0);
    expect(send).toHaveBeenCalledOnce();
  });

  it('checks before sending, never prints the secret, and says why the board said no', async () => {
    const never = vi.fn();
    expect((await sender.run(['results', '--master-file', '/secret'], JSON.stringify({ ...payload('x.example'), v: 2 }), never, read)).code).toBe(1);
    expect((await sender.run(['results', '--master-file', '/secret', '--dry-run'], JSON.stringify(payload('candles.example')), never, read)).out).toContain('Nothing sent');
    expect((await sender.run(['results', '--master-file', '/short'], '{}', never, read)).out).toContain('at least 32');
    expect((await sender.run(['results'], '{}', never, read)).out).toContain('--master-file');
    expect((await sender.run(['results', '--master-file', '/secret', '--key', 'x'], '{}', never, read)).out).toContain('Unknown argument');
    expect(never).not.toHaveBeenCalled();
    const signOnly = await sender.run(['results', '--master-file', '/secret', '--sign-only'], JSON.stringify(payload('candles.example')), never, read);
    expect(signOnly.out).not.toContain(SEO_MASTER);
    expect(JSON.parse(signOnly.out)).toMatchObject({ url: `${BOARD}/api/publish/seo-results`, method: 'POST' });
    const refused = await sender.run(['results', '--master-file', '/secret'], JSON.stringify(payload('candles.example')), board, read);
    expect(refused.out).toContain('Not stored (409)');
    // A list that isn't signed with the targets key is not trusted, even with a 200.
    const forged = async () => ({ status: 200, text: '{"v":1,"sites":[]}', sig: '0'.repeat(64) });
    expect(await sender.run(['targets', '--master-file', '/secret'], '', forged, read)).toEqual({ out: 'The answer was not signed with the targets key: not trusted.', code: 1 });
  });
});

describe('Checks and Ask AI use only the phrases the owner can see', () => {
  const ten = Array.from({ length: 10 }, (_, i) => `phrase ${i + 1}`);

  it('the first 3 without the add-on, all 10 with it', async () => {
    expect(await shownPhrases(ten)).toEqual(ten.slice(0, 3));
    ready.seo = true;
    flags.addons = ['seo'];
    expect(await shownPhrases(ten)).toEqual(ten);
  });

  it('Suggest sends the AI only the phrases shown, not the ones kept after a lapse', async () => {
    setSiteKey(SITE);
    const site = (await import('@/lib/sites')).SITES as unknown as Record<string, { aiCredits?: number }>;
    site[SITE].aiCredits = 5;
    vi.stubEnv('AI_API_KEY', 'test-key');
    try {
      await sp.saveProfile(db(), sp.cleanProfile({ name: 'Test Candle Co', phrases: ten }, () => false, 10));
      const { newSection } = await import('@/lib/builder/ops');
      const { SECTION_DEFS } = await import('@/components/site-sections/defs');
      const s = newSection(SECTION_DEFS.hero);
      Object.assign(s.content, { title: 'Soy candles' });
      await store.publishDoc(db(), 'home', { version: 1, sections: [s] });
      const f = vi.fn(async (...args: unknown[]) => (void args, new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ description: 'Soy candles.' }) } }] }))));
      vi.stubGlobal('fetch', f);
      const body = JSON.stringify({ key: 'home' });
      const res = await aiRoute.POST(new Request('http://localhost/api/admin/ai/description', { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': String(body.length), origin: 'http://localhost' }, body }));
      expect(res.status).toBe(200);
      const sent = JSON.parse(JSON.parse(String((f.mock.calls[0][1] as RequestInit).body)).messages[1].content) as { searchPhrases: string[] };
      expect(sent.searchPhrases).toEqual(ten.slice(0, 3));
    } finally {
      site[SITE].aiCredits = 0;
    }
  });
});
