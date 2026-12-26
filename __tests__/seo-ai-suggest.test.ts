// SEO gaps item 3 (owner, 2026-12-12): Suggest for a page's search description. The AI drafts from the page's
// published words, the site's name and the Get started town and phrases; it never saves, is held to 160
// characters on the server, follows Ask AI's on/off switch and credits, and is refused on publiSH's showcase.
// Made-up sites only.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { role: 'admin' } }) }));

const { pageWords, fitDescription, writeSearchDescription, WORDS_MAX } = await import('@/lib/ai/search-description');
const { AiError } = await import('@/lib/ai/client');
const { getCredits } = await import('@/lib/ai/credits');
const { SECTION_DEFS } = await import('@/components/site-sections/defs');
const { newSection } = await import('@/lib/builder/ops');
const { SITES } = await import('@/lib/sites');
const { setSiteKey } = await import('@/lib/site');
const store = await import('@/lib/builder/store');
const { saveProfile, cleanProfile } = await import('@/lib/site-profile');
const { showcaseGate } = await import('@/lib/showcase');
const route = await import('@/app/api/admin/ai/description/route');

import type { PageDoc, Section } from '@/lib/builder/types';

/** What a browser sends with a JSON body: its type, its size (the AI routes refuse a body without one) and the origin. */
const jsonHeaders = (body: unknown) => ({
  'Content-Type': 'application/json',
  'Content-Length': String(new TextEncoder().encode(JSON.stringify(body)).length),
  origin: 'http://localhost',
});

const site = SITES as unknown as Record<string, { aiCredits?: number }>;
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

const db = () => d1(sqlite);
const sec = (type: string, content: Record<string, unknown>): Section => {
  const s = newSection(SECTION_DEFS[type]);
  Object.assign(s.content, content);
  return s;
};
const page = (...sections: Section[]): PageDoc => ({ version: 1, sections });
const modelSays = (answer: unknown) => vi.fn(async (...args: unknown[]) => (void args, new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }] }), { status: 200 })));
const sentTo = (f: ReturnType<typeof modelSays>) => JSON.parse(String((f.mock.calls[0][1] as RequestInit).body)) as { zdr: boolean; messages: { role: string; content: string }[] };

describe('the page’s words', () => {
  it('are what visitors read: headings, paragraphs and list items of shown sections, without marks', () => {
    const doc = page(
      sec('hero', { title: 'Soy candles, ==poured by hand==', text: 'Small batches in Chico.', primary: { label: 'Shop now', href: '/menus' } }),
      sec('faq', { title: 'Questions', items: [{ q: 'Do you ship?', a: 'Yes, across the US.' }] }),
      { ...sec('text', { title: 'Secret', body: 'Never shown' }), hidden: true }
    );
    const w = pageWords(doc, SECTION_DEFS);
    expect(w).toContain('Soy candles, poured by hand');
    expect(w).toContain('Small batches in Chico.');
    expect(w).toContain('Do you ship?');
    expect(w).toContain('Yes, across the US.');
    expect(w).not.toContain('Secret');
    expect(w).not.toContain('Shop now');
    expect(w).not.toContain('==');
    expect(pageWords(page(sec('text', { title: 'x', body: 'y '.repeat(5000) })), SECTION_DEFS).length).toBeLessThanOrEqual(WORDS_MAX);
  });
});

describe('the draft is held to 160 characters', () => {
  it('cuts at a sentence end, else a word, never past 160 and with no “…”', () => {
    expect(fitDescription('  Soy candles from Chico.  ')).toBe('Soy candles from Chico.');
    expect(fitDescription('“Quoted.”')).toBe('Quoted.');
    const two = `${'Hand poured soy candles in small batches, made in Chico with cotton wicks and essential oils. '}${'Classes on Saturdays for beginners and groups who want to try it themselves at home.'}`;
    expect(two.length).toBeGreaterThan(160);
    expect(fitDescription(two)).toBe('Hand poured soy candles in small batches, made in Chico with cotton wicks and essential oils.');
    const run = 'candles '.repeat(40);
    const cut = fitDescription(run);
    expect(cut.length).toBeLessThanOrEqual(160);
    expect(cut.endsWith('candles')).toBe(true);
    expect(fitDescription('x'.repeat(160))).toHaveLength(160);
    expect(fitDescription('x'.repeat(300))).toHaveLength(160);
    expect(fitDescription('x'.repeat(300))).not.toContain('…');
    // A space just past the limit is not let in.
    expect(fitDescription(`${'a'.repeat(161)} b`).length).toBeLessThanOrEqual(160);
    expect(fitDescription(`${'a'.repeat(159)} bb`)).toBe('a'.repeat(159));
  });
});

describe('writing the suggestion', () => {
  const env = { AI_API_KEY: 'test-key', AI_BASE_URL: 'https://ai.example/v1' };
  const req = { siteName: 'Test Candle Co', pageTitle: '', words: 'Soy candles poured by hand.', area: 'Chico, CA', phrases: ['soy candles Chico'] };

  it('asks with zero data retention, and sends the words, the town and the phrases', async () => {
    const f = modelSays({ description: 'Soy candles poured by hand in Chico.' });
    expect(await writeSearchDescription(req, { env, fetchImpl: f as unknown as typeof fetch })).toBe('Soy candles poured by hand in Chico.');
    const body = sentTo(f);
    expect(body.zdr).toBe(true);
    const user = JSON.parse(body.messages[1].content) as Record<string, unknown>;
    expect(user).toMatchObject({ site: 'Test Candle Co', town: 'Chico, CA', searchPhrases: ['soy candles Chico'], pageWords: 'Soy candles poured by hand.' });
  });

  it('cuts a long answer, refuses an empty one, and asks nothing of a page with no words', async () => {
    const long = await writeSearchDescription(req, { env, fetchImpl: modelSays({ description: 'Soy candles. '.repeat(30) }) as unknown as typeof fetch });
    expect(long.length).toBeLessThanOrEqual(160);
    await expect(writeSearchDescription(req, { env, fetchImpl: modelSays({ description: '' }) as unknown as typeof fetch })).rejects.toBeInstanceOf(AiError);
    const f = modelSays({ description: 'x' });
    await expect(writeSearchDescription({ ...req, words: ' ', pageTitle: '' }, { env, fetchImpl: f as unknown as typeof fetch })).rejects.toBeInstanceOf(AiError);
    expect(f).not.toHaveBeenCalled();
  });
});

describe('the Suggest endpoint', () => {
  const post = (body: unknown) =>
    route.POST(new Request('http://localhost/api/admin/ai/description', { method: 'POST', headers: jsonHeaders(body), body: JSON.stringify(body) }));
  const homeDoc = page(sec('hero', { title: 'Soy candles, poured by hand', text: 'Small batches.' }));
  const on = async () => {
    site.testcandles.aiCredits = 2;
    vi.stubEnv('AI_API_KEY', 'test-key');
    await store.publishDoc(db(), 'home', homeDoc);
    await store.setPageShare(db(), 'home', { description: 'What was saved before.', shareImage: '' });
  };

  it('never reaches the model when Ask AI is off, or not set up', async () => {
    const f = modelSays({ description: 'x' });
    vi.stubGlobal('fetch', f);
    expect((await post({ key: 'home' })).status).toBe(403);
    // The key is there but the plan has no Ask AI: still off, and it says so.
    vi.stubEnv('AI_API_KEY', 'test-key');
    const off = await post({ key: 'home' });
    expect(off.status).toBe(403);
    expect(((await off.json()) as { error: string }).error).toMatch(/not switched on/);
    site.testcandles.aiCredits = 2;
    vi.stubEnv('AI_API_KEY', '');
    expect((await post({ key: 'home' })).status).toBe(403);
    expect(f).not.toHaveBeenCalled();
  });

  it('answers with a draft from the published page, spends one credit, and saves nothing', async () => {
    await on();
    await saveProfile(db(), cleanProfile({ area: 'Chico, CA', phrases: ['soy candles Chico'] }, () => false));
    const f = modelSays({ description: `Soy candles poured by hand in Chico. ${'More words. '.repeat(20)}` });
    vi.stubGlobal('fetch', f);
    const res = await post({ key: 'home', current: '' });
    expect(res.status).toBe(200);
    const data = ((await res.json()) as { data: { description: string; credits: { used: number; left: number } } }).data;
    expect(data.description.length).toBeLessThanOrEqual(160);
    expect(data.description.startsWith('Soy candles poured by hand in Chico.')).toBe(true);
    expect(data.credits).toMatchObject({ used: 1, left: 1 });
    expect((await getCredits(db())).used).toBe(1);
    const user = JSON.parse(sentTo(f).messages[1].content) as { pageWords: string; town: string; searchPhrases: string[]; page: string };
    expect(user.pageWords).toContain('Soy candles, poured by hand');
    expect(user).toMatchObject({ town: 'Chico, CA', searchPhrases: ['soy candles Chico'], page: '' });
    // Only a draft: the saved description is untouched.
    expect((await store.getPageShare(db(), 'home')).description).toBe('What was saved before.');
  });

  it('reads the published words, not the draft', async () => {
    await on();
    await store.saveDraft(db(), 'home', page(sec('hero', { title: 'Unpublished idea', text: '' })));
    const f = modelSays({ description: 'Soy candles.' });
    vi.stubGlobal('fetch', f);
    expect((await post({ key: 'home' })).status).toBe(200);
    const words = (JSON.parse(sentTo(f).messages[1].content) as { pageWords: string }).pageWords;
    expect(words).toContain('Soy candles, poured by hand');
    expect(words).not.toContain('Unpublished idea');
  });

  it('spends nothing when the model fails, and refuses unknown or unpublished pages', async () => {
    await on();
    vi.stubGlobal('fetch', modelSays({ nothing: true }));
    expect((await post({ key: 'home' })).status).toBe(422);
    expect((await getCredits(db())).used).toBe(0);
    expect((await post({ key: 'piece' })).status).toBe(404);
    expect((await post({ key: 'c-nosuchpage' })).status).toBe(404);
    sqlite.exec(`INSERT INTO site_pages (key, slug, title, draft) VALUES ('c-ffffff', 'gift-guide', 'Gift guide', '{"version":1,"sections":[]}')`);
    expect((await post({ key: 'c-ffffff', title: 'Gift guide' })).status).toBe(409);
  });

  it('stops when the month’s credits are used up', async () => {
    await on();
    site.testcandles.aiCredits = 1;
    vi.stubGlobal('fetch', modelSays({ description: 'Soy candles.' }));
    expect((await post({ key: 'home' })).status).toBe(200);
    expect((await post({ key: 'home' })).status).toBe(402);
  });

  it('is refused on publiSH’s own showcase Worker', () => {
    const res = showcaseGate(new Request('https://publish.lefthanddev.com/api/admin/ai/description', { method: 'POST' }));
    expect(res?.status).toBe(405);
  });
});
