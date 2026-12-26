// Try-it tests (migration 0098, lib/try-tests.ts, lib/try-stats.ts, lib/try-admin.ts): a second version of one section,
// shown at random per page load with no cookie, no browser storage and no IP; clicks counted once per page load and
// never above page loads; an honest result that stays honest when the owner looks every day; Keep A, Keep B, Stop.
// Made-up sites only (helpers/test-sites.ts), never a client's.
import './helpers/test-sites';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

vi.mock('../lib/shop-gate.ts', () => ({ gateResponse: async () => null }));
const holder = vi.hoisted(() => ({ db: null as unknown, pick: null as string | null }));
vi.mock('@/lib/db', () => ({ getD1: () => holder.db }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(holder.pick ? { 'x-try-pick': holder.pick } : {}), cookies: async () => ({ get: () => undefined }) }));
vi.mock('@/lib/auth/guards', () => ({ requireAdmin: async () => ({ ok: true }), requirePlatformOwner: async () => ({ ok: true }), isPlatformOwnerSession: () => false }));
vi.mock('@/lib/indexnow', () => ({ pingIndexNow: async () => false }));

const T = await import('@/lib/try-tests');
const S = await import('@/lib/try-stats');
const A = await import('@/lib/try-admin');
const { SECTION_DEFS } = await import('@/components/site-sections/defs');
const { newSection } = await import('@/lib/builder/ops');
const { validateDoc } = await import('@/lib/builder/validate');
const { IMAGE_URL } = await import('@/lib/catalog-validate');
const { setSiteKey } = await import('@/lib/site');
import type { PageDoc, Section } from '@/lib/builder/types';
import type { DayCounts, Verdict } from '@/lib/try-stats';

let sqlite: DatabaseSync;
const db = () => d1(sqlite);
const rows = (sql: string, ...args: unknown[]) => sqlite.prepare(sql).all(...args);

beforeAll(() => {
  process.env.AUTH_SECRET = 'test-secret-for-try-it-tests-only-0123456789';
});
beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  holder.db = db();
  holder.pick = null;
  T.resetRunningCache();
  setSiteKey('testcandles');
});

// ── A made-up page: a hero and a text section, as Publish stores them ──
const opts = { isImageUrl: (u: string) => IMAGE_URL.test(u) };
const textKey = (type: string) => SECTION_DEFS[type].fields.find((f) => f.kind === 'text')!.key;
function makePage(): PageDoc {
  const hero = { ...newSection(SECTION_DEFS.hero), id: 'hero1' };
  hero.content = { ...hero.content, [textKey('hero')]: 'Welcome' };
  const text = { ...newSection(SECTION_DEFS.text), id: 'text1' };
  const v = validateDoc({ version: 1, sections: [hero, text] }, SECTION_DEFS, { ...opts, strict: true });
  if (!v.ok) throw new Error(v.error);
  return v.value;
}
const HOME = { key: 'home', kind: 'page', custom: false, offline: false, path: '/' };
function publish(doc: PageDoc, draft: PageDoc | null = null) {
  sqlite.prepare('INSERT INTO site_pages (key, published, published_at, draft) VALUES (?, ?, CURRENT_TIMESTAMP, ?)').run('home', JSON.stringify(doc), draft ? JSON.stringify(draft) : null);
}
const bOf = (doc: PageDoc, words = 'Hand-poured soy candles') => {
  const hero = doc.sections[0];
  return { content: { ...hero.content, [textKey('hero')]: words }, layout: hero.layout };
};
async function started(draft: PageDoc | null = null) {
  const doc = makePage();
  publish(doc, draft);
  const r = await A.startTry(db(), HOME, 'hero1', bOf(doc), SECTION_DEFS, opts);
  if (!r.ok) throw new Error(r.error);
  return { doc, id: r.id };
}
const published = () => JSON.parse((rows("SELECT published FROM site_pages WHERE key = 'home'")[0] as { published: string }).published) as PageDoc;

// ── The split ────────────────────────────────────────────────────────────────────────────────

describe('the split: per page load, at random, with nothing about the visitor', () => {
  const visitor = { accept: 'text/html', 'sec-fetch-dest': 'document', 'user-agent': 'Mozilla/5.0 VisitorBrowser/1', 'cf-connecting-ip': '203.0.113.9', cookie: 'x=1' };
  type Stub = { fetch: (req: Request) => Promise<Response> };
  let seen: (string | null)[] = [];
  let spy: { mockRestore: () => void } | null = null;
  beforeEach(async () => {
    seen = [];
    const stub = (await import('./helpers/open-next-worker-stub.js')).default as Stub;
    // The stand-in for the built app answers HTML and remembers the pick it was told.
    spy = vi.spyOn(stub, 'fetch').mockImplementation(async (req: Request) => {
      seen.push(req.headers.get('x-try-pick'));
      return new Response(`<html>${req.headers.get('x-try-pick') ?? 'none'}</html>`, { headers: { 'content-type': 'text/html; charset=utf-8' } });
    });
  });
  afterEach(() => spy?.mockRestore());
  const run = async (url: string, headers: Record<string, string>) => {
    const { default: worker } = await import('../custom-worker.js');
    const waits: Promise<unknown>[] = [];
    const res: Response = await worker.fetch(new Request(url, { headers }), { SITE: 'testcandles', SHOP_ENV: 'production', DB: db(), ASSETS: { fetch: async () => new Response(null, { status: 404 }) } }, { waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.all(waits);
    return res;
  };

  it('is about 50/50 over many page loads, sets no cookie, and keeps only daily totals', async () => {
    const { id } = await started();
    const N = 2000;
    for (let i = 0; i < N; i++) {
      const res = await run('https://testcandles.lefthanddev.com/', visitor);
      expect(res.headers.get('set-cookie')).toBeNull();
    }
    const b = seen.filter((p) => p === `${id}:b`).length;
    const a = seen.filter((p) => p === `${id}:a`).length;
    expect(a + b).toBe(N);
    // 50/50: within 4.5 standard deviations (sd = 22 for 2000), so this never fails by chance.
    expect(Math.abs(b - N / 2)).toBeLessThan(100);
    const days = rows('SELECT version, views, clicks FROM try_test_days ORDER BY version') as { version: string; views: number; clicks: number }[];
    expect(days).toEqual([{ version: 'a', views: a, clicks: 0 }, { version: 'b', views: b, clicks: 0 }]);
    // Nothing the visitor sent is anywhere, and the tables have no column that could hold it.
    const everything = JSON.stringify([...rows('SELECT * FROM try_tests'), ...rows('SELECT * FROM try_test_days')]);
    for (const secret of ['203.0.113.9', 'VisitorBrowser', 'x=1']) expect(everything).not.toContain(secret);
    expect((rows('PRAGMA table_info(try_test_days)') as { name: string }[]).map((c) => c.name)).toEqual(['test_id', 'day', 'version', 'views', 'clicks']);
  }, 60_000);

  it('a visitor can’t choose a version: a pick they send is removed', async () => {
    const { id } = await started();
    for (let i = 0; i < 40; i++) await run('https://testcandles.lefthanddev.com/', { ...visitor, 'x-try-pick': `${id}:b` });
    expect(seen.filter((p) => p === `${id}:a`).length).toBeGreaterThan(0);
    // A bot sending one gets none at all.
    seen = [];
    await run('https://testcandles.lefthanddev.com/', { ...visitor, 'user-agent': 'Googlebot/2.1', 'x-try-pick': `${id}:b` });
    expect(seen).toEqual([null]);
  });

  it('bots, prefetches and moves between pages in the browser get A, uncounted', async () => {
    await started();
    for (const h of [
      { ...visitor, 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1)' },
      { ...visitor, 'sec-purpose': 'prefetch' },
      { ...visitor, purpose: 'prefetch' },
      { ...visitor, 'sec-fetch-dest': 'empty', accept: 'text/x-component', rsc: '1' },
    ]) {
      await run('https://testcandles.lefthanddev.com/', h);
    }
    expect(seen).toEqual([null, null, null, null]);
    expect(rows('SELECT * FROM try_test_days')).toEqual([]);
  });

  it('a page with no test, and a stopped test, get no pick', async () => {
    await run('https://testcandles.lefthanddev.com/', visitor);
    const { id } = await started();
    await T.endTest(db(), id, 'stopped');
    await run('https://testcandles.lefthanddev.com/', visitor);
    expect(seen).toEqual([null, null]);
  });

  it('an open preview’s other home is neither picked nor counted, nor cached as a version', async () => {
    setSiteKey('testclub');
    const { id } = await started();
    const store = new Map<string, Response>();
    (globalThis as { caches?: unknown }).caches = { default: { match: async (r: Request) => store.get(r.url)?.clone(), put: async (r: Request, res: Response) => void store.set(r.url, res) } };
    try {
      const { default: worker } = await import('../custom-worker.js');
      const env = { SITE: 'testclub', SHOP_ENV: 'staging', PREVIEW: 'open', DB: db(), ASSETS: { fetch: async () => new Response(null, { status: 404 }) } };
      const go = async (cookie: string) => {
        const waits: Promise<unknown>[] = [];
        await worker.fetch(new Request('https://testclub.lefthanddev.com/', { headers: { ...visitor, cookie } }), env, { waitUntil: (p: Promise<unknown>) => waits.push(p) });
        await Promise.all(waits);
      };
      for (let i = 0; i < 20; i++) await go('x=1; preview-home=alt');
      expect(seen.every((p) => p === null)).toBe(true);
      expect(rows('SELECT * FROM try_test_days')).toEqual([]);
      expect([...store.keys()].some((k) => k.includes('try-'))).toBe(false);
      // The real home on the same preview is tested as usual.
      for (let i = 0; i < 20; i++) await go('x=1; preview-home=main');
      expect(seen.slice(20).every((p) => p === `${id}:a` || p === `${id}:b`)).toBe(true);
      expect((rows('SELECT SUM(views) AS n FROM try_test_days')[0] as { n: number }).n).toBe(20);
    } finally {
      delete (globalThis as { caches?: unknown }).caches;
    }
  });

  it('the home page’s edge cache keeps one copy per version, so the split holds while it is cached', async () => {
    const { id } = await started();
    const store = new Map<string, Response>();
    const cache = { match: async (r: Request) => store.get(r.url)?.clone(), put: async (r: Request, res: Response) => void store.set(r.url, res) };
    (globalThis as { caches?: unknown }).caches = { default: cache };
    try {
      const bodies: string[] = [];
      for (let i = 0; i < 200; i++) bodies.push(await (await run('https://testcandles.lefthanddev.com/', visitor)).text());
      expect(bodies.filter((t) => t.includes(`${id}:a`)).length).toBeGreaterThan(60);
      expect(bodies.filter((t) => t.includes(`${id}:b`)).length).toBeGreaterThan(60);
      expect([...store.keys()].sort()).toEqual([`https://testcandles.lefthanddev.com/?stage=try-${id}-a`, `https://testcandles.lefthanddev.com/?stage=try-${id}-b`]);
    } finally {
      delete (globalThis as { caches?: unknown }).caches;
    }
  });
});

describe('the page shows the picked version, and its click script stores nothing', () => {
  it('B in place of A only when the Worker picked B for the running test', async () => {
    const { id } = await started();
    const { getPageDoc } = await import('@/lib/site-pages');
    const { tryPickFor } = await import('@/lib/try-render');
    const heroWords = (d: PageDoc) => d.sections[0].content[textKey('hero')];
    holder.pick = `${id}:b`;
    expect(heroWords(await getPageDoc(db(), 'home'))).toBe('Hand-poured soy candles');
    expect((await tryPickFor(db(), 'home'))?.token).toMatch(new RegExp(`^${id}\\.b\\.\\d{4}-\\d{2}-\\d{2}\\.[0-9a-f]{32}$`));
    holder.pick = `${id}:a`;
    expect(heroWords(await getPageDoc(db(), 'home'))).toBe('Welcome');
    // No pick (a bot, a search engine): A. A pick for another test: A.
    holder.pick = null;
    expect(heroWords(await getPageDoc(db(), 'home'))).toBe('Welcome');
    holder.pick = `${id + 1}:b`;
    expect(heroWords(await getPageDoc(db(), 'home'))).toBe('Welcome');
  });

  it('the script sends one beacon on the first click and uses no cookie or browser storage', async () => {
    const { tryClickScript } = await import('@/components/site-sections/TryClick');
    const js = tryClickScript('1.b.2027-01-01.0123456789abcdef0123456789abcdef');
    expect(js).toContain('navigator.sendBeacon("/api/try/click"');
    expect(js).toMatch(/if\(s\|\|/);
    for (const banned of ['cookie', 'localStorage', 'sessionStorage', 'indexedDB', 'caches']) expect(js).not.toContain(banned);
  });
});

// ── Clicks ───────────────────────────────────────────────────────────────────────────────────

describe('clicks are tagged with the version, and made-up ones are refused', () => {
  const click = async (body: string, headers: Record<string, string> = {}) => {
    const { POST } = await import('@/app/api/try/click/route');
    return POST(new Request('http://localhost:3000/api/try/click', { method: 'POST', body, headers: { origin: 'http://localhost:3000', 'user-agent': 'Mozilla/5.0', ...headers } }));
  };
  const counts = () => rows('SELECT version, views, clicks FROM try_test_days ORDER BY version');
  const token = async (id: number, v: 'a' | 'b', day = T.dayOfUtc(new Date())) => {
    const { tryKey } = await import('@/lib/try-render');
    return T.clickToken((await tryKey())!, id, v, day);
  };

  it('counts a click for the version the page showed', async () => {
    const { id } = await started();
    await T.recordTryView(db(), id, 'a');
    await T.recordTryView(db(), id, 'b');
    await T.recordTryView(db(), id, 'b');
    expect((await click(await token(id, 'b'))).status).toBe(204);
    expect(counts()).toEqual([{ version: 'a', views: 1, clicks: 0 }, { version: 'b', views: 2, clicks: 1 }]);
    expect((await click(await token(id, 'a'))).headers.get('set-cookie')).toBeNull();
    expect(counts()).toEqual([{ version: 'a', views: 1, clicks: 1 }, { version: 'b', views: 2, clicks: 1 }]);
  });

  it('a copied token can never push clicks above page loads', async () => {
    const { id } = await started();
    await T.recordTryView(db(), id, 'b');
    const t = await token(id, 'b');
    for (let i = 0; i < 5; i++) await click(t);
    expect(counts()).toEqual([{ version: 'b', views: 1, clicks: 1 }]);
  });

  it('refuses forged, other-site, old, oversized and cross-site clicks', async () => {
    const { id } = await started();
    await T.recordTryView(db(), id, 'a');
    const good = await token(id, 'a');
    // Signed with another key, or changed after signing.
    expect((await click(await T.clickToken('another-key', id, 'a', T.dayOfUtc(new Date())))).status).toBe(400);
    expect((await click(good.replace('.a.', '.b.'))).status).toBe(400);
    expect((await click(`${id}.a.2020-01-01.${'0'.repeat(32)}`)).status).toBe(400);
    expect((await click(await token(id, 'a', '2020-01-01'))).status).toBe(400);
    expect((await click('nonsense')).status).toBe(400);
    // Too big: refused before it is read.
    expect((await click(good + ' '.repeat(T.MAX_CLICK_BYTES))).status).toBe(413);
    // From another website.
    expect((await click(good, { origin: 'https://evil.example' })).status).toBe(403);
    expect(counts()).toEqual([{ version: 'a', views: 1, clicks: 0 }]);
  });

  it('bots and prefetches are not counted', async () => {
    const { id } = await started();
    await T.recordTryView(db(), id, 'a');
    const t = await token(id, 'a');
    await click(t, { 'user-agent': 'Mozilla/5.0 (compatible; bingbot/2.0)' });
    await click(t, { 'sec-purpose': 'prefetch' });
    expect(counts()).toEqual([{ version: 'a', views: 1, clicks: 0 }]);
  });

  it('nothing is counted for a test that has ended', async () => {
    const { id } = await started();
    await T.recordTryView(db(), id, 'a');
    await T.endTest(db(), id, 'stopped');
    await T.recordTryView(db(), id, 'a');
    await click(await token(id, 'a'));
    expect(counts()).toEqual([{ version: 'a', views: 1, clicks: 0 }]);
  });
});

// ── The result ───────────────────────────────────────────────────────────────────────────────

/** A small seeded random number generator, so the simulation gives the same answer every run. */
function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('the result sentence', () => {
  it('too few views: not enough visitors yet, with about how many more', () => {
    const v = S.verdict({ views: 40, clicks: 8 }, { views: 38, clicks: 12 });
    expect(v.kind).toBe('waiting');
    const w = S.verdictWords(v);
    expect(w.headline).toMatch(/^Not enough visitors yet — about [\d,]+ more page views needed\.$/);
    expect(w.detail).toMatch(/normal/);
    // No views at all: a cautious guess, never zero or infinite.
    const none = S.verdict({ views: 0, clicks: 0 }, { views: 0, clicks: 0 });
    expect(none.kind === 'waiting' && none.more > 1000 && none.more < 100_000).toBe(true);
  });

  it('even a big early gap is not a winner before enough page loads', () => {
    expect(S.verdict({ views: 60, clicks: 6 }, { views: 60, clicks: 30 }).kind).toBe('waiting');
  });

  it('plenty of views and the same rate: too close to call', () => {
    const v = S.verdict({ views: 3000, clicks: 900 }, { views: 3000, clicks: 910 });
    expect(v).toEqual({ kind: 'close' });
    expect(S.verdictWords(v).headline).toBe('Too close to call so far.');
  });

  it('a clear gap: names the winner and how sure, in plain words', () => {
    const b = S.verdict({ views: 1500, clicks: 300 }, { views: 1500, clicks: 420 });
    expect(b).toEqual({ kind: 'winner', winner: 'b', sure: 'very' });
    expect(S.verdictWords(b).headline).toBe('B is getting more clicks, and we are very sure.');
    expect(S.verdictWords(b).detail).toMatch(/1 time in 100/);
    const a = S.verdict({ views: 800, clicks: 280 }, { views: 800, clicks: 200 });
    expect(a.kind === 'winner' && a.winner === 'a').toBe(true);
    expect(S.verdictWords(a).headline).toMatch(/^A is getting more clicks, and we are (fairly|very) sure\.$/);
  });

  it('looking every day on tests with no real difference names a false winner less often than 1 in 20', () => {
    // 2,000 tests where A and B are really the same, each checked once a day for 120 days, at two click rates and two
    // traffic levels. The always-valid test must keep the share that EVER shows a winner at or under ALPHA.
    const rand = mulberry32(20261212);
    for (const [p, perDay] of [[0.3, 10], [0.08, 25]] as const) {
      let false_ = 0;
      const sims = 1000;
      for (let i = 0; i < sims; i++) {
        const a = { views: 0, clicks: 0 };
        const b = { views: 0, clicks: 0 };
        for (let day = 0; day < 120; day++) {
          for (let k = 0; k < perDay; k++) {
            a.views++;
            if (rand() < p) a.clicks++;
            b.views++;
            if (rand() < p) b.clicks++;
          }
          if (S.verdict(a, b).kind === 'winner') {
            false_++;
            break;
          }
        }
      }
      expect(false_ / sims).toBeLessThanOrEqual(S.ALPHA);
    }
  }, 60_000);

  it('a real 50% lift is found with enough visitors (the test is not just always quiet)', () => {
    const rand = mulberry32(7);
    let found = 0;
    for (let i = 0; i < 200; i++) {
      const a = { views: 1200, clicks: 0 };
      const b = { views: 1200, clicks: 0 };
      for (let k = 0; k < 1200; k++) {
        if (rand() < 0.2) a.clicks++;
        if (rand() < 0.3) b.clicks++;
      }
      const v = S.verdict(a, b);
      if (v.kind === 'winner' && v.winner === 'b') found++;
    }
    expect(found / 200).toBeGreaterThan(0.8);
  });
});

/** One day of a simulated test: `perDay` page loads per version at click rates pa and pb. */
function simDay(rand: () => number, day: number, perDay: number, pa: number, pb: number) {
  const d = { day: `2026-${String(1 + Math.floor(day / 28)).padStart(2, '0')}-${String(1 + (day % 28)).padStart(2, '0')}`, a: { views: perDay, clicks: 0 }, b: { views: perDay, clicks: 0 } };
  for (let k = 0; k < perDay; k++) {
    if (rand() < pa) d.a.clicks++;
    if (rand() < pb) d.b.clicks++;
  }
  return d;
}

describe('the result over the days: a winner once named stays named', () => {
  /** Day rows for the running test, as the Worker and the click route write them. */
  const addDays = (id: number, days: { day: string; a: [number, number]; b: [number, number] }[]) => {
    const put = sqlite.prepare('INSERT INTO try_test_days (test_id, day, version, views, clicks) VALUES (?, ?, ?, ?, ?)');
    for (const d of days) {
      put.run(id, d.day, 'a', d.a[0], d.a[1]);
      put.run(id, d.day, 'b', d.b[0], d.b[1]);
    }
  };
  const NOW = new Date('2026-12-12T15:00:00Z');

  it('totals that crossed the line and later fell back keep the same headline', async () => {
    const { id } = await started();
    const days = [
      // B pulls clearly ahead in the first two weeks...
      { day: '2026-11-01', a: [300, 60], b: [300, 120] },
      // ...then A does better for a while, so today's totals alone are too close to call.
      { day: '2026-11-15', a: [900, 330], b: [900, 240] },
      { day: '2026-12-01', a: [600, 210], b: [600, 180] },
    ] as { day: string; a: [number, number]; b: [number, number] }[];
    addDays(id, days);
    const sum = (v: 'a' | 'b') => ({ views: days.reduce((n, d) => n + d[v][0], 0), clicks: days.reduce((n, d) => n + d[v][1], 0) });
    // Checked one look at a time (the old way), today's totals name no winner...
    expect(S.verdict(sum('a'), sum('b')).kind).not.toBe('winner');
    // ...but B crossed the line on 1 November, so the panel goes on saying so.
    const r = await A.tryOverview(db(), HOME, SECTION_DEFS, NOW);
    expect(r.running?.headline).toBe('B is getting more clicks, and we are very sure.');
    expect(r.running?.counts).toEqual({ a: sum('a'), b: sum('b') });
    // And after the test ends, the same.
    await A.endTry(db(), 'home', id, 'stop');
    const ended = await A.tryOverview(db(), HOME, SECTION_DEFS, NOW);
    expect(ended.ended[0].headline).toBe('B is getting more clicks, and we are very sure.');
  });

  it('a day still being counted is not looked at yet, so a winner can’t show in the morning and go by evening', async () => {
    const { id } = await started();
    // Today and yesterday can still change (page loads today, a click token works the day after).
    addDays(id, [
      { day: '2026-12-11', a: [300, 60], b: [300, 120] },
      { day: '2026-12-12', a: [10, 2], b: [10, 4] },
    ]);
    expect((await A.tryOverview(db(), HOME, SECTION_DEFS, NOW)).running?.headline).not.toMatch(/getting more clicks/);
    // Two days on, that day is final and counts.
    expect((await A.tryOverview(db(), HOME, SECTION_DEFS, new Date('2026-12-13T15:00:00Z'))).running?.headline).toBe('B is getting more clicks, and we are very sure.');
  });

  it('the winner is the direction on the day it crossed; how sure only goes up', () => {
    const day = (d: string, a: [number, number], b: [number, number]) => ({ day: d, a: { views: a[0], clicks: a[1] }, b: { views: b[0], clicks: b[1] } });
    // Crossed "fairly" for B, later the gap grew: very sure, still B.
    const first = [day('2026-01-01', [300, 60], [300, 100])];
    expect(S.verdictOver(first)).toEqual({ kind: 'winner', winner: 'b', sure: 'fairly' });
    const later = [...first, day('2026-01-02', [2000, 400], [2000, 700])];
    expect(S.verdictOver(later)).toEqual({ kind: 'winner', winner: 'b', sure: 'very' });
    // Then A catches up and passes B in the totals: still B, still very sure.
    const flipped = [...later, day('2026-01-03', [8000, 3200], [8000, 2000])];
    const totals = S.sumDays(flipped);
    expect(S.verdict(totals.a, totals.b)).toMatchObject({ kind: 'winner', winner: 'a' });
    // (and the totals now favouring A is said alongside)
    expect(S.verdictOver(flipped)).toEqual({ kind: 'winner', winner: 'b', sure: 'very', lately: 'a' });
    // Days in any order: they are read oldest first.
    expect(S.verdictOver([...flipped].reverse())).toEqual({ kind: 'winner', winner: 'b', sure: 'very', lately: 'a' });
  });

  it('how sure only counts looks where the named winner is ahead, and says when the other is doing better lately', () => {
    const day = (d: string, a: [number, number], b: [number, number]) => ({ day: d, a: { views: a[0], clicks: a[1] }, b: { views: b[0], clicks: b[1] } });
    // The reviewer's case. Day 1: B ahead, fairly sure.
    const first = [day('2026-01-01', [300, 30], [300, 60])];
    expect(S.verdictOver(first)).toEqual({ kind: 'winner', winner: 'b', sure: 'fairly' });
    // Day 2: A far ahead in the totals (and on its own very sure for A). B stays the winner, NOT upgraded to very.
    const both = [...first, day('2026-01-02', [2000, 800], [2000, 200])];
    const totals = S.sumDays(both);
    expect(S.verdict(totals.a, totals.b)).toEqual({ kind: 'winner', winner: 'a', sure: 'very' });
    const v = S.verdictOver(both);
    expect(v).toEqual({ kind: 'winner', winner: 'b', sure: 'fairly', lately: 'a' });
    const w = S.verdictWords(v);
    expect(w.headline).toBe('B is getting more clicks, and we are fairly sure.');
    expect(w.lately).toBe('Lately A is doing better; the result above is from earlier.');
    // No line while the winner still leads.
    expect(S.verdictWords(S.verdictOver(first)).lately).toBeUndefined();
  });

  it('checked every day with no real difference: the share that EVER shows a winner stays at or under 1 in 20', () => {
    const rand = mulberry32(20261213);
    for (const [p, perDay] of [[0.3, 10], [0.08, 25]] as const) {
      const sims = 600;
      let ever = 0;
      for (let i = 0; i < sims; i++) {
        const days: DayCounts[] = [];
        let shown = false;
        for (let day = 0; day < 120; day++) {
          days.push(simDay(rand, day, perDay, p, p));
          if (S.verdictOver(days).kind === 'winner') shown = true;
        }
        if (shown) ever++;
      }
      expect(ever / sims).toBeLessThanOrEqual(S.ALPHA);
    }
  }, 120_000);

  it('with a real 30% lift, a named winner never flips or goes back, and how sure never drops', () => {
    const rand = mulberry32(31);
    const sims = 300;
    let foundB = 0;
    for (let i = 0; i < sims; i++) {
      const days: DayCounts[] = [];
      let named: Verdict | null = null;
      for (let day = 0; day < 150; day++) {
        days.push(simDay(rand, day, 25, 0.2, 0.26));
        const v = S.verdictOver(days);
        if (named && named.kind === 'winner') {
          expect(v.kind).toBe('winner');
          if (v.kind === 'winner') {
            expect(v.winner).toBe(named.winner);
            if (named.sure === 'very') expect(v.sure).toBe('very');
          }
        }
        if (v.kind === 'winner') named = v;
      }
      if (named?.kind === 'winner' && named.winner === 'b') foundB++;
    }
    // It still finds the lift most of the time (the test is not just always quiet).
    expect(foundB / sims).toBeGreaterThan(0.5);
  }, 120_000);
});

// ── Starting, ending, one per page, editing ────────────────────────────────────────────────

describe('starting a test', () => {
  it('only on a published page, on a section with its own words, with a B that differs', async () => {
    const doc = makePage();
    expect((await A.startTry(db(), HOME, 'hero1', bOf(doc), SECTION_DEFS, opts)).ok).toBe(false); // not published
    publish(doc);
    const same = await A.startTry(db(), HOME, 'hero1', { content: doc.sections[0].content, layout: doc.sections[0].layout }, SECTION_DEFS, opts);
    expect(same).toMatchObject({ ok: false, error: expect.stringMatching(/same as A/) });
    expect(await A.startTry(db(), HOME, 'nope', bOf(doc), SECTION_DEFS, opts)).toMatchObject({ ok: false });
    expect(await A.startTry(db(), { ...HOME, key: 'privacy', kind: 'fixed' }, 'hero1', bOf(doc), SECTION_DEFS, opts)).toMatchObject({ ok: false });
    expect(await A.startTry(db(), HOME, 'hero1', { content: { ...bOf(doc).content, [textKey('hero')]: 'x'.repeat(5000) }, layout: {} }, SECTION_DEFS, opts)).toMatchObject({ ok: false });
    const r = await A.startTry(db(), HOME, 'hero1', bOf(doc), SECTION_DEFS, opts);
    expect(r.ok).toBe(true);
    const over = await A.tryOverview(db(), HOME, SECTION_DEFS);
    expect(over.running).toMatchObject({ sectionId: 'hero1', status: 'running', counts: { a: { views: 0, clicks: 0 }, b: { views: 0, clicks: 0 } } });
    expect(over.running?.headline).toMatch(/^Not enough visitors yet/);
    expect(over.ideas.length).toBeGreaterThanOrEqual(4);
  });

  it('one test per page, also in the database', async () => {
    const { doc } = await started();
    const again = await A.startTry(db(), HOME, 'text1', { content: { ...doc.sections[1].content, [textKey('text')]: 'Other' }, layout: doc.sections[1].layout }, SECTION_DEFS, opts);
    expect(again).toMatchObject({ ok: false, status: 409, error: expect.stringMatching(/one test at a time/) });
    expect(() => sqlite.prepare("INSERT INTO try_tests (page_key, path, section_id, section_name, a_json, b_json) VALUES ('home', '/', 'x', 'x', '{}', '{}')").run()).toThrow(/UNIQUE/);
    // Another page can have its own.
    sqlite.prepare("INSERT INTO try_tests (page_key, path, section_id, section_name, a_json, b_json) VALUES ('maker', '/maker', 'x', 'x', '{}', '{}')").run();
  });
});

describe('ending a test: the owner decides', () => {
  it('Keep B publishes B in A’s place, keeps the rest of the draft, and records a version', async () => {
    const draft = makePage();
    draft.sections.push({ ...newSection(SECTION_DEFS.text), id: 'new1' });
    const { id } = await started(draft);
    const versionsBefore = rows('SELECT COUNT(*) AS n FROM site_page_versions')[0] as { n: number };
    expect(await A.endTry(db(), 'home', id, 'keep-b')).toEqual({ ok: true });
    expect(published().sections[0].content[textKey('hero')]).toBe('Hand-poured soy candles');
    expect(published().sections.map((s) => s.id)).toEqual(['hero1', 'text1']);
    const d = JSON.parse((rows("SELECT draft FROM site_pages WHERE key = 'home'")[0] as { draft: string }).draft) as PageDoc;
    expect(d.sections.map((s) => s.id)).toEqual(['hero1', 'text1', 'new1']);
    expect(d.sections[0].content[textKey('hero')]).toBe('Hand-poured soy candles');
    expect((rows('SELECT COUNT(*) AS n FROM site_page_versions')[0] as { n: number }).n).toBe(versionsBefore.n + 1);
    expect(rows('SELECT status FROM try_tests')).toEqual([{ status: 'kept_b' }]);
    // A page that had no draft still has none.
    sqlite.exec("DELETE FROM site_pages; DELETE FROM try_tests;");
    const two = await started();
    await A.endTry(db(), 'home', two.id, 'keep-b');
    expect(rows("SELECT draft FROM site_pages WHERE key = 'home'")).toEqual([{ draft: null }]);
  });

  it('Keep A and Stop leave the page as it is; the numbers stay', async () => {
    const one = await started();
    await T.recordTryView(db(), one.id, 'b');
    expect(await A.endTry(db(), 'home', one.id, 'keep-a')).toEqual({ ok: true });
    expect(published()).toEqual(one.doc);
    const two = await A.startTry(db(), HOME, 'hero1', bOf(one.doc, 'Candles by hand'), SECTION_DEFS, opts);
    if (!two.ok) throw new Error(two.error);
    expect(await A.endTry(db(), 'home', two.id, 'stop')).toEqual({ ok: true });
    expect(published()).toEqual(one.doc);
    expect(rows('SELECT status FROM try_tests ORDER BY id')).toEqual([{ status: 'kept_a' }, { status: 'stopped' }]);
    const over = await A.tryOverview(db(), HOME, SECTION_DEFS);
    expect(over.running).toBeNull();
    expect(over.ended.map((t) => [t.status, t.counts.b.views])).toEqual([['stopped', 0], ['kept_a', 1]]);
    // Ending twice, or another page's test, is refused.
    expect(await A.endTry(db(), 'home', one.id, 'keep-b')).toMatchObject({ ok: false, status: 409 });
    expect(await A.endTry(db(), 'maker', two.id, 'stop')).toMatchObject({ ok: false, status: 404 });
  });
});

describe('editing during a test is blocked, with a plain message', () => {
  const post = async (doc: PageDoc) => {
    const { POST } = await import('@/app/api/admin/pages/[key]/route');
    return POST(new Request('http://localhost:3000/api/admin/pages/home', { method: 'POST', headers: { origin: 'http://localhost:3000', 'content-type': 'application/json' }, body: JSON.stringify({ doc, revision: (rows("SELECT edit_revision FROM site_pages WHERE key = 'home'")[0] as { edit_revision?: string } | undefined)?.edit_revision ?? null }) }), { params: Promise.resolve({ key: 'home' }) });
  };

  it('Publish refuses a change to the tested section, and takes changes elsewhere', async () => {
    const { doc } = await started();
    const changed: PageDoc = { ...doc, sections: doc.sections.map((s, i) => (i === 0 ? { ...s, content: { ...s.content, [textKey('hero')]: 'Edited' } } : s)) };
    const res = await post(changed);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toMatch(/Stop the test to edit this section/);
    const removed: PageDoc = { ...doc, sections: doc.sections.slice(1) };
    expect((await post(removed)).status).toBe(409);
    // The other section can change.
    const other: PageDoc = { ...doc, sections: doc.sections.map((s, i) => (i === 1 ? { ...s, content: { ...s.content, [textKey('text')]: 'New words' } } : s)) };
    expect((await post(other)).status).toBe(200);
    expect(published().sections[1].content[textKey('text')]).toBe('New words');
  });

  it('a section kind changed since the test started can’t block Publish of an untouched section', async () => {
    const { id, doc } = await started();
    // A as stored at the start, with a field and a layout choice the hero no longer has.
    const old = { ...doc.sections[0], content: { ...doc.sections[0].content, retiredField: 'old words' }, layout: { ...doc.sections[0].layout, retiredLayout: 'x' } };
    sqlite.prepare('UPDATE try_tests SET a_json = ? WHERE id = ?').run(JSON.stringify(old), id);
    expect((await post(doc)).status).toBe(200);
    // A real change is still refused.
    const changed: PageDoc = { ...doc, sections: doc.sections.map((s, i) => (i === 0 ? { ...s, content: { ...s.content, [textKey('hero')]: 'Edited' } } : s)) };
    expect((await post(changed)).status).toBe(409);
  });

  it('a section is the same however its keys are ordered', () => {
    const s: Section = { id: 'x', type: 'hero', content: { a: '1', b: '2' }, layout: { width: 'full' } };
    expect(T.sameSection(s, { layout: { width: 'full' }, content: { b: '2', a: '1' }, type: 'hero', id: 'x' })).toBe(true);
    expect(T.testedSectionChanged({ version: 1, sections: [{ ...s, hidden: true }] }, { sectionId: 'x', sectionName: 'Hero', a: s }, SECTION_DEFS)).toMatch(/Stop the test/);
  });

  it('scheduling, unpublishing or deleting the page waits for the test to end', () => {
    const src = (p: string) => readFileSync(p, 'utf8');
    expect(src('app/api/admin/pages/[key]/schedule/route.ts')).toMatch(/getRunningTest\(db, info\.key\)\) return fail\(/);
    expect(src('app/api/admin/pages/[key]/settings/route.ts').match(/getRunningTest\(db, p\.info\.key\)\) return fail\(TESTING, 409\)/g)).toHaveLength(2);
  });
});

// ── Keeping ──────────────────────────────────────────────────────────────────────────────────

describe('retention', () => {
  it('the daily cleanup deletes a test and its totals 90 days after it ended, and never a running one', async () => {
    const { purgeExpiredData } = await import('@/lib/retention');
    sqlite.exec(`
      INSERT INTO try_tests (id, page_key, path, section_id, section_name, a_json, b_json, status, ended_at) VALUES
        (1, 'c-old', '/old', 's', 'S', '{}', '{}', 'kept_b', datetime('now', '-91 days')),
        (2, 'c-new', '/new', 's', 'S', '{}', '{}', 'stopped', datetime('now', '-89 days')),
        (3, 'home', '/', 's', 'S', '{}', '{}', 'running', NULL);
      INSERT INTO try_test_days (test_id, day, version, views, clicks) VALUES
        (1, '2026-01-01', 'a', 5, 1), (2, '2026-01-01', 'a', 5, 1), (3, '2026-01-01', 'b', 5, 1);
    `);
    const r = await purgeExpiredData(db());
    expect(r.tryTests).toBe(1);
    expect(rows('SELECT id FROM try_tests ORDER BY id')).toEqual([{ id: 2 }, { id: 3 }]);
    expect(rows('SELECT test_id FROM try_test_days ORDER BY test_id')).toEqual([{ test_id: 2 }, { test_id: 3 }]);
  });
});

describe('the privacy pages say so', () => {
  it('every site’s policy and publiSH’s own', () => {
    const body = readFileSync('components/policies/PrivacyBody.tsx', 'utf8');
    expect(body).toMatch(/one of two versions of part of a page/);
    expect(body).toMatch(/Nothing is stored in your\s+browser for this/);
    expect(body).toMatch(/deleted \{TRY_KEEP_DAYS\} days after the test ends/);
    expect(T.TRY_KEEP_DAYS).toBe(90);
    const platform = readFileSync('app/privacy/page.tsx', 'utf8');
    expect(platform).toMatch(/one of two versions of part of a page/);
    expect(platform).toMatch(/deleted 90 days after\s+the test ends/);
  });
});

describe('an ended test', () => {
  it('says how it ended, not how many more views it needs', () => {
    expect(S.verdictWords(S.verdict({ views: 10, clicks: 2 }, { views: 10, clicks: 3 }), true).headline).toBe('Ended before there were enough visitors to tell.');
    expect(S.verdictWords({ kind: 'close' }, true).headline).toBe('Too close to call when it ended.');
    expect(S.verdictWords({ kind: 'winner', winner: 'b', sure: 'fairly' }, true).headline).toBe('B is getting more clicks, and we are fairly sure.');
  });
});
