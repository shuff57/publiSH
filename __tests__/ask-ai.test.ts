// Ask AI (lib/ai/): the model's answer is checked like any draft before it reaches the editor, credits
// are counted by size only when an answer is used, sites without the plan never reach the model, and
// publiSH's public sandbox is limited per visitor and per day.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import { SECTION_DEFS } from '@/components/site-sections/defs';
import { templateDoc } from '@/components/site-sections/templates';
import { newSection } from '@/lib/builder/ops';
import type { PageDoc } from '@/lib/builder/types';

let sqlite: DatabaseSync;
let session: { user: { role: string } } | null = { user: { role: 'admin' } };
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));

const { checkAnswer, editPage, PAGE_COST, sectionCatalog } = await import('@/lib/ai/page-edit');
const { askJson, AiError } = await import('@/lib/ai/client');
const { getCredits, spendCredits } = await import('@/lib/ai/credits');
const { SITES } = await import('@/lib/sites');
const { setSiteKey } = await import('@/lib/site');
const adminPage = await import('@/app/api/admin/ai/page/route');
const sandbox = await import('@/app/api/sandbox/ai/route');

/** What a browser sends with a JSON body: its type, its size (the AI routes refuse a body without one) and the origin. */
const jsonHeaders = (body: unknown) => ({
  'Content-Type': 'application/json',
  'Content-Length': String(new TextEncoder().encode(JSON.stringify(body)).length),
  origin: 'http://localhost',
});

const env = { AI_API_KEY: 'test-key', AI_BASE_URL: 'https://ai.example/v1' };
const page = (): PageDoc => {
  const { look: _l, ...doc } = templateDoc('bakery', 'Rise');
  void _l;
  return doc;
};
const modelSays = (answer: unknown) =>
  vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }] }), { status: 200 }));

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  session = { user: { role: 'admin' } };
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  globalThis.__SITE_KEY__ = undefined;
});

describe('checking the AI’s answer', () => {
  it('a whole-page change comes back as a checked draft', () => {
    const doc = page();
    const sections = doc.sections.map((s, i) => (i === 0 ? { ...s, content: { ...s.content, title: 'Rise Bakery' } } : s));
    const out = checkAnswer({ sections, summary: 'Renamed the heading.' }, { doc, instruction: 'x' }, SECTION_DEFS);
    expect(out.doc.sections[0].content.title).toBe('Rise Bakery');
    expect(out.summary).toBe('Renamed the heading.');
  });

  it('for one section, nothing else may change', () => {
    const doc = page();
    const target = doc.sections[1].id;
    const sections = doc.sections.map((s) => ({ ...s, content: { ...s.content, title: 'Changed' } }));
    const out = checkAnswer({ sections }, { doc, instruction: 'x', sectionId: target }, SECTION_DEFS);
    out.doc.sections.forEach((s, i) => expect(s.content.title, s.id).toBe(s.id === target ? 'Changed' : doc.sections[i].content.title));
  });

  it('keeps the board drawing when Ask AI rewrites the board’s words', async () => {
    const board = newSection(SECTION_DEFS.movableBoard);
    board.content.drawing = '[[[25,50],[40,65]]]';
    const fetchImpl = modelSays({ sections: [{ ...board, content: { ...board.content, title: 'A new board title', drawing: 'changed' } }] });
    const result = await editPage({ doc: { version: 1, sections: [board] }, instruction: 'Change the title' }, SECTION_DEFS, { env, fetchImpl });
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    const request = JSON.parse(String(init.body));
    const sent = JSON.parse(request.messages[1].content);
    expect(sent.page.sections[0].content).not.toHaveProperty('drawing');
    expect(sent.catalog.find((section: { type: string }) => section.type === 'movableBoard').fields).not.toContainEqual(expect.objectContaining({ key: 'drawing' }));
    expect(result.doc.sections[0].content).toMatchObject({ title: 'A new board title', drawing: board.content.drawing });
  });

  it('refuses photos that are not already on the page, and links that are not safe', () => {
    const doc = page();
    const bad = doc.sections.map((s, i) => (i === 0 ? { ...s, content: { ...s.content, image: 'https://evil.example/x.jpg' } } : s));
    expect(() => checkAnswer({ sections: bad }, { doc, instruction: 'x' }, SECTION_DEFS)).toThrow(/did not fit/);
    const js = doc.sections.map((s, i) => (i === 0 ? { ...s, content: { ...s.content, primary: { label: 'Go', href: 'javascript:alert(1)' } } } : s));
    expect(() => checkAnswer({ sections: js }, { doc, instruction: 'x' }, SECTION_DEFS)).toThrow(/did not fit/);
    expect(() => checkAnswer({ summary: 'nothing' }, { doc, instruction: 'x' }, SECTION_DEFS)).toThrow(/did not send a page/);
  });

  it('sections that show shop data or the page’s own part are kept, not rewritten', () => {
    const { look: _l, ...doc } = templateDoc('kiln', 'Kiln & Co');
    void _l;
    const menu = doc.sections.find((s) => s.type === 'menuCard')!;
    const answer = { sections: doc.sections.filter((s) => s.type !== 'menuCard') };
    const out = checkAnswer(answer, { doc, instruction: 'x' }, SECTION_DEFS);
    expect(out.doc.sections.some((s) => s.id === menu.id)).toBe(true);
    expect(sectionCatalog(SECTION_DEFS).some((c) => c.type === 'menuCard' || c.type === 'core')).toBe(false);
  });

  it('asks the provider for JSON with the configured model and key', async () => {
    const fetchImpl = modelSays({ sections: page().sections, summary: 'ok' });
    await editPage({ doc: page(), instruction: 'Make it warmer' }, SECTION_DEFS, { env: { ...env, AI_MODEL: 'deepseek-v4.1-flash' }, fetchImpl });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://ai.example/v1/chat/completions');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer test-key');
    const body = JSON.parse(String(init.body));
    expect(body.model).toBe('deepseek-v4.1-flash');
    expect(body.response_format).toEqual({ type: 'json_object' });
  });

  it('asks for zero data retention on every request', async () => {
    const fetchImpl = modelSays({ sections: page().sections, summary: 'ok' });
    await editPage({ doc: page(), instruction: 'Make it warmer' }, SECTION_DEFS, { env, fetchImpl });
    await askJson([{ role: 'user', content: 'Write about testcandles' }], { env, fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    for (const [, init] of fetchImpl.mock.calls as unknown as [string, RequestInit][]) expect(JSON.parse(String(init.body)).zdr).toBe(true);
  });

  it('no zero-data-retention route free: says busy and never sends it again without the setting', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: { message: 'no eligible ZDR route serves this request', type: 'service_unavailable', param: null, code: 'zdr_capacity_unavailable' } }), { status: 503 }));
    const err = await askJson([{ role: 'user', content: 'hi' }], { env, fetchImpl }).catch((e) => e);
    expect(err).toBeInstanceOf(AiError);
    expect(err.message).toBe('Ask AI is busy, try again in a minute.');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('the provider refusing the setting reads as not set up; other errors stay as they were', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const says = (status: number, code: string | null) => vi.fn(async () => new Response(JSON.stringify({ error: { message: 'x', type: 'invalid_request_error', param: 'zdr', code } }), { status }));
    await expect(askJson([{ role: 'user', content: 'hi' }], { env, fetchImpl: says(400, 'invalid_zdr') })).rejects.toThrow('Ask AI is not set up on this site yet.');
    await expect(askJson([{ role: 'user', content: 'hi' }], { env, fetchImpl: says(503, null) })).rejects.toThrow('The AI could not answer. Try again.');
    await expect(askJson([{ role: 'user', content: 'hi' }], { env, fetchImpl: says(429, 'rate_limited') })).rejects.toThrow(/busy right now/);
    await expect(askJson([{ role: 'user', content: 'hi' }], { env, fetchImpl: vi.fn(async () => new Response('Bad gateway', { status: 503 })) })).rejects.toThrow('The AI could not answer. Try again.');
  });

  it('without a key it says Ask AI is not set up', async () => {
    await expect(editPage({ doc: page(), instruction: 'Make it warmer' }, SECTION_DEFS, { env: {} })).rejects.toThrow(/not set up/);
  });
});

describe('credits', () => {
  it('a section costs 1 and a whole page 3', () => {
    expect(PAGE_COST).toEqual({ section: 1, page: 3 });
  });

  it('counts per month against the site’s plan', async () => {
    const db = d1(sqlite);
    (SITES['4u3d'] as { aiCredits?: number }).aiCredits = 10;
    try {
      expect(await getCredits(db, new Date('2026-12-05'))).toEqual({ limit: 10, used: 0, left: 10 });
      await spendCredits(db, 3, new Date('2026-12-05'));
      await spendCredits(db, 1, new Date('2026-12-20'));
      expect(await getCredits(db, new Date('2026-12-31'))).toEqual({ limit: 10, used: 4, left: 6 });
      expect((await getCredits(db, new Date('2027-01-01'))).used).toBe(0);
    } finally {
      (SITES['4u3d'] as { aiCredits?: number }).aiCredits = 0;
    }
  });

  it('4U3D has Ask AI off for now (decided 2026-12-05)', () => {
    expect(SITES['4u3d'].aiCredits).toBe(0);
  });
});

describe('the admin endpoint', () => {
  const post = (body: unknown) =>
    adminPage.POST(new Request('http://localhost/api/admin/ai/page', { method: 'POST', headers: jsonHeaders(body), body: JSON.stringify(body) }));

  it('a site without the plan never reaches the model', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const res = await post({ doc: page(), instruction: 'Make it warmer' });
    expect(res.status).toBe(403);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('with the plan: spends credits by size only when the answer is used', async () => {
    (SITES['4u3d'] as { aiCredits?: number }).aiCredits = 4;
    vi.stubEnv('AI_API_KEY', 'test-key');
    try {
      vi.stubGlobal('fetch', modelSays({ sections: page().sections, summary: 'ok' }));
      const whole = await post({ doc: page(), instruction: 'Make it warmer' });
      expect(whole.status).toBe(200);
      expect(((await whole.json()) as { data: { credits: unknown } }).data.credits).toMatchObject({ used: 3, left: 1 });
      // Not enough for another whole page, enough for one section.
      expect((await post({ doc: page(), instruction: 'again' })).status).toBe(402);
      vi.stubGlobal('fetch', modelSays({ summary: 'no page' }));
      expect((await post({ doc: page(), instruction: 'broken', sectionId: page().sections[0].id })).status).toBe(422);
      expect((await getCredits(d1(sqlite))).used).toBe(3);
      session = null;
      expect((await post({ doc: page(), instruction: 'x' })).status).toBe(401);
    } finally {
      (SITES['4u3d'] as { aiCredits?: number }).aiCredits = 0;
    }
  });
});

describe('the sandbox endpoint', () => {
  const post = (body: unknown, ip = '203.0.113.7') =>
    sandbox.POST(new Request('https://publish.lefthanddev.com/api/sandbox/ai', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify(body) }));

  it('is a 404 on a real site', async () => {
    setSiteKey('4u3d');
    expect((await post({ doc: page(), instruction: 'x' })).status).toBe(404);
  });

  it('three a day per visitor', async () => {
    setSiteKey('showcase');
    vi.stubEnv('AI_API_KEY', 'test-key');
    vi.stubGlobal('fetch', modelSays({ sections: page().sections, summary: 'ok' }));
    for (let i = 0; i < 3; i++) expect((await post({ doc: page(), instruction: 'Make it warmer' })).status).toBe(200);
    const fourth = await post({ doc: page(), instruction: 'Make it warmer' });
    expect(fourth.status).toBe(429);
    expect(((await fourth.json()) as { error: string }).error).toMatch(/3 AI edits for today/);
    expect((await post({ doc: page(), instruction: 'Make it warmer' }, '198.51.100.9')).status).toBe(200);
  });

  it('only the templates’ own photos', async () => {
    setSiteKey('showcase');
    const doc = page();
    doc.sections[0] = { ...doc.sections[0], content: { ...doc.sections[0].content, image: '/api/images/x.webp' } };
    expect((await post({ doc, instruction: 'x' })).status).toBe(400);
  });
});
