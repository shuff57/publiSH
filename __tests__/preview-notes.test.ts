// Notes on previews (lib/preview-notes.ts): the client signed in to their preview leaves notes on parts of a page
// (app/api/preview-notes); publiSH's owner board reads them and marks them done over a request signed with the
// site's own notes key (app/api/publish/notes, lib/notes-client.ts, app/api/publish/owner/notes). Only while
// the site is a preview by the board's stored word: never a trial, a live site, 4U3D or publiSH itself.
// The sites here are made up (a runtime SITE_CONFIG), never a client's.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));

// Who is signed in on the client site (next-auth), and on publiSH's board.
const who = vi.hoisted(() => ({ session: null as null | { user: { role?: string; email?: string } }, owner: true }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => who.session }));
vi.mock('@/lib/publish-owner', async (orig) => ({
  ...(await orig<typeof import('@/lib/publish-owner')>()),
  currentOwner: async () => (who.owner ? { email: 'owner@lefthanddev.com' } : null),
}));

const { setSiteKey } = await import('@/lib/site');
const { SITES } = await import('@/lib/sites');
const site = await import('@/app/api/publish/notes/route');
const client = await import('@/app/api/preview-notes/route');
const ownerRoute = await import('@/app/api/publish/owner/notes/route');
const { sitePasswordKey } = await import('@/lib/preview-password');
const notes = await import('@/lib/preview-notes');
const { checkNotesResponse, H, NOTES_PATH, notesKeyFrom, PER_HOUR, readMark, readNewNote, readNoteList, signNotesRequest, isAnchor, isNotePath, ADDS_PER_HOUR, NOTE_MAX } = notes;
const store = await import('@/lib/preview-notes-store');
const { fetchSiteNotes, markSiteNote, siteNotesKey } = await import('@/lib/notes-client');
const { showcaseGate, withOwnerAdminHeaders } = await import('@/lib/showcase');

const MASTER = 'handoff-secret-handoff-secret-handoff-1234';
const KEY = 'tryout-n1';
const OTHER = 'tryout-n2';
const ORIGIN = `https://${KEY}-staging.your-account.workers.dev`;
const BOARD = 'https://publish.lefthanddev.com';

const config = (key: string, board = true) =>
  JSON.stringify({
    key,
    name: 'Tryout Studio',
    description: 'A made-up site.',
    logo: null,
    wordmark: null,
    emailFrom: { email: 'orders@lefthanddev.com', name: 'Tryout Studio' },
    emailTagline: 'Made up',
    contactForm: null,
    contactFields: [],
    businessKind: 'shops',
    homeTemplate: 'shop',
    footerTagline: 'Made up',
    ...(board ? { stageFromBoard: true } : {}),
    legal: {
      businessName: 'Tryout Studio',
      supportEmail: 'hello@example.com',
      mailingAddress: '[Mailing address]',
      damageReportDays: 14,
      inStockShipDays: 3,
      pickupHoldDays: 30,
      siteUrl: `https://${key}-staging.your-account.workers.dev`,
      updated: 'December 9, 2026',
    },
  });
const onSite = (key = KEY) => setSiteKey(key, config(key));
const onBoard = () => setSiteKey('showcase');

function migrated(): DatabaseSync {
  const db = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) db.exec(readFileSync(path.join(dir, f), 'utf8'));
  return db;
}
const setStage = (stage: string | null) => {
  sqlite.exec('DELETE FROM site_stage');
  if (stage) sqlite.prepare('INSERT INTO site_stage (id, stage) VALUES (1, ?)').run(stage);
};
const allNotes = () => sqlite.prepare('SELECT * FROM preview_notes ORDER BY id').all() as { id: number; body: string; author: string; done_at: string | null }[];
const notesKey = (key = KEY) => siteNotesKey(MASTER, key);

/** The board's signed request to the site route. */
async function signed(method: 'GET' | 'POST', body = '', opts: { key?: string; site?: string; headers?: Record<string, string>; url?: string } = {}) {
  const headers = opts.headers ?? (await signNotesRequest(opts.key ?? (await notesKey()), method, opts.site ?? KEY, body));
  const req = new Request(opts.url ?? `${ORIGIN}${NOTES_PATH}`, { method, headers, body: method === 'POST' ? body : undefined });
  return { res: await (method === 'GET' ? site.GET(req) : site.POST(req)), headers };
}

/** The client's own request from their preview page. */
const fromClient = (body: unknown, origin = ORIGIN) =>
  client.POST(new Request(`${ORIGIN}/api/preview-notes`, { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body) }));
type Listed = { id: number; path: string; place: string; anchor: string; screen: string; doneAt: string | null };
const mine = async () => ((await (await client.GET()).json()) as { notes: Listed[] }).notes;
const NOTE = { action: 'add', path: '/menu', place: 'Photo in “Fresh every morning”', anchor: 'main>section:nth-of-type(2)>div>img', screen: 'phone', body: 'Wrong photo, use the one with the jars.' };

beforeEach(async () => {
  sqlite = migrated();
  onSite();
  process.env.PREVIEW = 'open';
  process.env.PREVIEW_PASSWORD_KEY = await sitePasswordKey(MASTER, KEY);
  setStage('preview');
  who.session = { user: { role: 'admin', email: `${KEY}@preview.lefthanddev.com` } };
  who.owner = true;
});
afterEach(() => {
  setSiteKey(undefined);
  for (const k of ['PREVIEW', 'TRIAL', 'PREVIEW_PASSWORD_KEY', 'PUBLISH_HANDOFF_SECRET']) delete process.env[k];
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the client leaves notes', () => {
  it('a signed-in client adds a note, cleaned and capped, with who left it', async () => {
    const res = await fromClient({ ...NOTE, body: `  ${'x'.repeat(NOTE_MAX + 50)}\u0007  `, place: 'a\nb' });
    expect(res.status).toBe(200);
    const [n] = allNotes();
    expect(n.body).toBe('x'.repeat(NOTE_MAX));
    expect(n.author).toBe(`${KEY}@preview.lefthanddev.com`);
    expect((await mine())[0]).toMatchObject({ path: '/menu', place: 'a b', screen: 'phone', doneAt: null });
  });

  it('visitors and customers get nothing, and nothing is stored', async () => {
    who.session = null;
    expect((await fromClient(NOTE)).status).toBe(401);
    expect((await client.GET()).status).toBe(401);
    who.session = { user: { role: 'customer', email: 'buyer@example.com' } };
    expect((await fromClient(NOTE)).status).toBe(401);
    expect((await client.GET()).status).toBe(401);
    expect(allNotes()).toHaveLength(0);
  });

  it('only from the site’s own pages (no cross-site form posts)', async () => {
    expect((await fromClient(NOTE, 'https://evil.example')).status).toBe(403);
    const noOrigin = await client.POST(new Request(`${ORIGIN}/api/preview-notes`, { method: 'POST', body: JSON.stringify(NOTE) }));
    expect(noOrigin.status).toBe(403);
    // The Host header names this site, the Origin another one.
    const lying = await client.POST(new Request(`${ORIGIN}/api/preview-notes`, { method: 'POST', headers: { origin: 'https://evil.example', host: new URL(ORIGIN).host }, body: JSON.stringify(NOTE) }));
    expect(lying.status).toBe(403);
    expect(allNotes()).toHaveLength(0);
    // The app sees another address for itself (a proxy), but the browser's Origin and Host agree: this site's page.
    const proxied = await client.POST(new Request('http://localhost:8787/api/preview-notes', { method: 'POST', headers: { origin: ORIGIN, host: new URL(ORIGIN).host }, body: JSON.stringify(NOTE) }));
    expect(proxied.status).toBe(200);
  });

  it('refuses an empty note, a path that isn’t this site’s, and odd anchors are dropped', async () => {
    expect((await fromClient({ ...NOTE, body: '   ' })).status).toBe(400);
    for (const p of ['https://evil.example/x', '//evil.example', 'menu', '/menu?x=1', '/a#b', `/${'a'.repeat(250)}`]) expect((await fromClient({ ...NOTE, path: p })).status, p).toBe(400);
    expect((await fromClient({ ...NOTE, anchor: 'main>div[onclick=x]' })).status).toBe(200);
    expect((await mine())[0].anchor).toBe('');
    expect(allNotes()).toHaveLength(1);
  });

  it('holds the hourly limit', async () => {
    for (let i = 0; i < ADDS_PER_HOUR; i++) expect((await fromClient(NOTE)).status).toBe(200);
    expect((await fromClient(NOTE)).status).toBe(429);
    expect(allNotes()).toHaveLength(ADDS_PER_HOUR);
  });

  it('takes back an open note, never a done one', async () => {
    await fromClient(NOTE);
    await fromClient(NOTE);
    const [a, b] = allNotes();
    sqlite.prepare("UPDATE preview_notes SET done_at = '2026-12-09 10:00:00' WHERE id = ?").run(b.id);
    expect((await fromClient({ action: 'remove', id: a.id })).status).toBe(200);
    expect((await fromClient({ action: 'remove', id: b.id })).status).toBe(404);
    expect(allNotes().map((n) => n.id)).toEqual([b.id]);
  });
});

describe('only on a preview by the board’s stored word', () => {
  const refusedEverywhere = async () => {
    expect((await fromClient(NOTE)).status).toBe(403);
    expect((await client.GET()).status).toBe(403);
    expect((await signed('GET')).res.status).toBe(403);
    expect((await signed('POST', JSON.stringify({ id: 1, done: true }))).res.status).toBe(403);
  };

  it('a trial (even with its stage stored as trial or preview), a live site, or no stored stage with PREVIEW = "open"', async () => {
    sqlite.exec("INSERT INTO preview_notes (path, body) VALUES ('/', 'x')");
    setStage('trial');
    await refusedEverywhere();
    setStage(null);
    await refusedEverywhere();
    setStage('live');
    await refusedEverywhere();
    setStage('preview');
    process.env.TRIAL = 'live';
    await refusedEverywhere();
    delete process.env.TRIAL;
    delete process.env.PREVIEW;
    await refusedEverywhere();
    expect(allNotes()).toHaveLength(1);
    expect(allNotes()[0].done_at).toBeNull();
  });

  it('never on 4U3D (even marked as the board’s), nor a site the board doesn’t set the stage of', async () => {
    const fourU3D = SITES['4u3d'] as { stageFromBoard?: true };
    fourU3D.stageFromBoard = true;
    try {
      setSiteKey('4u3d');
      process.env.PREVIEW_PASSWORD_KEY = await sitePasswordKey(MASTER, '4u3d');
      expect(store.notesOnHere()).toBe(false);
      expect((await fromClient(NOTE)).status).toBe(403);
      expect((await signed('GET', '', { key: await notesKey('4u3d'), site: '4u3d' })).res.status).toBe(403);
    } finally {
      delete fourU3D.stageFromBoard;
    }
    // A made-up site whose stage the board does not set.
    setSiteKey(OTHER, config(OTHER, false));
    process.env.PREVIEW_PASSWORD_KEY = await sitePasswordKey(MASTER, OTHER);
    expect(store.notesOnHere()).toBe(false);
    expect((await fromClient(NOTE)).status).toBe(403);
    expect((await signed('GET', '', { key: await notesKey(OTHER), site: OTHER })).res.status).toBe(403);
    expect(allNotes()).toHaveLength(0);
  });

  it('never on publiSH’s own site, even marked as the board’s', async () => {
    onBoard();
    expect(store.notesOnHere()).toBe(false);
    expect((await signed('GET')).res.status).toBe(404);
    expect((await fromClient(NOTE)).status).toBe(403);
    const own = SITES.showcase as { stageFromBoard?: true };
    own.stageFromBoard = true;
    try {
      expect(store.notesOnHere()).toBe(false);
      expect((await fromClient(NOTE)).status).toBe(403);
    } finally {
      delete own.stageFromBoard;
    }
    expect(allNotes()).toHaveLength(0);
  });

  it('the layout shows the tag only where notes can be on', () => {
    expect(store.notesOnHere()).toBe(true);
    process.env.TRIAL = 'live';
    expect(store.notesOnHere()).toBe(false);
    delete process.env.TRIAL;
    delete process.env.PREVIEW;
    expect(store.notesOnHere()).toBe(false);
  });
});

describe('the board’s signed requests, on the site', () => {
  it('lists the notes, signed and bound to the request; marks one done and open again', async () => {
    await fromClient(NOTE);
    const key = await notesKey();
    const { res, headers } = await signed('GET');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = await res.text();
    expect(await checkNotesResponse(key, headers[H.nonce], body, res.headers.get(H.sig)!)).toBe(true);
    expect(await checkNotesResponse(key, 'f'.repeat(32), body, res.headers.get(H.sig)!)).toBe(false);
    expect(await checkNotesResponse(await notesKey(OTHER), headers[H.nonce], body, res.headers.get(H.sig)!)).toBe(false);
    const [n] = readNoteList(JSON.parse(body))!;
    expect(n.body).toBe(NOTE.body);
    expect((await signed('POST', JSON.stringify({ id: n.id, done: true }))).res.status).toBe(200);
    expect(allNotes()[0].done_at).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    expect((await mine())[0].doneAt).toBe(allNotes()[0].done_at);
    expect((await signed('POST', JSON.stringify({ id: n.id, done: false }))).res.status).toBe(200);
    expect(allNotes()[0].done_at).toBeNull();
    expect((await signed('POST', JSON.stringify({ id: 999, done: true }))).res.status).toBe(404);
  });

  it('refuses the shared secret itself, the password key unchanged, another site’s key or name', async () => {
    process.env.PUBLISH_HANDOFF_SECRET = MASTER;
    expect((await signed('GET', '', { key: MASTER })).res.status).toBe(401);
    expect((await signed('GET', '', { key: await sitePasswordKey(MASTER, KEY) })).res.status).toBe(401);
    expect((await signed('GET', '', { key: await notesKey(OTHER) })).res.status).toBe(401);
    expect((await signed('GET', '', { site: OTHER })).res.status).toBe(401);
  });

  it('refuses a body other than the one signed, another method, path, nonce or time, a query, and no headers', async () => {
    await fromClient(NOTE);
    const id = allNotes()[0].id;
    const key = await notesKey();
    const h = await signNotesRequest(key, 'POST', KEY, JSON.stringify({ id, done: false }));
    expect((await signed('POST', JSON.stringify({ id, done: true }), { headers: h })).res.status).toBe(401);
    const g = await signNotesRequest(key, 'GET', KEY, '');
    expect((await signed('POST', '', { headers: g })).res.status).toBe(401);
    expect((await signed('GET', '', { headers: { ...g, [H.nonce]: 'a'.repeat(32) } })).res.status).toBe(401);
    expect((await signed('GET', '', { headers: { ...g, [H.ts]: String(Number(g[H.ts]) - 1) } })).res.status).toBe(401);
    expect((await signed('GET', '', { headers: g, url: `${ORIGIN}/api/publish/other` })).res.status).toBe(401);
    expect((await signed('GET', '', { headers: g, url: `${ORIGIN}${NOTES_PATH}?x=1` })).res.status).toBe(401);
    expect((await signed('GET', '', { headers: {} })).res.status).toBe(401);
    expect(allNotes()[0].done_at).toBeNull();
  });

  it('a stale or future time (more than 60 seconds off)', async () => {
    // The clock is frozen (Date only; promises and crypto run as usual), so the site reads the same second the test
    // signed with, however slow the machine (as #51 did for the other signed routes). Checked just before and
    // exactly at a second boundary.
    const key = await notesKey();
    try {
      for (const at of ['2026-12-11T10:00:59.999Z', '2026-12-11T10:01:00.000Z']) {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date(at));
        const now = Math.floor(Date.now() / 1000);
        expect((await signed('GET', '', { headers: await signNotesRequest(key, 'GET', KEY, '', now - 61) })).res.status, at).toBe(401);
        expect((await signed('GET', '', { headers: await signNotesRequest(key, 'GET', KEY, '', now + 61) })).res.status, at).toBe(401);
        // Exactly 60 seconds off is still inside the window, both ways.
        expect((await signed('GET', '', { headers: await signNotesRequest(key, 'GET', KEY, '', now - 60) })).res.status, at).toBe(200);
        expect((await signed('GET', '', { headers: await signNotesRequest(key, 'GET', KEY, '', now + 60) })).res.status, at).toBe(200);
        vi.useRealTimers();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('a replayed nonce, and more than the hour’s number', async () => {
    const { headers } = await signed('GET');
    expect((await signed('GET', '', { headers })).res.status).toBe(409);
    for (let i = 1; i < PER_HOUR; i++) expect((await signed('GET')).res.status).toBe(200);
    expect((await signed('GET')).res.status).toBe(429);
  });

  it('a site that was given the shared secret itself in place of its own key answers nothing', async () => {
    process.env.PUBLISH_HANDOFF_SECRET = MASTER;
    process.env.PREVIEW_PASSWORD_KEY = MASTER;
    expect((await signed('GET', '', { key: await notesKeyFrom(MASTER) })).res.status).toBe(404);
  });

  it('no key set up on the site, or a short one', async () => {
    delete process.env.PREVIEW_PASSWORD_KEY;
    expect((await signed('GET')).res.status).toBe(404);
    process.env.PREVIEW_PASSWORD_KEY = 'short';
    expect((await signed('GET')).res.status).toBe(404);
  });
});

describe('the board end to end', () => {
  /** Requests from the board reach the site's routes, run as the site. */
  function wire() {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push(`${init.method} ${url}`);
      onSite();
      try {
        const req = new Request(url, init);
        return await (init.method === 'POST' ? site.POST(req) : site.GET(req));
      } finally {
        onBoard();
      }
    });
    return calls;
  }
  const press = (form: Record<string, string>, origin = BOARD) =>
    ownerRoute.POST(new Request(`${BOARD}/api/publish/owner/notes`, { method: 'POST', headers: { origin }, body: new URLSearchParams(form) }));
  const where = (r: Response) => new URL(r.headers.get('location')!);
  const ledger = (status: string) => sqlite.prepare("INSERT OR REPLACE INTO hosted_sites (site_key, client, status) VALUES (?, 'Tryout Studio', ?)").run(KEY, status);

  it('the board reads the notes and marks one done; the client sees it done with the date', async () => {
    await fromClient(NOTE);
    const id = allNotes()[0].id;
    wire();
    onBoard();
    const got = await fetchSiteNotes(ORIGIN, KEY, MASTER);
    expect(got.ok && got.notes.map((n) => n.body)).toEqual([NOTE.body]);
    ledger('preview');
    process.env.PUBLISH_HANDOFF_SECRET = MASTER;
    const r = await press({ site: KEY, id: String(id), action: 'done' });
    expect(r.status).toBe(303);
    expect(where(r).searchParams.get('did')).toBe('done');
    onSite();
    const listed = (await mine())[0];
    expect(listed.doneAt).toMatch(/^\d{4}-/);
  });

  it('the board’s route: only publiSH, only the signed-in owner from its own page, only a preview on the board', async () => {
    await fromClient(NOTE);
    const id = String(allNotes()[0].id);
    const calls = wire();
    // On a client site the route is not there.
    expect((await press({ site: KEY, id, action: 'done' })).status).toBe(404);
    onBoard();
    expect((await press({ site: KEY, id, action: 'done' }, 'https://evil.example')).status).toBe(403);
    who.owner = false;
    expect(where(await press({ site: KEY, id, action: 'done' })).searchParams.get('error')).toBe('signed_out');
    who.owner = true;
    // Not on the board, or not a preview there.
    expect(where(await press({ site: KEY, id, action: 'done' })).searchParams.get('error')).toBe('failed');
    ledger('trial');
    expect(where(await press({ site: KEY, id, action: 'done' })).searchParams.get('error')).toBe('failed');
    ledger('preview');
    expect(where(await press({ site: KEY, id, action: 'delete' })).searchParams.get('error')).toBe('failed');
    expect(where(await press({ site: KEY, id: '0', action: 'done' })).searchParams.get('error')).toBe('failed');
    expect(calls).toHaveLength(0);
    expect(allNotes()[0].done_at).toBeNull();
  });

  it('a site that refuses, or answers unsigned, is reported and nothing is believed', async () => {
    onBoard();
    expect(await fetchSiteNotes(ORIGIN, KEY, null)).toEqual({ ok: false, why: 'no_secret' });
    const unsigned = vi.fn(async () => new Response(JSON.stringify({ notes: [] }), { status: 200 }));
    expect(await fetchSiteNotes(ORIGIN, KEY, MASTER, unsigned as unknown as typeof fetch)).toEqual({ ok: false, why: 'unsigned' });
    const forged = vi.fn(async (_u: string, init: RequestInit) => {
      const nonce = (init.headers as Record<string, string>)[H.nonce];
      const body = JSON.stringify({ notes: [] });
      // Signed with another site's key.
      return new Response(body, { headers: { [H.sig]: await notes.signNotesResponse(await notesKey(OTHER), nonce, body) } });
    });
    expect(await fetchSiteNotes(ORIGIN, KEY, MASTER, forged as unknown as typeof fetch)).toEqual({ ok: false, why: 'unsigned' });
    const refused = vi.fn(async () => new Response('{"error":"not_a_preview"}', { status: 403 }));
    expect(await fetchSiteNotes(ORIGIN, KEY, MASTER, refused as unknown as typeof fetch)).toEqual({ ok: false, why: 'not_a_preview' });
    const down = vi.fn(async () => {
      throw new Error('down');
    });
    expect(await markSiteNote(ORIGIN, KEY, MASTER, 1, true, down as unknown as typeof fetch)).toEqual({ ok: false, why: 'unreachable' });
  });
});

describe('publiSH’s gate', () => {
  it('lets the Notes tab and its one POST through, owner-only headers and all; the site’s note routes stay out', () => {
    expect(showcaseGate(new Request(`${BOARD}/admin/notes`))).toBeNull();
    // Without this the showcase Worker answers 405 to Mark done.
    expect(showcaseGate(new Request(`${BOARD}/api/publish/owner/notes`, { method: 'POST' }))).toBeNull();
    expect(showcaseGate(new Request(`${BOARD}/admin/notes/x`))!.status).toBe(302);
    expect(showcaseGate(new Request(`${BOARD}/api/preview-notes`, { method: 'POST' }))!.status).toBe(405);
    expect(showcaseGate(new Request(`${BOARD}${NOTES_PATH}`))!.status).toBe(302);
    const page = withOwnerAdminHeaders(new Request(`${BOARD}/admin/notes`), new Response('ok'));
    expect(page.headers.get('cache-control')).toBe('private, no-store');
    expect(page.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  });
});

describe('reading what is sent', () => {
  it('paths, anchors and the mark request', () => {
    expect(isNotePath('/')).toBe(true);
    expect(isNotePath('/p/blue-mug')).toBe(true);
    for (const bad of ['', 'x', '//x', '/a b', '/a?b', '/a#b', 'javascript:x', '/\\x']) expect(isNotePath(bad), bad).toBe(false);
    expect(isAnchor('main>section:nth-of-type(2)>div>h2')).toBe(true);
    expect(isAnchor('header>nav>a:nth-of-type(3)')).toBe(true);
    for (const bad of ['body>main', 'main>div.x', 'main div', 'main>div[x]', 'main>*', `main${'>div'.repeat(80)}`]) expect(isAnchor(bad), bad).toBe(false);
    expect(readMark({ id: 3, done: true })).toEqual({ id: 3, done: true });
    for (const bad of [{ id: '3', done: true }, { id: 3, done: 'yes' }, { id: 0, done: true }, { id: 3, done: true, extra: 1 }, null, []]) expect(readMark(bad)).toBeNull();
    expect(readNewNote({ ...NOTE, screen: 'tv' })).toMatchObject({ ok: true, note: { screen: 'desktop' } });
    expect(readNewNote({ ...NOTE, place: '' })).toMatchObject({ ok: true, note: { place: 'Somewhere on the page' } });
  });

  it('the notes key is derived from the site’s password key, and differs from it and from every other site’s', async () => {
    const pw = await sitePasswordKey(MASTER, KEY);
    expect(await notesKey()).toBe(await notesKeyFrom(pw));
    expect(await notesKey()).not.toBe(pw);
    expect(await notesKey()).not.toBe(await notesKey(OTHER));
  });
});
