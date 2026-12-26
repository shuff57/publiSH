import { readFileSync, readdirSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openMemoryDb, d1, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let sqlite: DatabaseSync;
let admin = true;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => admin ? { user: { role: 'admin' } } : null }));

const { POST } = await import('@/app/api/admin/ai/grammar/route');
const { fixGrammar } = await import('@/lib/ai/grammar');
const { SITES } = await import('@/lib/sites');
const { setSiteKey } = await import('@/lib/site');
const site = (SITES as unknown as Record<string, { aiCredits?: number }>).testcandles;
const env = { AI_API_KEY: 'fixture-key', AI_BASE_URL: 'https://ai.example/v1' };

const model = (answer: unknown) => vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () =>
  Response.json({ choices: [{ message: { content: JSON.stringify(answer) } }] }),
);
const request = (field: string, text: string, origin = 'http://localhost') =>
  POST(new Request('http://localhost/api/admin/ai/grammar', {
    method: 'POST', headers: { origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ field, text }),
  }));

beforeEach(() => {
  admin = true;
  sqlite = openMemoryDb();
  for (const file of readdirSync('migrations').filter((name) => name.endsWith('.sql')).sort()) sqlite.exec(readFileSync(`migrations/${file}`, 'utf8'));
  setSiteKey('testcandles');
  site.aiCredits = 2;
  vi.stubEnv('AI_API_KEY', env.AI_API_KEY);
});
afterEach(() => {
  site.aiCredits = 0;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('Fix grammar', () => {
  it('sends only the description through the existing AI privacy settings and returns editable text', async () => {
    const input = 'It hold 12 pieces. See [our shop](/menus) or call {phone}.';
    const output = 'It holds 12 pieces. See [our shop](/menus) or call {phone}.';
    const provider = model({ text: output });
    vi.stubGlobal('fetch', provider);
    const res = await request('product', input);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ data: { text: output, credits: { left: 1 } } });
    const call = JSON.parse(String(provider.mock.calls[0][1].body));
    expect(call.zdr).toBe(true);
    expect(JSON.parse(call.messages[1].content)).toEqual({ description: input });
  });

  it('rejects changes to numbers, fact placeholders or link destinations', async () => {
    const input = 'It hold 12 pieces. See [our shop](/menus) or call {{phone}}.';
    for (const [from, to] of [['12', '13'], ['/menus', '/other'], ['{{phone}}', '{phone}']]) {
      await expect(fixGrammar(input, 'product', { env, fetchImpl: model({ text: input.replace(from, to) }) as unknown as typeof fetch }))
        .rejects.toThrow(/changed a number, link or placeholder/);
    }
  });

  it('rejects invalid or unauthorized use before calling the provider', async () => {
    const provider = model({ text: 'A description.' });
    vi.stubGlobal('fetch', provider);
    expect((await request('search', 'x'.repeat(201))).status).toBe(400);
    expect((await request('constructor', 'Some text.')).status).toBe(400);
    expect((await request('share', 'Some text.', 'https://elsewhere.example')).status).toBe(403);
    admin = false;
    expect((await request('product', 'Some text.')).status).toBe(401);
    admin = true;
    site.aiCredits = 0;
    expect((await request('product', 'Some text.')).status).toBe(403);
    expect(provider).not.toHaveBeenCalled();
  });

  it('returns unusable corrections without spending credits', async () => {
    const provider = model({ text: '' });
    vi.stubGlobal('fetch', provider);
    expect((await request('share', 'One description.')).status).toBe(422);
    expect(sqlite.prepare('SELECT used FROM ai_usage').all()[0]).toMatchObject({ used: 0 });
  });
});
