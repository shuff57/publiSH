// The "SEO tracking" add-on (owner, 2026-12-12; docs/research/seo-gaps-spec.md section 5): its price and terms, the
// board's tick (switched both ways here; the real flag: __tests__/seo-on-sale.test.tsx) and competitor field, the signed route the monthly job sends results to, and Get started's
// phrases (3 for everyone, 10 with the add-on, and none ever lost when the add-on is off or publiSH doesn't answer).
// Every site, domain and key here is made up.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { role: 'admin' } }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh() {}, push() {} }), redirect: () => undefined, notFound: () => undefined }));
const flags = vi.hoisted(() => ({ addons: [] as string[], calls: 0, fail: false }));
vi.mock('@/lib/marketing-todo', async (orig) => ({
  ...(await orig<typeof import('@/lib/marketing-todo')>()),
  ownFlags: async () => {
    flags.calls++;
    if (flags.fail) throw new Error('publiSH did not answer');
    return { addons: flags.addons, boardReportOff: false };
  },
}));

const { ADD_ONS, ADD_ON_READY } = await import('@/lib/hosting-plans');
const { HOSTING_TERMS } = await import('@/lib/hosting-terms');
const mk = await import('@/lib/marketing');
const seo = await import('@/lib/seo-tracking');
const boxes = await import('@/lib/seo-phrase-boxes');
const sp = await import('@/lib/site-profile');
const { setSiteKey } = await import('@/lib/site');
const owner = await import('@/lib/publish-owner');
const ownerRoute = await import('@/app/api/publish/owner/marketing/route');
const profileRoute = await import('@/app/api/admin/profile/route');
const factsRoute = await import('@/app/api/admin/site-facts/route');
const { default: GetStarted } = await import('@/components/admin-ui/GetStarted');

const KEY = 'tryout-s1';
const OTHER = 'tryout-s2';
const BOARD = 'https://publish.lefthanddev.com';
const SESSION = 's'.repeat(48);
const ready = ADD_ON_READY as Record<string, boolean>;
const db = () => d1(sqlite);

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  for (const k of [KEY, OTHER]) sqlite.prepare("INSERT INTO hosted_sites (site_key, client, status) VALUES (?, 'Tryout Studio', 'preview')").run(k);
  flags.addons = [];
  flags.calls = 0;
  flags.fail = false;
  ready.seo = false;
});
afterEach(() => {
  ready.seo = false;
  vi.unstubAllEnvs();
  setSiteKey(undefined);
});

describe('price and terms', () => {
  it('is $15 setup and $5 a month, and the terms name DataForSEO and what goes to it (for sale: __tests__/seo-on-sale.test.tsx)', () => {
    expect(ADD_ONS.seo).toEqual({ name: 'SEO tracking', setup: 15, monthly: 5 });
    const t = JSON.stringify(HOSTING_TERMS);
    expect(t).toContain('SEO tracking $15, then $5 a month');
    expect(t).toContain('SEO tracking $15, for the parts you choose');
    expect(t).toContain('your site’s address, your phrases and your competitor’s address go to DataForSEO');
    expect(t).toContain('Nothing about your visitors or customers is sent.');
    expect(t).toContain('the mail server or SEO tracking at any time');
    expect(mk.ADDON_MONTHLY.seo).toBe(500);
  });
});

describe('the board', () => {
  let cookie = '';
  const post = (body: Record<string, string>) =>
    ownerRoute.POST(new Request(`${BOARD}/api/publish/owner/marketing`, { method: 'POST', headers: { origin: BOARD, 'content-type': 'application/x-www-form-urlencoded', cookie }, body: new URLSearchParams(body) }));
  beforeEach(async () => {
    setSiteKey('showcase');
    vi.stubEnv('PUBLISH_OWNER_SESSION_SECRET', SESSION);
    cookie = (await owner.ownerSessionCookie({ email: 'owner@example.com', name: 'Owner' }, SESSION)).split(';')[0];
  });

  it('keeps the competitor as a host name; a bad one saves nothing; a form without the field leaves it alone', async () => {
    const res = await post({ action: 'addons', site: KEY, seo_competitor: 'https://WWW.Rival-Candles.example/shop?x=1' });
    expect(res.headers.get('location')).toContain('did=addons');
    expect((await mk.clientOf(db(), KEY)).seoCompetitor).toBe('www.rival-candles.example');
    for (const bad of ['not a website', 'shop.lefthanddev.com', 'localhost']) {
      expect((await post({ action: 'addons', site: KEY, seo_competitor: bad })).headers.get('location'), bad).toContain('error=competitor');
      expect((await mk.clientOf(db(), KEY)).seoCompetitor).toBe('www.rival-candles.example');
    }
    await post({ action: 'addons', site: KEY });
    expect((await mk.clientOf(db(), KEY)).seoCompetitor).toBe('www.rival-candles.example');
    await post({ action: 'addons', site: KEY, seo_competitor: '' });
    expect((await mk.clientOf(db(), KEY)).seoCompetitor).toBe('');
  });

  it('can’t switch SEO tracking on while it is coming soon; once for sale, the tick reaches the site’s flags', async () => {
    await post({ action: 'addons', site: KEY, seo: 'on' });
    expect((await mk.clientOf(db(), KEY)).seo).toBe(false);
    expect((await mk.marketingFlagsFor(db(), KEY)).addons).not.toContain('seo');
    ready.seo = true;
    await post({ action: 'addons', site: KEY, seo: 'on' });
    expect((await mk.clientOf(db(), KEY)).seo).toBe(true);
    expect((await mk.marketingFlagsFor(db(), KEY)).addons).toContain('seo');
    // Unticked: off again. Another site is never touched.
    await post({ action: 'addons', site: KEY });
    expect((await mk.clientOf(db(), KEY)).seo).toBe(false);
    expect((await mk.clientOf(db(), OTHER)).seo).toBe(false);
  });

  it('saving another add-on or the report switch keeps the competitor and the tick', async () => {
    ready.seo = true;
    await post({ action: 'addons', site: KEY, seo: 'on', seo_competitor: 'rival.example' });
    await post({ action: 'report', site: KEY, report: 'on' });
    await post({ action: 'client', site: KEY, email: 'owner@tryout.example', notes: 'x' });
    expect(await mk.clientOf(db(), KEY)).toMatchObject({ seo: true, seoCompetitor: 'rival.example', reportEmail: 'owner@tryout.example' });
  });
});

describe('the competitor field', () => {
  it('a competitor typed on the board is a host name, or nothing', () => {
    expect(seo.cleanCompetitor('https://Rival.example/path')).toBe('rival.example');
    expect(seo.cleanCompetitor('  ')).toBe('');
    expect(seo.cleanCompetitor('rival')).toBeNull();
    expect(seo.cleanCompetitor('x.lefthanddev.com')).toBeNull();
  });
});

// The results payload (v1) and the signed routes: __tests__/seo-tracking-sync.test.tsx.

describe('Get started’s search phrases', () => {
  const saved = Array.from({ length: 10 }, (_, i) => `phrase ${i + 1}`);
  const jsonHeaders = (body: unknown) => ({ 'Content-Type': 'application/json', 'Content-Length': String(new TextEncoder().encode(JSON.stringify(body)).length), origin: 'http://localhost' });
  const put = (route: { PUT: (r: Request) => Promise<Response> }, url: string, body: unknown) => route.PUT(new Request(url, { method: 'PUT', headers: jsonHeaders(body), body: JSON.stringify(body) }));
  const phrasesNow = async () => (await sp.getProfile(db(), () => false)).profile.phrases;
  beforeEach(async () => {
    setSiteKey('testcandles');
    await sp.saveProfile(db(), sp.cleanProfile({ name: 'Test Candle Co', phrases: saved }, () => false, sp.PHRASES_MAX_SEO));
  });

  it('3 boxes for everyone; publiSH isn’t even asked while the add-on is coming soon', async () => {
    flags.addons = ['seo'];
    expect(await boxes.phraseBoxes()).toBe(3);
    expect(flags.calls).toBe(0);
  });

  it('10 with the add-on on; 3 when it is off or publiSH doesn’t answer', async () => {
    ready.seo = true;
    flags.addons = ['seo'];
    expect(await boxes.phraseBoxes()).toBe(10);
    flags.addons = ['hashtag'];
    expect(await boxes.phraseBoxes()).toBe(3);
    flags.fail = true;
    expect(await boxes.phraseBoxes()).toBe(3);
  });

  it('a save without the add-on changes the first 3 and keeps the rest; extra typed ones are not taken', async () => {
    expect(await phrasesNow()).toEqual(saved);
    const res = await put(profileRoute, 'http://localhost/api/admin/profile', { profile: { name: 'Test Candle Co', phrases: ['new one', 'phrase 2', '', 'sneaked in'] } });
    expect(res.status).toBe(200);
    expect(await phrasesNow()).toEqual(['new one', 'phrase 2', 'sneaked in', ...saved.slice(3)].filter((p, i, a) => a.indexOf(p) === i).slice(0, 10));
  });

  it('with the add-on on, all 10 are typed, and one deleted is gone', async () => {
    ready.seo = true;
    flags.addons = ['seo'];
    const typed = [...saved.slice(0, 6), ...saved.slice(7), 'phrase eleven', 'phrase twelve'];
    await put(profileRoute, 'http://localhost/api/admin/profile', { profile: { name: 'Test Candle Co', phrases: typed } });
    expect(await phrasesNow()).toEqual(typed.slice(0, 10));
    expect(await phrasesNow()).not.toContain('phrase 7');
  });

  it('publiSH not answering keeps every saved phrase', async () => {
    ready.seo = true;
    flags.fail = true;
    await put(profileRoute, 'http://localhost/api/admin/profile', { profile: { name: 'Test Candle Co', phrases: saved.slice(0, 3) } });
    expect(await phrasesNow()).toEqual(saved);
  });

  it('Site facts and reading the answers back never drop saved phrases', async () => {
    expect((await put(factsRoute, 'http://localhost/api/admin/site-facts', { phone: '530-555-0100' })).status).toBe(200);
    expect(await phrasesNow()).toEqual(saved);
    expect((await sp.storedForSave(db(), () => false))!.phrases).toEqual(saved);
    // Typed answers, from anywhere else, are still held to 3.
    expect(sp.cleanProfile({ phrases: saved }, () => false).phrases).toEqual(saved.slice(0, 3));
    expect(sp.cleanProfile({ phrases: [...saved, 'x', 'y'] }, () => false, 99).phrases).toHaveLength(10);
  });

  it('keepPhrases: typed first, then the saved ones beyond the boxes, no repeats, at most 10', () => {
    expect(boxes.keepPhrases(['a', 'b'], saved, 3)).toEqual(['a', 'b', ...saved.slice(3)]);
    expect(boxes.keepPhrases(['Phrase 4'], saved, 3)).toEqual(['Phrase 4', ...saved.slice(4)]);
    expect(boxes.keepPhrases(['a', 'b', 'c'], [], 3)).toEqual(['a', 'b', 'c']);
    expect(boxes.keepPhrases(saved, saved, 10)).toEqual(saved);
    expect(boxes.keepPhrases(['a', 'b', 'c', 'd'], saved, 3)).toEqual(['a', 'b', 'c', ...saved.slice(3)]);
    // Never more than 10, whatever was saved.
    expect(boxes.keepPhrases(['a', 'b', 'c'], [...saved, 'phrase 11', 'phrase 12'], 3)).toEqual(['a', 'b', 'c', ...saved.slice(3)]);
  });

  it('shows as many boxes as it is given, and says what the add-on does with them', () => {
    const page = (n?: number) => renderToStaticMarkup(<GetStarted initial={{ ...sp.EMPTY_PROFILE, phrases: saved }} submittedAt={null} checklist={[]} siteName="Test Candle Co" phraseBoxes={n} />);
    const three = page();
    expect(three.match(/aria-label="Search phrase \d+"/g)).toHaveLength(3);
    expect(three).toContain('Add two or three phrases, such as your service and the area you serve.');
    const ten = page(10);
    expect(ten.match(/aria-label="Search phrase \d+"/g)).toHaveLength(10);
    expect(ten).toContain('value="phrase 10"');
    expect(ten).toContain('Up to 10, the way people really search. Each month we check where your site ranks on Google');
  });
});
