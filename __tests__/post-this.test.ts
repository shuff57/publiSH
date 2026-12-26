// Social tools 4 (2026-12-12): "Post this" makes a DRAFT post in the client's haSHtag workspace, and nothing else. The
// key is the site's own secret, sent only to haSHtag's pinned host, never to the browser, never with x-postiz-org; every
// post is a draft (on the request and on each post); the button and its routes exist only with haSHtag for sale, on for
// the site, and its key set. Tested against a fake haSHtag that records every request. Made-up sites only.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import { TEST_SITES } from './helpers/test-sites';
import { SITES, type SiteConfig } from '@/lib/sites';

const KEY = 'hs_test_' + 'KEY_0123456789abcdef';
let sqlite: DatabaseSync;
let session: unknown = { user: { role: 'admin' } };
let cfEnv: Record<string, unknown> = {};
let flags = { addons: ['hashtag'] as string[] };
let ready = true;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));
vi.mock('@opennextjs/cloudflare', () => ({ getCloudflareContext: () => ({ env: cfEnv }) }));
vi.mock('@/lib/marketing-todo', () => ({ ownFlags: async () => flags }));
vi.mock('@/lib/hosting-plans', async (orig) => {
  const real = await orig<typeof import('@/lib/hosting-plans')>();
  return { ...real, ADD_ON_READY: new Proxy(real.ADD_ON_READY, { get: (t, k) => (k === 'hashtag' ? ready : t[k as keyof typeof t]) }) };
});

class FakeBucket {
  files = new Map<string, Uint8Array>();
  async get(key: string) {
    const b = this.files.get(key);
    return b ? { arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), httpMetadata: {} } : null;
  }
}
let bucket: FakeBucket;
vi.mock('@/lib/r2', async (orig) => ({ ...(await orig<typeof import('@/lib/r2')>()), getR2Bucket: () => bucket }));

// A made-up shop with Ask AI credits, for this file only.
const testpottery: SiteConfig = { ...TEST_SITES.testcandles, key: 'testpottery', name: 'Test Pottery', orderBy: undefined, previousHosts: [], aiCredits: 10, legal: { ...TEST_SITES.testcandles.legal, siteUrl: 'https://testpottery.lefthanddev.com' } };
if (!('testpottery' in SITES)) (SITES as Record<string, SiteConfig>).testpottery = testpottery;

const hashtag = await import('@/lib/hashtag');
const pt = await import('@/lib/post-this');
const route = await import('@/app/api/admin/post-this/route');
const caption = await import('@/app/api/admin/post-this/caption/route');
const { showcaseGate } = await import('@/lib/showcase');

// ── The fake haSHtag (and AI) ──────────────────────────────────────────────────────────────────────────────────────────
interface Seen {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
  redirect?: string;
}
let seen: Seen[] = [];
let answers: Record<string, () => Response> = {};
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'Content-Type': 'application/json' } });
// The fork's channel shape (0667b160's samples, 2026-12-12): id, name, identifier, picture, disabled, profile, customer?.
const CHANNELS = [
  { id: 'ch-bsky', name: 'Test Pottery (Bluesky)', identifier: 'bluesky', picture: 'https://x.example/p.png', disabled: false, profile: 'testpottery', customer: { id: 'c1', name: 'Pottery' } },
  { id: 'ch-ig', name: 'testpottery', identifier: 'instagram-standalone', disabled: false },
  { id: 'ch-x', name: '@testpottery', identifier: 'x', disabled: false },
  { id: 'ch-pin', name: 'Pins', identifier: 'pinterest', disabled: false },
  { id: 'ch-off', name: 'Old page', identifier: 'facebook', disabled: true },
  { id: 'bad id!', name: 'bad', identifier: 'bluesky' },
];
const fakeFetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
  const url = String(input);
  const headers = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
  let body: unknown = init.body;
  if (typeof init.body === 'string') body = JSON.parse(init.body);
  seen.push({ url, method: init.method ?? 'GET', headers, body, redirect: init.redirect });
  if (url.startsWith('https://api.cheaperinference.com/')) return json({ choices: [{ message: { content: JSON.stringify({ caption: '“A new mug, thrown this week.” https://evil.example' }) } }] });
  const path = url.replace(hashtag.HASHTAG_API, '');
  const a = answers[`${init.method ?? 'GET'} ${path}`];
  return a ? a() : new Response('nope', { status: 404 });
});

const PHOTO = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, 8, ...[...'GPS 37N'].map((c) => c.charCodeAt(0)), 0xff, 0xd9]);
/** What the fake Images binding draws: a small WebP (no hidden details), or what a test asks for. */
const REDRAWN = new Uint8Array([...[...'RIFF'].map((c) => c.charCodeAt(0)), 4, 0, 0, 0, ...[...'WEBP'].map((c) => c.charCodeAt(0))]);
let draw: (width: number) => Uint8Array = () => REDRAWN;
const widths: number[] = [];
const IMG = {
  input: () => ({
    transform: ({ width }: { width: number }) => ({
      output: async () => {
        widths.push(width);
        const out = draw(width);
        return { response: () => new Response(out as BlobPart) };
      },
    }),
  }),
};
beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  sqlite.exec(`INSERT INTO menus (id, slug, title, status) VALUES (1, 'winter', 'Winter', 'current'), (2, 'spring', 'Spring', 'draft')`);
  sqlite.exec(`INSERT INTO products (id, slug, name, menu_id, price, images, visible, short, description) VALUES
    (1, 'blue-mug', 'Blue Mug', 1, 28, '["/api/images/products/blue-mug/1.jpg"]', 1, 'A wheel-thrown mug.', 'Glazed blue.'),
    (2, 'hidden-mug', 'Hidden', 1, 28, '[]', 0, '', ''),
    (3, 'draft-mug', 'Draft', 2, 28, '[]', 1, '', ''),
    (4, 'far-mug', 'Far', 1, 28, '["https://evil.example/x.jpg"]', 1, '', '')`);
  sqlite.exec(`INSERT INTO products (id, slug, name, menu_id, price, images, visible, private_token) VALUES (5, 'private-mug', 'Private', NULL, 50, '[]', 1, 'tok-123')`);
  bucket = new FakeBucket();
  bucket.files.set('products/blue-mug/1.jpg', PHOTO);
  session = { user: { role: 'admin' } };
  cfEnv = { HASHTAG_API_KEY: KEY, AI_API_KEY: 'ai-key-test', IMG };
  draw = () => REDRAWN;
  widths.length = 0;
  flags = { addons: ['hashtag'] };
  ready = true;
  seen = [];
  answers = {
    'GET /integrations': () => json(CHANNELS),
    // The fork's answers (0667b160's samples): an upload's fields, and 201 with the draft ids for a new post.
    'POST /upload': () => json({ id: 'up-1', name: 'photo.webp', originalName: 'photo.webp', path: 'https://hashtag.lefthanddev.com/uploads/2026/12/12/up-1.webp', thumbnail: null, alt: null, status: 'uploaded' }),
    'POST /posts': () => json([{ postId: 'draft-1', integration: 'ch-bsky' }, { postId: 'draft-2', integration: 'ch-ig' }], 201),
  };
  fakeFetch.mockClear();
  vi.stubGlobal('fetch', fakeFetch);
  vi.unstubAllEnvs();
  vi.stubEnv('SITE', 'testpottery');
});

const ORIGIN = 'http://localhost';
const get = (kind: string, ref: string) => route.GET(new Request(`${ORIGIN}/api/admin/post-this?kind=${kind}&ref=${encodeURIComponent(ref)}`));
// As a browser sends it: with its size (the routes refuse a body before reading it otherwise).
const sized = (url: string, body: unknown, origin: string) => {
  const text = JSON.stringify(body);
  return new Request(url, { method: 'POST', headers: { 'Content-Type': 'application/json', origin, 'Content-Length': String(new TextEncoder().encode(text).byteLength) }, body: text });
};
const post = (body: unknown, origin = ORIGIN) => route.POST(sized(`${ORIGIN}/api/admin/post-this`, body, origin));
const suggest = (body: unknown, origin = ORIGIN) => caption.POST(sized(`${ORIGIN}/api/admin/post-this/caption`, body, origin));
const hs = () => seen.filter((s) => !s.url.startsWith('https://api.cheaperinference.com/'));

describe('only with haSHtag for sale, on for the site, and its key', () => {
  it('all three, or the button and both routes are not there', async () => {
    expect(await pt.postThisKey()).toBe(KEY);
    ready = false;
    expect(await pt.postThisKey()).toBeNull();
    expect((await get('piece', '1')).status).toBe(404);
    ready = true;
    flags = { addons: [] };
    expect(await pt.postThisKey()).toBeNull();
    expect((await post({ kind: 'piece', ref: '1', caption: '', channels: ['ch-bsky'] })).status).toBe(404);
    flags = { addons: ['hashtag'] };
    cfEnv = { AI_API_KEY: 'ai-key-test' };
    expect(await pt.postThisKey()).toBeNull();
    expect((await suggest({ kind: 'piece', ref: '1' })).status).toBe(404);
    cfEnv = { HASHTAG_API_KEY: '  ' };
    expect(await pt.postThisKey()).toBeNull();
    // A public variable never counts: the key is read from the Worker's secrets only.
    cfEnv = {};
    vi.stubEnv('HASHTAG_API_KEY', KEY);
    vi.stubEnv('NEXT_PUBLIC_HASHTAG_API_KEY', KEY);
    expect(await pt.postThisKey()).toBeNull();
    expect(hs()).toHaveLength(0);
  });

  it('admins only, and writes only from the site itself; publiSH’s own site takes none', async () => {
    session = null;
    expect((await get('piece', '1')).status).toBe(401);
    expect((await post({ kind: 'piece', ref: '1', caption: '', channels: ['ch-bsky'] })).status).toBe(401);
    session = { user: { role: 'admin' } };
    expect((await post({ kind: 'piece', ref: '1', caption: '', channels: ['ch-bsky'] }, 'https://evil.example')).status).toBe(403);
    expect((await suggest({ kind: 'piece', ref: '1' }, 'https://evil.example')).status).toBe(403);
    expect(hs()).toHaveLength(0);
    for (const p of ['/api/admin/post-this', '/api/admin/post-this/caption']) expect(showcaseGate(new Request(`https://publish.example${p}`, { method: 'POST' }))?.status, p).toBe(405);
  });
});

describe('what it posts about', () => {
  it('only something with a working public page: never hidden, on a draft menu, or a private listing', async () => {
    const db = d1(sqlite);
    expect(await pt.postTarget(db, 'piece', '1', 'https://shop.example')).toMatchObject({ title: 'Blue Mug', url: 'https://shop.example/piece/blue-mug', campaign: 'blue-mug', photoKey: 'products/blue-mug/1.jpg' });
    for (const ref of ['2', '3', '5', '999', 'abc', '-1', '1.5']) expect(await pt.postTarget(db, 'piece', ref), ref).toBeNull();
    expect((await get('piece', '2')).status).toBe(409);
    expect(await pt.postTarget(db, 'page', 'c-nothere')).toBeNull();
    expect(await pt.postTarget(db, 'page', 'checkout')).toBeNull();
  });

  it('a photo only from the site’s own uploads: an address elsewhere is never fetched', () => {
    expect(pt.ownPhotoKey('/api/images/products/a/1.jpg?w=1200')).toBe('products/a/1.jpg');
    expect(pt.ownPhotoKey('/api/images/products/a%2F1.jpg')).toBe('products/a/1.jpg');
    for (const bad of ['https://evil.example/x.jpg', '/api/images/reviews/1/x.jpg', '/api/images/products/../reviews/x.jpg', '/api/images/products/%2e%2e/x.jpg', '/placeholders/a.jpg', '/api/images/products/a.svg', '/api/images/products/%E0%A4%A.jpg', '', null]) {
      expect(pt.ownPhotoKey(bad as string), String(bad)).toBeNull();
    }
  });
});

describe('the channels', () => {
  it('lists every connected channel (a draft needs no network’s own choices), never a switched-off one, and keeps the key out', async () => {
    const res = await get('piece', '1');
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).not.toContain(KEY);
    const data = (JSON.parse(body) as { data: { channels: { id: string; network: string; supported: boolean }[]; target: { url: string; photo: boolean } } }).data;
    expect(data.channels.map((c) => [c.id, c.network, c.supported])).toEqual([
      ['ch-bsky', 'bluesky', true],
      ['ch-ig', 'instagram', true],
      ['ch-x', 'x', true],
      ['ch-pin', 'pinterest', true],
    ]);
    expect(data.target).toEqual({ title: 'Blue Mug', url: 'https://testpottery.lefthanddev.com/piece/blue-mug', photo: true });
  });

  it('a channel the workspace no longer has, or switched off, is refused before anything is made', async () => {
    expect((await post({ kind: 'piece', ref: '1', caption: 'Hi', channels: ['ch-gone'] })).status).toBe(409);
    expect((await post({ kind: 'piece', ref: '1', caption: 'Hi', channels: ['ch-off'] })).status).toBe(409);
    expect((await post({ kind: 'piece', ref: '1', caption: 'Hi', channels: [] })).status).toBe(400);
    expect(hs().filter((s) => s.method === 'POST')).toHaveLength(0);
  });
});

describe('making the draft', () => {
  it('every request: the pinned host, this site’s key exactly (no Bearer), no redirects, no x-postiz-org', async () => {
    const res = await post({ kind: 'piece', ref: '1', caption: 'Fresh from the kiln.', channels: ['ch-bsky', 'ch-ig'] });
    expect(res.status).toBe(200);
    expect(hs().map((s) => `${s.method} ${s.url.replace(hashtag.HASHTAG_API, '')}`)).toEqual(['GET /integrations', 'POST /upload', 'POST /posts']);
    for (const s of hs()) {
      expect(s.url.startsWith('https://hashtag.lefthanddev.com/api/public/v1/')).toBe(true);
      expect(s.headers.authorization).toBe(KEY);
      expect(Object.keys(s.headers).sort()).toEqual(expect.not.arrayContaining(['x-postiz-org', 'cookie']));
      expect(s.redirect).toBe('manual');
    }
  });

  it('answers the draft ids and nothing else', async () => {
    const res = await post({ kind: 'piece', ref: '1', caption: 'Fresh from the kiln.', channels: ['ch-bsky', 'ch-ig'] });
    const body = await res.text();
    expect(JSON.parse(body)).toEqual({ success: true, data: { drafts: ['draft-1', 'draft-2'], photo: 'attached' } });
    expect(body).not.toContain(KEY);
  });

  it('a draft, on the request and on every post; one post per channel, its link tagged with that network', async () => {
    await post({ kind: 'piece', ref: '1', caption: 'Fresh from the kiln.', channels: ['ch-bsky', 'ch-ig', 'ch-x'] });
    const req = hs().find((s) => s.url.endsWith('/posts'))!.body as ReturnType<typeof hashtag.draftBody>;
    expect(req.type).toBe('draft');
    expect(req.shortLink).toBe(false);
    expect(req.posts).toHaveLength(3);
    for (const p of req.posts) expect(p.type).toBe('draft');
    expect(JSON.stringify(req)).not.toMatch(/"(now|schedule)"/);
    const byId = Object.fromEntries(req.posts.map((p) => [p.integration.id, p]));
    expect(byId['ch-bsky'].value[0].content).toBe('Fresh from the kiln.\n\nhttps://testpottery.lefthanddev.com/piece/blue-mug?utm_source=bluesky&utm_medium=social&utm_campaign=blue-mug');
    expect(byId['ch-ig'].value[0].content).toContain('utm_source=instagram&');
    // A draft's settings are only the network's name, for every network (haSHtag checks them only when scheduled).
    expect(byId['ch-ig'].settings).toEqual({ __type: 'instagram-standalone' });
    expect(byId['ch-x'].settings).toEqual({ __type: 'x' });
    expect(byId['ch-bsky'].value[0].image).toEqual([{ id: 'up-1', path: 'https://hashtag.lefthanddev.com/uploads/2026/12/12/up-1.webp' }]);
    // The photo sent is the site's own upload, redrawn, as the multipart field `file`.
    const up = hs().find((s) => s.url.endsWith('/upload'))!.body as FormData;
    const file = up.get('file') as File;
    // Always the redrawn copy, never the original with its hidden details.
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(REDRAWN);
    expect(file.type).toBe('image/webp');
  });

  it('a draft for any connected network, Pinterest too: its settings are only its name', async () => {
    const res = await post({ kind: 'piece', ref: '4', caption: 'Hi', channels: ['ch-pin'] });
    expect(res.status).toBe(200);
    const req = hs().find((s) => s.url.endsWith('/posts'))!.body as ReturnType<typeof hashtag.draftBody>;
    expect(req.posts).toEqual([expect.objectContaining({ type: 'draft', integration: { id: 'ch-pin' }, settings: { __type: 'pinterest' } })]);
  });

  it('with no photo of its own (or one elsewhere), no photo is sent and nothing is fetched from elsewhere', async () => {
    const res = await post({ kind: 'piece', ref: '4', caption: '', channels: ['ch-bsky'] });
    expect(((await res.json()) as { data: { photo: string } }).data.photo).toBe('none');
    expect(hs().map((s) => s.url.replace(hashtag.HASHTAG_API, ''))).toEqual(['/integrations', '/posts']);
    expect(seen.some((s) => s.url.includes('evil.example'))).toBe(false);
    const req = hs().find((s) => s.url.endsWith('/posts'))!.body as ReturnType<typeof hashtag.draftBody>;
    expect(req.posts[0].value[0].content).toBe('https://testpottery.lefthanddev.com/piece/far-mug?utm_source=bluesky&utm_medium=social&utm_campaign=far-mug');
  });

  it('a photo too large for the networks at every width is left out (and said so), never sent', async () => {
    draw = () => {
      const big = new Uint8Array(pt.PHOTO_MAX_BYTES + 10);
      big.set(REDRAWN);
      return big;
    };
    const res = await post({ kind: 'piece', ref: '1', caption: '', channels: ['ch-bsky'] });
    expect(((await res.json()) as { data: { photo: string } }).data.photo).toBe('too_big');
    expect(widths).toEqual([1600, 1200, 900]);
    expect(hs().some((s) => s.url.endsWith('/upload'))).toBe(false);
  });

  it('the original photo is never sent: no Images binding, a failed or odd drawing → no photo, and the owner is told', async () => {
    const cases: [string, () => void][] = [
      ['no binding', () => (cfEnv = { HASHTAG_API_KEY: KEY })],
      ['drawing fails', () => (draw = () => { throw new Error('images down'); })],
      ['not a WebP', () => (draw = () => PHOTO)],
    ];
    for (const [name, set] of cases) {
      seen = [];
      set();
      const res = await post({ kind: 'piece', ref: '1', caption: '', channels: ['ch-bsky'] });
      expect(((await res.json()) as { data: { photo: string } }).data.photo, name).toBe('unprocessed');
      expect(hs().some((s) => s.url.endsWith('/upload')), name).toBe(false);
      cfEnv = { HASHTAG_API_KEY: KEY, AI_API_KEY: 'ai-key-test', IMG };
      draw = () => REDRAWN;
    }
  });

  it('a draft is dated a year ahead, so a draft flag ever ignored can’t make it go out now', async () => {
    const before = Date.now();
    await post({ kind: 'piece', ref: '4', caption: '', channels: ['ch-bsky'] });
    const req = hs().find((s) => s.url.endsWith('/posts'))!.body as { date: string };
    const at = Date.parse(req.date);
    expect(at - before).toBeGreaterThanOrEqual(hashtag.DRAFT_DATE_AHEAD_MS - 1000);
    expect(at - before).toBeLessThan(hashtag.DRAFT_DATE_AHEAD_MS + 60_000);
    expect(hashtag.DRAFT_DATE_AHEAD_MS).toBeGreaterThanOrEqual(364 * 86_400_000);
  });

  it('haSHtag’s answers are read with care: a refused key, its limit, a redirect, nonsense or silence each say so plainly', async () => {
    const cases: [() => Response, number, string][] = [
      [() => new Response('{"message":"bad key ' + KEY + '"}', { status: 401 }), 502, 'did not accept this site’s key'],
      [() => new Response('slow down', { status: 429 }), 429, '30 posts an hour'],
      [() => new Response(null, { status: 302, headers: { Location: 'https://evil.example/steal' } }), 502, 'does not understand'],
      [() => new Response('<html>', { status: 200 }), 502, 'does not understand'],
      [() => json({ nothing: true }), 502, 'does not understand'],
      [() => new Response('oops', { status: 503 }), 502, 'did not answer'],
    ];
    for (const [answer, status, words] of cases) {
      answers['POST /posts'] = answer;
      const res = await post({ kind: 'piece', ref: '4', caption: '', channels: ['ch-bsky'] });
      const body = await res.text();
      expect(res.status, words).toBe(status);
      expect(body, words).toContain(words);
      expect(body, words).not.toContain(KEY);
      expect(body, words).not.toContain('slow down');
    }
    answers['GET /integrations'] = () => {
      throw new TypeError('network down');
    };
    const res = await get('piece', '1');
    expect(res.status).toBe(502);
    expect(await res.text()).toContain('did not answer');
  });

  it('an upload or draft answer that isn’t what it should be is refused: a bad photo address, no draft ids', async () => {
    for (const path of ['javascript:alert(1)', 'http://hashtag.lefthanddev.com/x.jpg', 'https://x.example/a b.jpg', 'https://cdn.example/u.jpg', 'https://hashtag.lefthanddev.com.evil.example/u.jpg']) {
      answers['POST /upload'] = () => json({ id: 'up-1', path });
      expect((await post({ kind: 'piece', ref: '1', caption: '', channels: ['ch-bsky'] })).status, path).toBe(502);
    }
    answers['POST /upload'] = () => json({ id: 'bad id!', path: 'https://hashtag.lefthanddev.com/u.jpg' });
    expect((await post({ kind: 'piece', ref: '1', caption: '', channels: ['ch-bsky'] })).status).toBe(502);
    for (const drafts of [[], [{ postId: 'bad id!' }], [{ other: 'x' }]]) {
      answers['POST /posts'] = () => json(drafts);
      expect((await post({ kind: 'piece', ref: '4', caption: '', channels: ['ch-bsky'] })).status, JSON.stringify(drafts)).toBe(502);
    }
  });

  it('makes no draft for a channel it can’t post to, even if asked directly', async () => {
    const pin = { id: 'ch-pin', name: 'Pins', provider: 'pinterest', network: 'pinterest', supported: false };
    await expect(hashtag.createDraft(KEY, [{ channel: pin, content: 'x' }], null, fakeFetch as unknown as typeof fetch)).rejects.toThrow(hashtag.HashtagError);
    await expect(hashtag.createDraft(KEY, [], null, fakeFetch as unknown as typeof fetch)).rejects.toThrow(hashtag.HashtagError);
    expect(hs()).toHaveLength(0);
  });

  it('an answer bigger than the cap is refused, not read', async () => {
    answers['GET /integrations'] = () => new Response('[' + '0,'.repeat(200_000) + '0]', { status: 200 });
    expect((await get('piece', '1')).status).toBe(502);
  });

  it('at most 30 drafts an hour from the site, before haSHtag is asked', async () => {
    sqlite.exec(`INSERT INTO rate_limits (key, window_start, count) VALUES ('postThis:site', ${Math.floor(Date.now() / 1000)}, 30)`);
    const res = await post({ kind: 'piece', ref: '1', caption: '', channels: ['ch-bsky'] });
    expect(res.status).toBe(429);
    expect(hs()).toHaveLength(0);
  });

  it('a caption is the owner’s words, up to 2,000 characters', async () => {
    expect((await post({ kind: 'piece', ref: '1', caption: 'x'.repeat(2001), channels: ['ch-bsky'] })).status).toBe(400);
    expect(hs()).toHaveLength(0);
  });
});

describe('suggesting a caption', () => {
  it('uses the zero-retention AI route with text only, one credit, and fills the box (links taken out)', async () => {
    const res = await suggest({ kind: 'piece', ref: '1' });
    expect(res.status).toBe(200);
    const data = ((await res.json()) as { data: { caption: string; credits: { used: number } } }).data;
    expect(data.caption).toBe('A new mug, thrown this week.');
    expect(data.credits.used).toBe(1);
    const ai = seen.find((s) => s.url.startsWith('https://api.cheaperinference.com/'))!;
    const body = ai.body as { zdr: boolean; messages: { content: string }[] };
    expect(body.zdr).toBe(true);
    expect(JSON.stringify(body)).toContain('Blue Mug');
    expect(JSON.stringify(body)).not.toMatch(/image|api\/images|products\//);
    expect(hs()).toHaveLength(0); // a suggestion never reaches haSHtag
  });

  it('a caption fits: no quotes or links, cut at a word', async () => {
    const { fitCaption, CAPTION_MAX } = await import('@/lib/ai/post-caption');
    expect(fitCaption('"Hello https://x.example there"')).toBe('Hello there');
    expect(fitCaption('<b>Hello</b> <img src=x onerror=alert(1)>there <script')).toBe('Hello there');
    const long = fitCaption(`${'word '.repeat(100)}`);
    expect(long.length).toBeLessThanOrEqual(CAPTION_MAX);
    expect(long.endsWith('word')).toBe(true);
  });
});

describe('the code itself', () => {
  it('names no other host, never schedules or posts now, and never sends x-postiz-org', () => {
    const src = readFileSync(path.join(process.cwd(), 'lib/hashtag.ts'), 'utf8');
    expect(src.match(/https:\/\/[a-z0-9.-]+/g)?.filter((h) => h !== 'https://hashtag.lefthanddev.com')).toEqual([]);
    expect(src).not.toMatch(/['"](now|schedule)['"]/);
    expect(src).not.toMatch(/x-postiz-org['"]?\s*:/i);
    expect(src).toContain("redirect: 'manual'");
    for (const f of ['components/admin-ui/PostThis.tsx', 'components/admin-ui/PostThisSlot.tsx', 'components/admin-ui/PostPagesCard.tsx']) {
      expect(readFileSync(path.join(process.cwd(), f), 'utf8'), f).not.toMatch(/HASHTAG_API_KEY|hashtagKey|postThisKey\(\)\s*\}/);
    }
    // The browser component never imports the server code that holds the key.
    expect(readFileSync(path.join(process.cwd(), 'components/admin-ui/PostThis.tsx'), 'utf8')).not.toMatch(/from '@\/lib\/(post-this|hashtag)'/);
  });
});
