// Search phrases in Page settings (2026-12-12): on a live site the admin menu has no Get started, so Page settings is
// the way in. The phrases-only route changes nothing else, keeps Get started's box rules (3, or 10 with SEO tracking;
// phrases beyond the boxes kept), never saves over answers it couldn't read; a Get started tab left open doesn't undo
// phrases saved meanwhile. Made-up sites and phrases only.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let sqlite: DatabaseSync;
/** `beforeWrite`: runs just before the route's UPDATE or INSERT, to stand for another save landing in between. */
const state = vi.hoisted(() => ({ boxes: 3, admin: true, beforeWrite: null as null | (() => void) }));
vi.mock('@/lib/db', async (orig) => ({
  ...(await orig<typeof import('@/lib/db')>()),
  getD1: () => {
    const real = d1(sqlite);
    return {
      ...real,
      prepare: (sql: string) => {
        if (state.beforeWrite && /^\s*(UPDATE|INSERT INTO) site_profile/.test(sql)) {
          const run = state.beforeWrite;
          state.beforeWrite = null;
          run();
        }
        return real.prepare(sql);
      },
    };
  },
}));
vi.mock('@/lib/auth/config', () => ({ auth: async () => (state.admin ? { user: { role: 'admin' } } : null) }));
vi.mock('@/lib/seo-phrase-boxes', async (orig) => ({ ...(await orig<typeof import('@/lib/seo-phrase-boxes')>()), phraseBoxes: async () => state.boxes }));

const sp = await import('@/lib/site-profile');
const phrasesRoute = await import('@/app/api/admin/profile/phrases/route');
const profileRoute = await import('@/app/api/admin/profile/route');
const { phraseSlots, phrasesChanged, phrasesSaveNote, withPhrases } = await import('@/components/site-sections/PageEditor');
const { setSiteKey } = await import('@/lib/site');

const isImage = (u: string) => u.startsWith('/api/images/');
const db = () => d1(sqlite);
const put = (url: string, body: unknown, origin = 'http://localhost') => {
  const text = JSON.stringify(body);
  return new Request(`http://localhost${url}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'content-length': String(Buffer.byteLength(text)), origin }, body: text });
};
const stored = async () => (await sp.getProfile(db(), isImage)).profile;
/** Saves from a dialog that opened on what is stored now, unless `seen` says otherwise. */
const savePhrases = async (phrases: unknown, o: { seen?: unknown; origin?: string } = {}) =>
  phrasesRoute.PUT(put('/api/admin/profile/phrases', { phrases, seen: 'seen' in o ? o.seen : (await stored()).phrases }, o.origin));
const body = async (res: Response) => (await res.json()) as { success: boolean; error?: string; data?: { phrases: string[]; boxes?: number } };
const raw = () => sqlite.prepare('SELECT data FROM site_profile WHERE id = 1').all() as { data: string }[];
const ANSWERS = { ...sp.EMPTY_PROFILE, name: 'Test Candle Co', about: 'Small batches.', area: 'Testville', phone: '555 0100', phrases: ['soy candles testville'] };

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const n of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, n), 'utf8'));
  state.boxes = 3;
  state.admin = true;
  state.beforeWrite = null;
});

describe('the phrases-only route', () => {
  it('saves the phrases and leaves every other answer as it was', async () => {
    await sp.saveProfile(db(), ANSWERS);
    const res = await savePhrases(['soy candles testville', ' wax melts ', 'candle gifts']);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, data: { phrases: ['soy candles testville', 'wax melts', 'candle gifts'], boxes: 3 } });
    const p = await stored();
    expect(p.phrases).toEqual(['soy candles testville', 'wax melts', 'candle gifts']);
    expect({ ...p, phrases: ANSWERS.phrases }).toEqual(await sp.cleanProfile(ANSWERS, isImage, sp.PHRASES_MAX_SEO));
  });

  it('drops empty and repeated phrases, cuts each to PHRASE_MAX, and keeps 3 without SEO tracking', async () => {
    await savePhrases(['', 'Wax Melts', 'wax melts', 'a'.repeat(200), 'fourth', 'fifth']);
    expect((await stored()).phrases).toEqual(['Wax Melts', 'a'.repeat(sp.PHRASE_MAX), 'fourth']);
  });

  it('takes up to 10 with SEO tracking, and keeps phrases saved beyond the boxes shown', async () => {
    state.boxes = 10;
    const ten = Array.from({ length: 12 }, (_, i) => `phrase ${i + 1}`);
    await savePhrases(ten);
    expect((await stored()).phrases).toEqual(ten.slice(0, 10));
    // Without the add-on again: 3 boxes. Changing them never deletes the 7 saved beyond.
    state.boxes = 3;
    await savePhrases(['new one']);
    expect((await stored()).phrases).toEqual(['new one', ...ten.slice(3, 10)]);
  });

  it('starts the answers when there are none yet', async () => {
    await savePhrases(['soy candles testville']);
    expect(await stored()).toEqual({ ...sp.EMPTY_PROFILE, phrases: ['soy candles testville'] });
  });

  it('never saves over answers it can’t read', async () => {
    sqlite.prepare(`INSERT INTO site_profile (id, data) VALUES (1, 'not json')`).run();
    const res = await savePhrases(['wax melts'], { seen: [] });
    expect(res.status).toBe(500);
    expect((await body(res)).error).toMatch(/nothing was saved/);
    expect(raw()).toEqual([{ data: 'not json' }]);
  });

  it('needs both lists, an admin, this site’s own pages, a small body, and a client site', async () => {
    expect((await savePhrases('wax melts')).status).toBe(400);
    expect((await savePhrases(['x'], { seen: 'x' })).status).toBe(400);
    expect((await savePhrases(['x'], { origin: 'https://elsewhere.example' })).status).toBe(403);
    expect((await phrasesRoute.PUT(put('/api/admin/profile/phrases', { phrases: ['x'.repeat(9000)], seen: [] }))).status).toBe(413);
    const noLength = new Request('http://localhost/api/admin/profile/phrases', { method: 'PUT', headers: { 'Content-Type': 'application/json', origin: 'http://localhost' }, body: '{"phrases":[],"seen":[]}' });
    expect((await phrasesRoute.PUT(noLength)).status).toBe(411);
    state.admin = false;
    expect((await savePhrases(['x'])).status).toBe(401);
    state.admin = true;
    setSiteKey('showcase');
    try {
      expect((await savePhrases(['x'])).status).toBe(404);
    } finally {
      setSiteKey(undefined);
    }
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM site_profile').all()).toEqual([{ n: 0 }]);
  });
});

describe('two places saving at once', () => {
  const A = ['soy candles testville', 'hand poured candles', 'candle gifts'];

  it('a dialog opened before another save is refused (409) with the phrases now stored, and nothing changes', async () => {
    await sp.saveProfile(db(), { ...ANSWERS, phrases: A });
    // Tab A opened on A. Tab B saves [a, b, X].
    expect((await savePhrases([A[0], A[1], 'wax melts'], { seen: A })).status).toBe(200);
    // Tab A saves [A2, b, c]: X must not be lost.
    const res = await savePhrases(['beeswax candles', A[1], A[2]], { seen: A });
    expect(res.status).toBe(409);
    expect(await body(res)).toEqual({ success: false, error: expect.stringMatching(/changed somewhere else/), data: { phrases: [A[0], A[1], 'wax melts'] } });
    expect((await stored()).phrases).toEqual([A[0], A[1], 'wax melts']);
    // Starting again from what it was shown, it saves.
    expect((await savePhrases(['beeswax candles', A[1], 'wax melts'], { seen: [A[0], A[1], 'wax melts'] })).status).toBe(200);
    expect((await stored()).phrases).toEqual(['beeswax candles', A[1], 'wax melts']);
  });

  it('a dialog that saw phrases, when none are stored, is refused too', async () => {
    const res = await savePhrases(['x'], { seen: ['was here'] });
    expect(res.status).toBe(409);
    expect((await body(res)).data).toEqual({ phrases: [] });
    expect(raw()).toEqual([]);
  });

  it('writes the phrases alone: another answer saved between the read and the write is kept', async () => {
    await sp.saveProfile(db(), ANSWERS);
    state.beforeWrite = () => void sp.saveProfile(db(), { ...ANSWERS, about: 'Saved in Get started meanwhile.' });
    expect((await savePhrases(['wax melts'])).status).toBe(200);
    const p = await stored();
    expect([p.about, p.phrases]).toEqual(['Saved in Get started meanwhile.', ['wax melts']]);
  });

  it('phrases changed between the read and the write: refused, and those phrases kept', async () => {
    await sp.saveProfile(db(), ANSWERS);
    state.beforeWrite = () => void sp.saveProfile(db(), { ...ANSWERS, phrases: ['saved meanwhile'] });
    const res = await savePhrases(['wax melts']);
    expect(res.status).toBe(409);
    expect((await body(res)).data).toEqual({ phrases: ['saved meanwhile'] });
    expect((await stored()).phrases).toEqual(['saved meanwhile']);
  });

  it('answers made between the read and the insert (first save on a new site): refused, never overwritten', async () => {
    state.beforeWrite = () => void sp.saveProfile(db(), { ...ANSWERS, phrases: ['from get started'] });
    const res = await savePhrases(['wax melts'], { seen: [] });
    expect(res.status).toBe(409);
    expect((await stored()).name).toBe('Test Candle Co');
    expect((await stored()).phrases).toEqual(['from get started']);
  });

  it('answers that turn unreadable between the read and the write are left as they are', async () => {
    await sp.saveProfile(db(), ANSWERS);
    state.beforeWrite = () => void sqlite.prepare(`UPDATE site_profile SET data = 'not json' WHERE id = 1`).run();
    expect((await savePhrases(['wax melts'])).status).toBe(409);
    expect(raw()).toEqual([{ data: 'not json' }]);
  });
});

describe('a Get started tab left open', () => {
  it('doesn’t undo phrases saved in Page settings meanwhile, but saves the ones it changed', async () => {
    await sp.saveProfile(db(), ANSWERS);
    const seen = { phone: ANSWERS.phone, email: '', address: '', hours: [], phrases: ANSWERS.phrases };
    await savePhrases(['from page settings']);
    // The tab saves another answer, its phrases as it loaded them.
    await profileRoute.PUT(put('/api/admin/profile', { profile: { ...ANSWERS, about: 'New words.' }, seen }));
    expect((await stored()).phrases).toEqual(['from page settings']);
    expect((await stored()).about).toBe('New words.');
    // The tab changes the phrases itself: they are saved.
    await profileRoute.PUT(put('/api/admin/profile', { profile: { ...ANSWERS, phrases: ['typed in get started'] }, seen }));
    expect((await stored()).phrases).toEqual(['typed in get started']);
  });

  it('an older tab, which sends no phrases in what it saw, saves its own as before', async () => {
    await sp.saveProfile(db(), ANSWERS);
    await savePhrases(['from page settings']);
    await profileRoute.PUT(put('/api/admin/profile', { profile: { ...ANSWERS }, seen: { phone: ANSWERS.phone } }));
    expect((await stored()).phrases).toEqual(ANSWERS.phrases);
  });

  it('Get started now sends the phrases it saw', () => {
    expect(readFileSync('components/admin-ui/GetStarted.tsx', 'utf8')).toMatch(/const pickFacts = \(x: SiteProfile\) => \(\{[^\n]*phrases: x\.phrases \}\)/);
  });
});

describe('the Page settings boxes', () => {
  it('always shows the boxes, saved phrases first', () => {
    expect(phraseSlots({ list: ['a', 'b'], boxes: 3 })).toEqual(['a', 'b', '']);
    expect(phraseSlots({ list: Array.from({ length: 5 }, (_, i) => `p${i}`), boxes: 3 })).toEqual(['p0', 'p1', 'p2']);
    expect(phraseSlots({ list: [], boxes: 10 })).toHaveLength(10);
    expect(phraseSlots(undefined)).toEqual([]);
  });

  it('saves only when the boxes say something new (spaces and empty boxes don’t count)', () => {
    const saved = { list: ['a', 'b', 'c', 'beyond'], boxes: 3 };
    expect(phrasesChanged(saved, ['a', ' b ', 'c'])).toBe(false);
    expect(phrasesChanged({ list: ['a'], boxes: 3 }, ['a', '', ''])).toBe(false);
    expect(phrasesChanged(saved, ['a', 'b', 'd'])).toBe(true);
    expect(phrasesChanged(saved, ['a', 'b', ''])).toBe(true);
  });

  it('warns, instead of closing, when the server took fewer boxes than were shown and more were typed', () => {
    const ten = Array.from({ length: 10 }, (_, i) => `p${i}`);
    expect(phrasesSaveNote(ten, 10, 3)).toBe('Page settings saved, but only 3 search phrases could be saved right now. The others were left out.');
    // Room for everything typed, or as many boxes as shown: nothing to say.
    expect(phrasesSaveNote(['a', 'b', '', '', ''], 10, 3)).toBeNull();
    expect(phrasesSaveNote(ten, 10, 10)).toBeNull();
    expect(phrasesSaveNote(['a', 'b', 'c'], 3, 10)).toBeNull();
  });

  it('after a save, Home’s Checks get only the shown phrases (the rest stay stored), like the editor page gives them', () => {
    const info = { key: 'home', name: 'Home', path: '/', custom: false, description: '', shareable: true, shareImage: '', inHeader: false, noindex: false, origin: 'https://testclub.example', business: { profile: null, search: { area: 'Testville', phrases: ['old'] } } };
    const next = withPhrases(info, { list: ['a', 'b', 'c', 'kept beyond'], boxes: 3 });
    expect(next.phrases).toEqual({ list: ['a', 'b', 'c', 'kept beyond'], boxes: 3 });
    expect(next.business?.search?.phrases).toEqual(['a', 'b', 'c']);
    // A page other than Home has no Checks business part to update.
    expect(withPhrases({ ...info, key: 'about', business: undefined }, { list: ['a'], boxes: 3 }).business).toBeUndefined();
  });

  it('the route says how many boxes it used', async () => {
    state.boxes = 10;
    expect((await body(await savePhrases(['a']))).data?.boxes).toBe(10);
  });

  it('the editor passes them on every client site whose answers were read, never on publiSH’s own', () => {
    const src = readFileSync('app/(admin)/admin/pages/[key]/page.tsx', 'utf8');
    expect(src).toContain('...(site().showcase || answers.failed ? {} : { phrases: { list: answers.profile.phrases, boxes } })');
    expect(src).toMatch(/phraseBoxes\(\),\n\s*\]\);/);
  });
});
