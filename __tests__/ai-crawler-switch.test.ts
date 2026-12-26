// The per-site "Keep AI training crawlers away" switch (owner, 2026-12-13): on by default; robots.txt and the Worker
// follow it; search engines and AI search bots are never touched; publiSH's own site keeps them off its makers pages
// only, whatever any setting says. Made-up sites only (__tests__/helpers/test-sites.ts); the app behind the Worker is a
// stand-in that answers "app".
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import stub from './helpers/open-next-worker-stub.js';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import { AI_CRAWLERS, isAiTrainingCrawler } from '@/lib/ai-crawlers';
import { AI_CRAWLERS_DEFAULT, getAiCrawlerSetting, keepAiCrawlersAway, resetAiCrawlerCache, saveAiCrawlerSetting, TTL_MS, validateAiCrawlerSetting } from '@/lib/ai-crawler-setting';
import { isMakersPath, showcaseGate, showcaseRobots } from '@/lib/showcase';
import { resetGateCache } from '@/lib/shop-gate';
import './helpers/test-sites';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));

const db = () => d1(sqlite) as unknown as D1Database;
const app = vi.spyOn(stub, 'fetch');

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  sqlite.exec('UPDATE shop_settings SET live = 1');
  resetAiCrawlerCache();
  resetGateCache();
  app.mockClear();
});

// Real user agents, as the crawlers send them.
const UA = {
  GPTBot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.2; +https://openai.com/gptbot',
  ClaudeBot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)',
  CCBot: 'CCBot/2.0 (https://commoncrawl.org/faq/)',
  Bytespider: 'Mozilla/5.0 (Linux; Android 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Mobile Safari/537.36 (compatible; Bytespider; spider-feedback@bytedance.com)',
  Googlebot: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
  Bingbot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm) Chrome/116.0.1938.76 Safari/537.36',
  Applebot: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.1.1 Safari/605.1.15 (Applebot/0.1; +http://www.apple.com/go/applebot)',
  PerplexityBot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)',
  'OAI-SearchBot': 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot',
  'Claude-SearchBot': 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-SearchBot/1.0; +Claude-SearchBot@anthropic.com)',
  'ChatGPT-User': 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot',
  person: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
} as const;
const NEVER = ['Googlebot', 'Bingbot', 'Applebot', 'PerplexityBot', 'OAI-SearchBot', 'Claude-SearchBot', 'ChatGPT-User'] as const;

// The first request imports the whole Worker, which is slow on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

/** How often the Worker read the switch (its one query: lib/ai-crawler-setting.ts). */
let settingReads = 0;
const countingDb = () => {
  const real = db();
  return { ...real, prepare: (sql: string) => ((settingReads += sql === 'SELECT data FROM site_menus WHERE key = ?' ? 1 : 0), real.prepare(sql)) };
};
const env = (site: string) => ({ SITE: site, SHOP_ENV: 'production', DB: countingDb(), ASSETS: { fetch: async () => new Response(null, { status: 404 }) } });
async function fetchAs(site: string, p: string, ua: string, cf?: Record<string, unknown>) {
  const { default: worker } = await import('../custom-worker.js');
  const host = site === 'showcase' ? 'publish.lefthanddev.com' : `${site}.lefthanddev.com`;
  const req = new Request(`https://${host}${p}`, { headers: { 'user-agent': ua } });
  if (cf) Object.defineProperty(req, 'cf', { value: cf });
  return worker.fetch(req, env(site), { waitUntil: () => {} });
}

async function robots(): Promise<string> {
  const { setSiteKey } = await import('@/lib/site');
  setSiteKey('testclub');
  const prev = process.env.SHOP_ENV;
  process.env.SHOP_ENV = 'production';
  try {
    const { GET } = await import('@/app/robots.txt/route');
    return await (await GET()).text();
  } finally {
    if (prev === undefined) delete process.env.SHOP_ENV;
    else process.env.SHOP_ENV = prev;
  }
}

describe('which requests are AI training crawlers', () => {
  it('names from AI_CRAWLERS, in any case and as whole words; never a search engine or an AI search bot', () => {
    for (const n of ['GPTBot', 'ClaudeBot', 'CCBot', 'Bytespider'] as const) expect(isAiTrainingCrawler(UA[n]), n).toBe(true);
    expect(isAiTrainingCrawler('gptbot/1.0')).toBe(true);
    expect(isAiTrainingCrawler('meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)')).toBe(true);
    for (const t of AI_CRAWLERS) expect(isAiTrainingCrawler(`Mozilla/5.0 (compatible; ${t}/1.0)`), t).toBe(true);
    for (const n of [...NEVER, 'person'] as const) expect(isAiTrainingCrawler(UA[n]), n).toBe(false);
    // Part of a longer word is not a name.
    expect(isAiTrainingCrawler('NotGPTBotish/1.0')).toBe(false);
    expect(isAiTrainingCrawler(null)).toBe(false);
    expect(isAiTrainingCrawler('')).toBe(false);
  });

  it('Cloudflare’s verified "AI Crawler" category counts too, but never over a search engine or AI search bot', () => {
    expect(isAiTrainingCrawler('SomeNewTrainer/1.0', 'AI Crawler')).toBe(true);
    expect(isAiTrainingCrawler(UA.person, 'AI Crawler')).toBe(true);
    for (const n of NEVER) expect(isAiTrainingCrawler(UA[n], 'AI Crawler'), n).toBe(false);
    for (const c of ['AI Search', 'AI Assistant', 'Search Engine Crawler', undefined, null, 1]) expect(isAiTrainingCrawler('SomeBot/1.0', c), String(c)).toBe(false);
  });
});

describe('the setting', () => {
  it('is on with no row, saved and read back, and anything odd is refused', async () => {
    expect(await getAiCrawlerSetting(db())).toEqual({ keepAway: true });
    expect(AI_CRAWLERS_DEFAULT.keepAway).toBe(true);
    await saveAiCrawlerSetting(db(), { keepAway: false });
    expect(sqlite.prepare("SELECT data FROM site_menus WHERE key = 'ai_crawlers'").all()).toEqual([{ data: '{"keepAway":false}' }]);
    expect(await keepAiCrawlersAway(db())).toBe(false);
    await saveAiCrawlerSetting(db(), { keepAway: true });
    expect(await keepAiCrawlersAway(db())).toBe(true);
    expect(validateAiCrawlerSetting({ keepAway: 'no' }).ok).toBe(false);
    expect(validateAiCrawlerSetting({}).ok).toBe(false);
    expect(validateAiCrawlerSetting({ keepAway: false, items: [1] })).toEqual({ ok: true, value: { keepAway: false } });
  });

  it('is kept a minute per isolate; a row that doesn’t read is on; a failed read keeps what the isolate had', async () => {
    const t0 = 1_000_000;
    await saveAiCrawlerSetting(db(), { keepAway: false });
    expect(await keepAiCrawlersAway(db(), t0)).toBe(false);
    sqlite.exec(`UPDATE site_menus SET data = '{"keepAway":true}' WHERE key = 'ai_crawlers'`);
    expect(await keepAiCrawlersAway(db(), t0 + TTL_MS - 1)).toBe(false);
    expect(await keepAiCrawlersAway(db(), t0 + TTL_MS)).toBe(true);
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    sqlite.exec(`UPDATE site_menus SET data = 'not json' WHERE key = 'ai_crawlers'`);
    resetAiCrawlerCache();
    expect(await keepAiCrawlersAway(db())).toBe(true);
    // Off, then the database fails: still off until it reads again.
    await saveAiCrawlerSetting(db(), { keepAway: false });
    await keepAiCrawlersAway(db(), t0);
    const broken = { prepare: () => { throw new Error('down'); } } as unknown as D1Database;
    expect(await keepAiCrawlersAway(broken, t0 + TTL_MS)).toBe(false);
    resetAiCrawlerCache();
    expect(await keepAiCrawlersAway(broken)).toBe(true);
    err.mockRestore();
  });
});

describe('a hosted site, on (the default)', () => {
  it('robots.txt has the AI training crawler groups', async () => {
    const txt = await robots();
    for (const ua of AI_CRAWLERS) expect(txt, ua).toContain(`User-agent: ${ua}\nDisallow: /\n`);
    expect(txt).not.toMatch(/User-agent: (Googlebot|Bingbot|Applebot|PerplexityBot)\n/);
  });

  it('GPTBot gets a plain 403 that is never cached, before the app; Googlebot, PerplexityBot and people get the page', async () => {
    for (const n of ['GPTBot', 'ClaudeBot', 'CCBot'] as const) {
      const res = await fetchAs('testclub', '/', UA[n]);
      expect(res.status, n).toBe(403);
      expect(res.headers.get('cache-control'), n).toBe('no-store');
      expect(res.headers.get('content-type'), n).toMatch(/^text\/plain/);
    }
    expect((await fetchAs('testclub', '/menus', UA.GPTBot)).status).toBe(403);
    expect(app).not.toHaveBeenCalled();
    for (const n of [...NEVER, 'person'] as const) expect((await fetchAs('testclub', '/', UA[n])).status, n).toBe(200);
  });

  it('a crawler Cloudflare verified as "AI Crawler" is turned away even under another name', async () => {
    expect((await fetchAs('testclub', '/', 'SomeNewTrainer/1.0', { verifiedBotCategory: 'AI Crawler' })).status).toBe(403);
    expect((await fetchAs('testclub', '/', UA.PerplexityBot, { verifiedBotCategory: 'AI Crawler' })).status).toBe(200);
  });

  it('robots.txt itself always answers, so a crawler can read that it should stay away', async () => {
    expect((await fetchAs('testclub', '/robots.txt', UA.GPTBot)).status).toBe(200);
  });

  it('a person’s visit, or a search engine’s, never reads the setting; a crawler reads it once a minute at most', async () => {
    settingReads = 0;
    await fetchAs('testclub', '/', UA.person);
    await fetchAs('testclub', '/', UA.Googlebot);
    await fetchAs('testclub', '/', UA.PerplexityBot);
    expect(settingReads).toBe(0);
    await fetchAs('testclub', '/', UA.GPTBot);
    await fetchAs('testclub', '/menus', UA.ClaudeBot);
    expect(settingReads).toBe(1);
  });
});

describe('a hosted site, switched off', () => {
  beforeEach(async () => {
    await saveAiCrawlerSetting(db(), { keepAway: false });
  });

  it('robots.txt has no AI training crawler groups, and is otherwise the same', async () => {
    const txt = await robots();
    for (const ua of AI_CRAWLERS) expect(txt, ua).not.toContain(`User-agent: ${ua}\n`);
    expect(txt).toMatch(/^User-agent: \*\nAllow: \/\n/);
    expect(txt).toContain('Disallow: /admin');
    expect(txt.trim().split(/\n\s*\n/)).toHaveLength(2);
  });

  it('GPTBot gets the page, and so do Googlebot and PerplexityBot', async () => {
    for (const n of ['GPTBot', 'ClaudeBot', ...NEVER] as const) expect((await fetchAs('testclub', '/', UA[n])).status, n).toBe(200);
  });
});

describe('publiSH’s own site', () => {
  it('robots.txt keeps every training agent off /makers only, never off the whole site', () => {
    const txt = showcaseRobots();
    const groups = txt.trim().split(/\n\s*\n/);
    for (const ua of AI_CRAWLERS) {
      const g = groups.find((x) => x.startsWith(`User-agent: ${ua}\n`));
      expect(g, ua).toBeDefined();
      expect(g!.split('\n'), ua).toContain('Disallow: /makers');
      expect(g!.split('\n'), ua).not.toContain('Disallow: /');
    }
    expect(txt).not.toMatch(/^Disallow: \/$/m);
    expect(txt).not.toMatch(/User-agent: (Googlebot|Bingbot|Applebot|PerplexityBot)\n/);
  });

  it('GPTBot reads publiSH’s own pages, and is turned away from every makers page, whatever the setting says', async () => {
    // A row saying "off" on publiSH's D1 changes nothing: the showcase never reads it.
    await saveAiCrawlerSetting(db(), { keepAway: false });
    for (const p of ['/', '/pricing', '/templates', '/start']) expect((await fetchAs('showcase', p, UA.GPTBot)).status, p).toBe(200);
    const makers = ['/makers', '/makers/join', '/makers/about', '/makers/m/test-pottery', '/makers/collab', '/makers/card', '/makers/credit-photo/12', '/makers/photo/cards/0123456789abcdef01234567/0123456789abcdef01234567.jpg', '/api/makers/collab/photo/3'];
    for (const p of makers) {
      const res = await fetchAs('showcase', p, UA.GPTBot);
      expect(res.status, p).toBe(403);
      expect(res.headers.get('cache-control'), p).toBe('no-store');
    }
    expect((await fetchAs('showcase', '/robots.txt', UA.GPTBot)).status).toBe(200);
    // Search engines, AI search bots and people still get the makers pages.
    for (const n of [...NEVER, 'person'] as const) expect((await fetchAs('showcase', '/makers/join', UA[n])).status, n).toBe(200);
  });

  it('the makers check reads paths the way robots.txt does, and can’t be dodged with case or escapes', () => {
    for (const p of ['/makers', '/makers/', '/makers/m/x', '/Makers/join', '/%6Dakers/join', '/api/makers/collab']) expect(isMakersPath(p), p).toBe(true);
    for (const p of ['/', '/pricing', '/templates', '/maker', '/api/publish/card']) expect(isMakersPath(p), p).toBe(false);
    const req = (p: string, method = 'GET') => new Request(`https://publish.lefthanddev.com${p}`, { method, headers: { 'user-agent': UA.GPTBot } });
    expect(showcaseGate(req('/api/makers/collab', 'POST'))?.status).toBe(403);
  });
});
