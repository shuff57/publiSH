// Ask AI (lib/ai/): the model's answer is checked like any draft before it reaches the editor, credits
// are counted by size only when an answer is used, sites without the plan never reach the model, and
// publiSH's public sandbox is limited per visitor and per day.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import { SECTION_DEFS } from '@/components/site-sections/defs';
import { templateDoc } from '@/components/site-sections/templates';
import type { PageDoc } from '@/lib/builder/types';

let sqlite: DatabaseSync;
let session: { user: { role: string } } | null = { user: { role: 'admin' } };
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));

const { checkAnswer, editPage, PAGE_COST, sectionCatalog } = await import('@/lib/ai/page-edit');
const { getCredits, spendCredits } = await import('@/lib/ai/credits');
const { SITES } = await import('@/lib/sites');
const { setSiteKey } = await import('@/lib/site');
const adminPage = await import('@/app/api/admin/ai/page/route');
const sandbox = await import('@/app/api/sandbox/ai/route');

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
    (SITES['3d4u'] as { aiCredits?: number }).aiCredits = 10;
    try {
      expect(await getCredits(db, new Date('2026-12-05'))).toEqual({ limit: 10, used: 0, left: 10 });
      await spendCredits(db, 3, new Date('2026-12-05'));
      await spendCredits(db, 1, new Date('2026-12-20'));
      expect(await getCredits(db, new Date('2026-12-31'))).toEqual({ limit: 10, used: 4, left: 6 });
      expect((await getCredits(db, new Date('2027-01-01'))).used).toBe(0);
    } finally {
      (SITES['3d4u'] as { aiCredits?: number }).aiCredits = 0;
    }
  });

  it('4U3D has Ask AI off for now (decided 2026-12-05)', () => {
    expect(SITES['3d4u'].aiCredits).toBe(0);
  });
});

describe('the admin endpoint', () => {
  const post = (body: unknown) =>
    adminPage.POST(new Request('http://localhost/api/admin/ai/page', { method: 'POST', headers: { 'Content-Type': 'application/json', origin: 'http://localhost' }, body: JSON.stringify(body) }));

  it('a site without the plan never reaches the model', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const res = await post({ doc: page(), instruction: 'Make it warmer' });
    expect(res.status).toBe(403);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('with the plan: spends credits by size only when the answer is used', async () => {
    (SITES['3d4u'] as { aiCredits?: number }).aiCredits = 4;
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
      (SITES['3d4u'] as { aiCredits?: number }).aiCredits = 0;
    }
  });
});

describe('the sandbox endpoint', () => {
  const post = (body: unknown, ip = '203.0.113.7') =>
    sandbox.POST(new Request('https://publish.lefthanddev.com/api/sandbox/ai', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify(body) }));

  it('is a 404 on a real site', async () => {
    setSiteKey('3d4u');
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
