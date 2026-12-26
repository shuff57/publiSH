// Every Ask AI route in the admin (page, product, search description) goes through lib/ai/run.ts:
// - credits are taken in one statement before the AI is asked, so requests sent at the same time can't spend more
//   than the month holds, and are given back when the answer can't be used;
// - an hourly limit per site counts every request that reaches the AI, failed answers included;
// - the request body has a size cap.
// Made-up sites only.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { role: 'admin' } }) }));

const { getCredits, reserveCredits, refundCredits, spendCredits } = await import('@/lib/ai/credits');
const { aiGate, askWithCredits } = await import('@/lib/ai/run');
const { AiError } = await import('@/lib/ai/client');
const { RATE_POLICIES } = await import('@/lib/rate-limit');
const { pageWords } = await import('@/lib/ai/search-description');
const { templateDoc } = await import('@/components/site-sections/templates');
const { SITES } = await import('@/lib/sites');
const { setSiteKey } = await import('@/lib/site');
const store = await import('@/lib/builder/store');
const pageRoute = await import('@/app/api/admin/ai/page/route');
const productRoute = await import('@/app/api/admin/ai/product/route');
const descriptionRoute = await import('@/app/api/admin/ai/description/route');

import type { PageDoc, SectionDefs } from '@/lib/builder/types';

const site = SITES as unknown as Record<string, { aiCredits?: number }>;
const db = () => d1(sqlite);

beforeEach(() => {
  setSiteKey('testcandles');
  site.testcandles.aiCredits = 0;
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
});
afterEach(() => {
  site.testcandles.aiCredits = 0;
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const doc = (): PageDoc => {
  const { look: _l, ...d } = templateDoc('bakery', 'Rise');
  void _l;
  return d;
};

const send = (url: string, body: unknown, headers: Record<string, string> = {}) => {
  const text = JSON.stringify(body);
  return new Request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Content-Length': String(new TextEncoder().encode(text).length), origin: 'http://localhost', ...headers },
    body: text,
  });
};

/** One request to each route, with the answer the model gives that route when it works. */
const ROUTES = [
  {
    name: 'page',
    post: (body?: unknown) => pageRoute.POST(send('http://localhost/api/admin/ai/page', body ?? { doc: doc(), instruction: 'Warmer', sectionId: doc().sections[0].id })),
    works: () => ({ sections: doc().sections, summary: 'ok' }),
  },
  {
    name: 'product',
    post: (body?: unknown) => productRoute.POST(send('http://localhost/api/admin/ai/product', body ?? { name: 'Cedar candle', instruction: '' })),
    works: () => ({ short: 'Cedar and smoke.', story: 'Poured by hand.' }),
  },
  {
    name: 'description',
    post: (body?: unknown) => descriptionRoute.POST(send('http://localhost/api/admin/ai/description', body ?? { key: 'home' })),
    works: () => ({ description: 'Soy candles poured by hand.' }),
  },
] as const;

const answer = (content: unknown) => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }), { status: 200 });

async function on(credits: number) {
  site.testcandles.aiCredits = credits;
  vi.stubEnv('AI_API_KEY', 'test-key');
  await store.publishDoc(db(), 'home', doc());
}

describe('taking credits', () => {
  it('takes them only while they fit, in one statement, and gives them back', async () => {
    expect(await reserveCredits(db(), 3, 2)).toBeNull(); // more than the whole month: nothing taken, no row made
    expect((await getCredits(db())).used).toBe(0);
    expect(await reserveCredits(db(), 1, 2)).toBe(1);
    expect(await reserveCredits(db(), 1, 2)).toBe(2);
    expect(await reserveCredits(db(), 1, 2)).toBeNull();
    expect((await getCredits(db())).used).toBe(2);
    await refundCredits(db(), 1);
    expect((await getCredits(db())).used).toBe(1);
    await refundCredits(db(), 5);
    expect((await getCredits(db())).used).toBe(0); // never below nothing
    // Months are separate.
    await spendCredits(db(), 2, new Date('2026-11-20'));
    expect(await reserveCredits(db(), 2, 2, new Date('2026-12-01'))).toBe(2);
  });

  it('refuses the second of two requests that both passed the first check (no credits spent twice)', async () => {
    await on(1);
    const gate = await aiGate(db(), 1);
    expect(gate.ok).toBe(true);
    if (!gate.ok) return;
    const ask = vi.fn(async () => 'answer');
    expect((await askWithCredits(db(), 1, gate.credits, ask)).ok).toBe(true);
    const second = await askWithCredits(db(), 1, gate.credits, ask);
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.res.status).toBe(402);
    expect(ask).toHaveBeenCalledTimes(1);
    expect((await getCredits(db())).used).toBe(1);
  });

  it('gives the credits back when the answer can’t be used, whatever went wrong', async () => {
    await on(5);
    const gate = await aiGate(db(), 3);
    if (!gate.ok) throw new Error('gate');
    const bad = await askWithCredits(db(), 3, gate.credits, async () => {
      throw new AiError('The AI did not write anything. Try again.');
    });
    expect(bad.ok || bad.res.status).toBe(422);
    const broken = await askWithCredits(db(), 3, gate.credits, async () => {
      throw new Error('network');
    });
    expect(broken.ok || broken.res.status).toBe(500);
    expect((await getCredits(db())).used).toBe(0);
  });

  for (const r of ROUTES) {
    it(`${r.name}: ten requests at once with one credit left: one answer, one credit`, async () => {
      await on(2);
      await spendCredits(db(), 1);
      // The model answers only once every request has been sent, as when they arrive together.
      let release!: () => void;
      const held = new Promise<void>((res) => (release = res));
      const fetchSpy = vi.fn(async () => (await held, answer(r.works())));
      vi.stubGlobal('fetch', fetchSpy);
      const all = Array.from({ length: 10 }, () => r.post());
      await new Promise((res) => setTimeout(res, 50));
      release();
      const codes = (await Promise.all(all)).map((x) => x.status).sort();
      expect(codes).toEqual([200, ...Array(9).fill(402)]);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect((await getCredits(db())).used).toBe(2);
    });

    it(`${r.name}: an answer that can’t be used costs nothing`, async () => {
      await on(5);
      vi.stubGlobal('fetch', vi.fn(async () => answer({})));
      expect((await r.post()).status).toBe(422);
      vi.stubGlobal('fetch', vi.fn(async () => new Response('down', { status: 500 })));
      expect([422, 500]).toContain((await r.post()).status);
      expect((await getCredits(db())).used).toBe(0);
    });
  }
});

describe('the hourly limit per site', () => {
  it('counts every request that reaches the AI, failed ones included, across all three routes', async () => {
    const limit = RATE_POLICIES.askAi.limit;
    expect(limit).toBe(30);
    expect(RATE_POLICIES.askAi.windowSec).toBe(60 * 60);
    await on(1000);
    const fetchSpy = vi.fn(async () => answer({})); // the model never answers usefully: no credits are spent
    vi.stubGlobal('fetch', fetchSpy);
    for (let i = 0; i < limit; i++) expect((await ROUTES[i % 3].post()).status, `call ${i + 1}`).toBe(422);
    expect(fetchSpy).toHaveBeenCalledTimes(limit);
    for (const r of ROUTES) {
      const res = await r.post();
      expect(res.status, r.name).toBe(429);
      expect(res.headers.get('Retry-After')).toMatch(/^\d+$/);
    }
    expect(fetchSpy).toHaveBeenCalledTimes(limit);
    expect((await getCredits(db())).used).toBe(0);
  });

  it('a request refused before the AI (Ask AI off, or no credits left) is not counted', async () => {
    const fetchSpy = vi.fn(async () => answer({}));
    vi.stubGlobal('fetch', fetchSpy);
    for (const r of ROUTES) expect((await r.post()).status, `${r.name} off`).toBe(403);
    await on(1);
    await spendCredits(db(), 1);
    for (const r of ROUTES) expect((await r.post()).status, `${r.name} used up`).toBe(402);
    expect(fetchSpy).not.toHaveBeenCalled();
    const counted = (await db().prepare("SELECT COUNT(*) AS n FROM rate_limits WHERE key LIKE 'askAi:%'").first()) as { n: number } | null;
    expect(counted?.n).toBe(0);
  });

  it('starts again an hour later', async () => {
    await on(1000);
    vi.stubGlobal('fetch', vi.fn(async () => answer({ description: 'Soy candles.' })));
    const gate = await aiGate(db(), 1);
    if (!gate.ok) throw new Error('gate');
    const t0 = new Date('2026-12-12T10:00:00Z');
    for (let i = 0; i < 30; i++) expect((await askWithCredits(db(), 1, gate.credits, async () => 'x', t0)).ok).toBe(true);
    const late = await askWithCredits(db(), 1, gate.credits, async () => 'x', new Date('2026-12-12T10:30:00Z'));
    expect(late.ok || late.res.status).toBe(429);
    expect((await askWithCredits(db(), 1, gate.credits, async () => 'x', new Date('2026-12-12T11:00:01Z'))).ok).toBe(true);
  });
});

describe('the request size', () => {
  for (const r of ROUTES) {
    it(`${r.name}: refuses a body with no size, or one too large, before reading it`, async () => {
      await on(5);
      const fetchSpy = vi.fn();
      vi.stubGlobal('fetch', fetchSpy);
      const url = `http://localhost/api/admin/ai/${r.name}`;
      const route = { page: pageRoute, product: productRoute, description: descriptionRoute }[r.name];
      const noSize = new Request(url, { method: 'POST', headers: { 'Content-Type': 'application/json', origin: 'http://localhost' }, body: '{}' });
      expect((await route.POST(noSize)).status).toBe(411);
      const huge = 'x'.repeat(r.name === 'page' ? 1024 * 1024 + 1 : 64 * 1024 + 1);
      expect((await route.POST(send(url, { instruction: huge }))).status).toBe(413);
      expect(fetchSpy).not.toHaveBeenCalled();
      expect((await getCredits(db())).used).toBe(0);
    });
  }

  it('the description route takes at most 16 KB, the product route 64 KB, a page 1 MB', async () => {
    await on(5);
    vi.stubGlobal('fetch', vi.fn(async () => answer({ description: 'Soy candles.' })));
    expect((await ROUTES[2].post({ key: 'home', current: 'x'.repeat(16 * 1024 - 100) })).status).toBe(200);
    const big = await ROUTES[2].post({ key: 'home', current: 'x'.repeat(16 * 1024) });
    expect(big.status).toBe(413);
    expect(((await big.json()) as { error: string }).error).toBe('That is too large (at most 16 KB).');
  });
});

describe('the words sent for a search description', () => {
  it('leave out boxes that hold an address, a code, a rule or a feed template', () => {
    const defs = {
      card: {
        label: 'Card',
        fields: [
          { kind: 'text', key: 'title', label: 'Heading', max: 80 },
          { kind: 'text', key: 'url', label: 'Feed address', max: 300 },
          { kind: 'text', key: 'video', label: 'Moving photo', max: 300 },
          { kind: 'text', key: 'snippet', label: 'Snippet', max: 40 },
          { kind: 'text', key: 'nameLink', label: 'Name links to', max: 200, notWords: true },
          {
            kind: 'list',
            key: 'items',
            label: 'Items',
            itemLabel: 'Item',
            min: 0,
            max: 5,
            fields: [
              { kind: 'text', key: 'label', label: 'Words', max: 80 },
              { kind: 'text', key: 'href', label: 'Goes to', max: 200 },
              { kind: 'text', key: 'when', label: 'Only when', max: 200 },
              { kind: 'text', key: 'code', label: 'Code', max: 60 },
              { kind: 'text', key: 'template', label: 'Line', max: 200, notWords: true },
            ],
          },
        ],
      },
    } as unknown as SectionDefs;
    const words = pageWords(
      {
        version: 1,
        sections: [
          {
            id: 's1',
            type: 'card',
            content: {
              title: 'Soy candles',
              url: 'https://example.com/feed.json',
              video: '/api/images/loop.mp4',
              snippet: 'app-mockup',
              nameLink: '/apps/{id}',
              items: [{ label: 'Gift sets', href: '/gifts', when: 'status != soon', code: 'live', template: 'For: {for}' }],
            },
          },
        ],
      } as unknown as PageDoc,
      defs
    );
    expect(words).toBe('Soy candles\nGift sets');
  });
});
