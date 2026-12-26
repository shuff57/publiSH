// The makers' collab board (lib/collab.ts, migration 0094): only signed-in approved makers can read, post, reply or
// report; a report hides a post until the owner looks; a block hides a maker's posts and stops them; replies go by
// email with Reply-To set to the replier and are not kept. Makers sign in through the free cards' real session
// (lib/market-cards.ts, read by lib/collab-wiring.ts), card makers and hosted owners alike. Made-up sites and people
// only (__tests__/helpers/test-sites.ts).
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import { TEST_LEDGER_SQL } from './helpers/test-sites';

let current: DatabaseSync;
let cookieHeader = '';
const sent: Array<Record<string, unknown>> = [];
let sendOk = true;
/** On a failed send: whether it was handed to the provider (lib/email/transport.ts SendEmailResult.attempted). */
let sendAttempted = true;
/** Real milliseconds each send takes (only Date is faked), so requests sent together overlap. */
let sendDelayMs = 0;

/** An R2 bucket in memory. */
function memBucket() {
  const store = new Map<string, { bytes: Uint8Array; type: string; uploaded?: Date }>();
  return {
    store,
    async put(key: string, bytes: Uint8Array, o?: { httpMetadata?: { contentType?: string } }) {
      store.set(key, { bytes, type: o?.httpMetadata?.contentType ?? '' });
    },
    /** An object put at a given time (list() says so), for the sweeps' age checks. */
    putAt(key: string, uploaded: Date) {
      store.set(key, { bytes: new Uint8Array([1]), type: 'image/png', uploaded });
    },
    async get(key: string) {
      const v = store.get(key);
      return v ? { body: new Blob([v.bytes as BlobPart]).stream(), httpMetadata: { contentType: v.type } } : null;
    },
    async delete(keys: string | string[]) {
      for (const k of Array.isArray(keys) ? keys : [keys]) store.delete(k);
    },
    async list({ prefix = '' }: { prefix?: string; cursor?: string } = {}) {
      // Everything is old enough for the card sweep (a day), so only the prefix decides what it may touch.
      const objects = [...store.entries()].filter(([k]) => k.startsWith(prefix)).map(([key, v]) => ({ key, uploaded: v.uploaded ?? new Date('2026-11-01T00:00:00Z') }));
      return { objects, truncated: false, cursor: undefined };
    },
  };
}
let bucket: ReturnType<typeof memBucket> | null = null;

vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(current) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => null }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(cookieHeader ? { cookie: cookieHeader } : {}) }));
vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock('@/lib/market-bucket', () => ({ marketBucket: () => bucket }));
vi.mock('@/lib/email/transport', () => ({
  sendEmail: async (m: Record<string, unknown>) => {
    sent.push(m);
    if (sendDelayMs) await new Promise((r) => setTimeout(r, sendDelayMs));
    return sendOk ? { success: true, error: null } : { success: false, error: 'down', attempted: sendAttempted };
  },
}));

const collab = await import('@/lib/collab');
const relay = await import('@/lib/collab-relay');
const { purgeCollab } = await import('@/lib/collab-purge');
const { sniffImage } = await import('@/lib/etsy-import');
const { sweepCardPhotos } = await import('@/lib/card-purge');
const cardPhotoRoute = await import('@/app/makers/photo/[...key]/route');
const cards = await import('@/lib/market-cards');
const { boardIdentity } = await import('@/lib/collab-wiring');
const linkRoute = await import('@/app/api/publish/card/link/route');
const signinRoute = await import('@/app/api/publish/card/signin/route');
const cardRoute = await import('@/app/api/publish/card/route');
const owner = await import('@/lib/publish-owner');
const { setSiteKey } = await import('@/lib/site');
const { showcaseAllows, showcaseGate, showcaseSitemap, withCollabHeaders, withOwnerAdminHeaders, LHD_SWITCHER } = await import('@/lib/showcase');
const { isCraft } = await import('@/lib/market-crafts');
const makerRoute = await import('@/app/api/makers/collab/route');
const photoRoute = await import('@/app/api/makers/collab/photo/[id]/route');
const ownerRoute = await import('@/app/api/publish/owner/collab/route');
const { default: BoardPage } = await import('@/app/makers/collab/page');
const { default: PostPage } = await import('@/app/makers/collab/p/[id]/page');
const { default: AdminPage } = await import('@/app/(admin)/admin/collab/page');

const ORIGIN = 'https://publish.lefthanddev.com';
const SESSION = 's'.repeat(48);
const NOW = new Date('2026-12-11T18:00:00Z');

// The made-up makers: two listed hosted shops, a listed card, a pending card, a hidden shop.
const CANDLES = { id: 1, email: 'pat@testcandles.example' };
const WOOD = { id: 2, email: 'sam@testwoodshop.example' };
const CARD = { id: 3, email: 'kim@cards.example' };
const PENDING = { id: 4, email: 'lee@cards.example' };
const HIDDEN = { id: 5, email: 'ash@testdiner.example' };

function migrated(): DatabaseSync {
  const db = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) db.exec(readFileSync(path.join(dir, f), 'utf8'));
  return db;
}

function seed(db: DatabaseSync) {
  db.exec(TEST_LEDGER_SQL);
  db.exec(`
    INSERT OR REPLACE INTO hosted_sites (site_key, client, editor_email, status) VALUES
      ('testcandles', 'Test Candle Co', '${CANDLES.email}', 'customer'),
      ('testwoodshop', 'Test Wood Shop', '${WOOD.email}', 'customer'),
      ('testdiner', 'Test Beer Garden', '${HIDDEN.email}', 'customer');
    INSERT INTO makers (id, slug, kind, site_key, name, craft, shop_url, status, approved_at) VALUES
      (1, 'testcandles', 'hosted', 'testcandles', 'Test Candle Co', 'candles', 'https://testcandles.lefthanddev.com', 'listed', '2026-12-01'),
      (2, 'testwoodshop', 'hosted', 'testwoodshop', 'Test Wood Shop', 'wood', 'https://testwoodshop.lefthanddev.com', 'listed', '2026-12-01'),
      (5, 'testdiner', 'hosted', 'testdiner', 'Test Beer Garden', 'other', 'https://testdiner.lefthanddev.com', 'hidden', '2026-12-01');
    INSERT INTO makers (id, slug, kind, owner_email, name, craft, shop_url, status, approved_at) VALUES
      (3, 'kim-clay', 'card', '${CARD.email}', 'Kim Clay', 'ceramics', 'https://shop.example/kimclay', 'listed', '2026-12-01'),
      (4, 'lee-paper', 'card', '${PENDING.email}', 'Lee Paper', 'paper', 'https://shop.example/leepaper', 'pending', NULL);
  `);
}

const rows = (sql: string) => current.prepare(sql).all();
const CARD_IDS = new Set([CARD.id, PENDING.id]);
/**
 * Signs this browser in through the free cards' real session (lib/market-cards.ts startSession): a card maker's
 * session for a card row, a hosted owner's board-only session (its maker row) for a hosted shop. null: signed out.
 */
const as = async (m: { id: number; email: string } | null) => {
  cookieHeader = m ? (await cards.startSession(d1(current), m.email, undefined, CARD_IDS.has(m.id) ? null : m.id)).split(';')[0] : '';
};
const access = async () => collab.boardAccess(d1(current), await boardIdentity(d1(current), cookieHeader));
const inMaker = async (m: { id: number; email: string }) => {
  const a = await collab.boardAccess(d1(current), { makerId: m.id, email: m.email });
  if (a.state !== 'in') throw new Error(`not in: ${a.state}`);
  return a.maker;
};

/** A form POST to a route, with its size and origin, as a browser sends it. */
async function formReq(url: string, fields: Record<string, string | string[] | File>, origin = ORIGIN): Promise<Request> {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const x of Array.isArray(v) ? v : [v]) fd.append(k, x);
  const draft = new Request(url, { method: 'POST', body: fd });
  const body = await draft.arrayBuffer();
  return new Request(url, { method: 'POST', body, headers: { 'content-type': draft.headers.get('content-type')!, 'content-length': String(body.byteLength), origin, ...(cookieHeader ? { cookie: cookieHeader } : {}) } });
}
const act = async (fields: Record<string, string | string[] | File>, origin = ORIGIN) => makerRoute.POST(await formReq(`${ORIGIN}/api/makers/collab`, fields, origin));
const where = (res: Response) => res.headers.get('location') ?? '';
const newPost = (title = 'Wooden bases for my candles', crafts: string[] = ['wood']) => act({ action: 'post', title, body: 'About 40 bases, round, for jars.', crafts });

/** A post straight in the table (for states the routes take time to reach). */
function insertPost(makerId: number, title: string, extra: Partial<{ status: string; closed_at: string; reported_at: string; photo_key: string; created_at: string }> = {}) {
  const r = current
    .prepare(`INSERT INTO collab_posts (maker_id, title, body, crafts, status, closed_at, reported_at, photo_key, created_at, updated_at) VALUES (?, ?, 'A few lines.', 'wood', ?, ?, ?, ?, ?, ?) RETURNING id`)
    .all(makerId, title, extra.status ?? 'open', extra.closed_at ?? null, extra.reported_at ?? null, extra.photo_key ?? null, extra.created_at ?? NOW.toISOString(), NOW.toISOString());
  return Number(r[0].id);
}

const html = async (el: Promise<React.ReactElement> | React.ReactElement) => renderToStaticMarkup(await el);
const board = (q: Record<string, string> = {}) => html(BoardPage({ searchParams: Promise.resolve(q) }));
const postPage = (id: number, q: Record<string, string> = {}) => html(PostPage({ params: Promise.resolve({ id: String(id) }), searchParams: Promise.resolve(q) }));

beforeEach(() => {
  current = migrated();
  seed(current);
  setSiteKey('showcase');
  sent.length = 0;
  sendOk = true;
  sendAttempted = true;
  sendDelayMs = 0;
  bucket = null;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  setSiteKey(undefined);
  cookieHeader = '';
});

describe('who may use the board', () => {
  it('lets in only a listed maker, signed in with the address publiSH ties to that maker', async () => {
    await as(null);
    expect((await access()).state).toBe('out');
    await as(CANDLES);
    expect(await access()).toMatchObject({ state: 'in', maker: { id: 1, name: 'Test Candle Co', email: CANDLES.email } });
    await as(CARD);
    expect(await access()).toMatchObject({ state: 'in', maker: { id: 3, kind: 'card' } });
    await as(PENDING);
    expect((await access()).state).toBe('not_approved');
    await as(HIDDEN);
    expect((await access()).state).toBe('not_approved');
    // A link sent to someone else's address, or for another maker's row, is no sign-in at all.
    await as({ id: CANDLES.id, email: WOOD.email });
    expect((await access()).state).toBe('out');
    // The ledger address changed after the link was sent: out at once.
    current.exec(`UPDATE hosted_sites SET editor_email = 'new@testcandles.example' WHERE site_key = 'testcandles'`);
    await as(CANDLES);
    expect((await access()).state).toBe('out');
  });

  it('never ties a preview’s made-up editor address to a maker', async () => {
    current.exec(`UPDATE hosted_sites SET editor_email = 'testcandles@preview.lefthanddev.com' WHERE site_key = 'testcandles'`);
    await as({ id: CANDLES.id, email: 'testcandles@preview.lefthanddev.com' });
    expect((await access()).state).toBe('out');
    expect(await cards.hostedShopsForEmail(d1(current), 'testcandles@preview.lefthanddev.com')).toEqual([]);
  });

  it('finds the hosted shops for a sign-in address in any status, one row each, and nothing for an unknown one', async () => {
    expect(await cards.hostedShopsForEmail(d1(current), ' PAT@testcandles.example ')).toEqual([{ id: 1, name: 'Test Candle Co', status: 'listed' }]);
    expect(await cards.hostedShopsForEmail(d1(current), HIDDEN.email)).toEqual([{ id: 5, name: 'Test Beer Garden', status: 'hidden' }]);
    expect(await cards.hostedShopsForEmail(d1(current), 'nobody@example.com')).toEqual([]);
  });

  it('a blocked maker is told so, and their directory listing is left alone', async () => {
    await collab.blockMaker(d1(current), WOOD.id);
    await as(WOOD);
    expect((await access()).state).toBe('blocked');
    expect(rows(`SELECT status FROM makers WHERE id = 2`)[0].status).toBe('listed');
  });

  it('shows signed-out, pending, hidden and blocked visitors only the sign-in prompt, never a post', async () => {
    insertPost(WOOD.id, 'Ceramic lids for wooden boxes');
    await collab.blockMaker(d1(current), CARD.id);
    for (const who of [null, PENDING, HIDDEN, CARD]) {
      await as(who);
      const page = await board();
      expect(page).not.toContain('Ceramic lids');
      expect(page).not.toContain('Post an idea');
      expect(page).toMatch(/For makers in the directory|Not open to you yet|The board is closed to you/);
      const one = await postPage(1);
      expect(one).not.toContain('Ceramic lids');
    }
    await as(null);
    expect(await board()).toContain('href="/makers/new"');
  });

  it('shows an approved maker the open ideas of others, with the intro and the post form', async () => {
    insertPost(WOOD.id, 'Ceramic lids for wooden boxes');
    insertPost(CANDLES.id, 'My own idea');
    await as(CANDLES);
    const page = await board();
    expect(page).toContain('Looking for a woodworker to make bases for your candles? Post it here.');
    expect(page).toContain('Ceramic lids for wooden boxes');
    expect(page).toContain('Post an idea');
    // Their own posts sit under "Your posts", not among the open ideas of others.
    expect(page).toContain('Your posts');
    // Without the photo bucket the form takes no photo.
    expect(page).not.toContain('type="file"');
  });

  it('keeps the board out of the sitemap and search engines, and lets its pages and its one POST through', async () => {
    expect(showcaseAllows('/makers/collab')).toBe(true);
    expect(showcaseAllows('/makers/collab/p/12')).toBe(true);
    expect(showcaseAllows('/api/makers/collab/photo/12')).toBe(true);
    expect(showcaseAllows('/makers/collab/p/abc')).toBe(false);
    expect(showcaseSitemap(['testcandles'])).not.toContain('collab');
    expect(isCraft('collab')).toBe(false);
    expect(showcaseGate(new Request(`${ORIGIN}/api/makers/collab`, { method: 'POST' }))).toBeNull();
    expect(showcaseGate(new Request(`${ORIGIN}/api/publish/owner/collab`, { method: 'POST' }))).toBeNull();
    expect(showcaseGate(new Request(`${ORIGIN}/admin/collab`))).toBeNull();
    for (const p of ['/makers/collab', '/makers/collab/p/3', '/api/makers/collab/photo/3', '/api/makers/collab']) {
      const res = withCollabHeaders(new Request(`${ORIGIN}${p}`), new Response('x'));
      expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      expect(res.headers.get('cache-control')).toBe('private, no-store');
    }
    expect(withCollabHeaders(new Request(`${ORIGIN}/makers`), new Response('x')).headers.get('x-robots-tag')).toBeNull();
    // The Collab tab gets the owner pages' headers: private, and the app switcher allowed by its policy.
    const tab = withOwnerAdminHeaders(new Request(`${ORIGIN}/admin/collab`), new Response('x', { headers: { 'content-security-policy': "script-src 'self'" } }));
    expect(tab.headers.get('cache-control')).toBe('private, no-store');
    expect(tab.headers.get('content-security-policy')).toContain(new URL(LHD_SWITCHER.src).origin);
  });

  it('is a 404 on every site but publiSH’s own', async () => {
    setSiteKey('testcandles');
    await as(CANDLES);
    await expect(board()).rejects.toThrow();
    expect((await newPost()).status).toBe(404);
  });
});

describe('hosted owners sign in with the emailed link', () => {
  let ipSeq = 0;
  /** Asks for a link on /makers/new, as the form does: the HTTP answer, and the email sent (if any). */
  async function askLink(email: string, ip = `198.51.100.${++ipSeq}`) {
    const before = sent.length;
    const fd = new FormData();
    fd.set('email', email);
    const res = await linkRoute.POST(new Request(`${ORIGIN}/api/publish/card/link`, { method: 'POST', body: fd, headers: { origin: ORIGIN, 'cf-connecting-ip': ip } }));
    const mail = sent.slice(before)[0] as { to: string; subject: string; text: string; html: string; kind: string; replyTo?: string } | undefined;
    return { status: res.status, location: where(res), mail };
  }
  const tokenOf = (mail: { text: string }) => /#t=([A-Za-z0-9_-]+)/.exec(mail.text)![1];
  /** Uses the emailed link: where it opens, and the session cookie it sets. */
  async function openLink(mail: { text: string }) {
    const fd = new FormData();
    fd.set('token', tokenOf(mail));
    const res = await signinRoute.POST(new Request(`${ORIGIN}/api/publish/card/signin`, { method: 'POST', body: fd, headers: { origin: ORIGIN, 'cf-connecting-ip': '198.51.100.200' } }));
    return { location: where(res), cookie: (res.headers.get('set-cookie') ?? '').split(';')[0] };
  }
  /** The email with its one-time link taken out, so two can be compared. */
  const shape = (m: { to: string; subject: string; text: string; html: string; kind: string; replyTo?: string }) => ({
    subject: m.subject,
    kind: m.kind,
    replyTo: m.replyTo,
    text: m.text.replace(/#t=[A-Za-z0-9_-]+/g, '#t=TOKEN'),
    html: m.html.replace(/#t=[A-Za-z0-9_-]+/g, '#t=TOKEN'),
  });

  it('a known ledger address gets a link that opens the board as that shop', async () => {
    const asked = await askLink(CANDLES.email);
    expect(asked).toMatchObject({ status: 303, location: `${ORIGIN}/makers/new?sent=1` });
    expect(asked.mail!.to).toBe(CANDLES.email);
    expect(asked.mail!.kind).toBe('card_signin');
    const used = await openLink(asked.mail!);
    expect(used.location).toBe(`${ORIGIN}/makers/collab`);
    cookieHeader = used.cookie;
    expect(await access()).toMatchObject({ state: 'in', maker: { id: CANDLES.id, kind: 'hosted', email: CANDLES.email } });
    const page = await board();
    expect(page).toContain('Signed in as Test Candle Co.');
    expect(page).toContain('Post an idea');
    // ...and it really works: a post goes up as that shop.
    expect(where(await newPost())).toContain('did=posted');
    expect(rows('SELECT maker_id FROM collab_posts')).toEqual([{ maker_id: CANDLES.id }]);
    // The link works once.
    expect((await openLink(asked.mail!)).location).toBe(`${ORIGIN}/makers/new?error=link`);
  });

  it('an unknown address gets the same answer and the same email, and its link opens a card, not the board', async () => {
    const known = await askLink(CANDLES.email);
    const unknown = await askLink('nobody@example.com');
    expect(unknown.status).toBe(known.status);
    expect(unknown.location).toBe(known.location);
    expect(shape(unknown.mail!)).toEqual(shape(known.mail!));
    const used = await openLink(unknown.mail!);
    expect(used.location).toBe(`${ORIGIN}/makers/card`);
    cookieHeader = used.cookie;
    expect((await access()).state).toBe('out');
    expect(await board()).toContain('For makers in the directory');
  });

  it('keeps the same limits for a known and an unknown address', async () => {
    const tries = async (email: string) => {
      const out: string[] = [];
      for (let i = 0; i < 5; i++) out.push((await askLink(email)).location);
      return out;
    };
    const k = await tries(WOOD.email);
    const u = await tries('nobody@example.com');
    expect(k).toEqual(u);
    expect(k.filter((l) => l.endsWith('error=busy'))).toHaveLength(5 - 3);
  });

  it('never counts a preview’s made-up address', async () => {
    current.exec(`UPDATE hosted_sites SET editor_email = 'testcandles@preview.lefthanddev.com' WHERE site_key = 'testcandles'`);
    const asked = await askLink('testcandles@preview.lefthanddev.com');
    expect(asked.location).toBe(`${ORIGIN}/makers/new?sent=1`);
    expect(rows('SELECT maker_id FROM card_logins')).toEqual([{ maker_id: null }]);
    const used = await openLink(asked.mail!);
    expect(used.location).toBe(`${ORIGIN}/makers/card`);
    cookieHeader = used.cookie;
    expect((await access()).state).toBe('out');
  });

  it('a hidden shop’s owner gets a board-only link (never a card), and the board says it opens once the shop is approved', async () => {
    const asked = await askLink(HIDDEN.email);
    expect(asked.location).toBe(`${ORIGIN}/makers/new?sent=1`);
    expect(rows('SELECT maker_id FROM card_logins')).toEqual([{ maker_id: HIDDEN.id }]);
    const used = await openLink(asked.mail!);
    expect(used.location).toBe(`${ORIGIN}/makers/collab`);
    cookieHeader = used.cookie;
    expect((await access()).state).toBe('not_approved');
    expect(await board()).toContain('You’ll be able to use the board once your shop is approved.');
    expect(await cards.sessionEmail(d1(current), cookieHeader)).toBeNull();
  });

  it('a hosted owner never gets a card: no card page, no saving, no photos, no deleting', async () => {
    const used = await openLink((await askLink(CANDLES.email)).mail!);
    cookieHeader = used.cookie;
    expect(await cards.sessionEmail(d1(current), cookieHeader)).toBeNull();
    const json = (url: string, body: unknown) =>
      new Request(url, { method: 'POST', body: JSON.stringify(body), headers: { origin: ORIGIN, cookie: cookieHeader, 'content-type': 'application/json' } });
    const res = await cardRoute.POST(json(`${ORIGIN}/api/publish/card`, { name: 'Taken over', craft: 'candles', shopUrl: 'https://shop.example/x', toolsNote: 'Hands', pieces: [] }));
    expect(res.status).toBe(401);
    expect(rows(`SELECT COUNT(*) AS n FROM makers WHERE kind = 'card' AND owner_email = '${CANDLES.email}'`)[0].n).toBe(0);
  });

  it('when one address has a card and a hosted shop, the card wins: the link opens the card, and the board as the card', async () => {
    current.exec(`UPDATE makers SET owner_email = '${CANDLES.email}' WHERE id = ${CARD.id}`);
    const asked = await askLink(CANDLES.email);
    expect(rows('SELECT maker_id FROM card_logins')).toEqual([{ maker_id: null }]);
    const used = await openLink(asked.mail!);
    expect(used.location).toBe(`${ORIGIN}/makers/card`);
    cookieHeader = used.cookie;
    expect(await cards.sessionEmail(d1(current), cookieHeader)).toBe(CANDLES.email);
    expect(await access()).toMatchObject({ state: 'in', maker: { id: CARD.id, kind: 'card' } });
  });

  it('a hosted owner whose ledger address changes is out at once', async () => {
    cookieHeader = (await openLink((await askLink(WOOD.email)).mail!)).cookie;
    expect((await access()).state).toBe('in');
    current.exec(`UPDATE hosted_sites SET editor_email = 'new@testwoodshop.example' WHERE site_key = 'testwoodshop'`);
    expect((await access()).state).toBe('out');
  });

  // Review finding 7: a pending (or hidden) shop's owner could start a card with the shop's address, and that card
  // would then win for good and lock the shop off the board.
  it('a pending shop’s address never gets a card link, so the shop can’t be locked off the board; same answer to the visitor', async () => {
    const MAX = { id: 6, email: 'max@testpending.example' };
    current.exec(`
      INSERT OR REPLACE INTO hosted_sites (site_key, client, editor_email, status) VALUES ('testpending', 'Test Pending Shop', '${MAX.email}', 'customer');
      INSERT INTO makers (id, slug, kind, site_key, name, craft, shop_url, status) VALUES (6, 'testpending', 'hosted', 'testpending', 'Test Pending Shop', 'wood', 'https://testpending.lefthanddev.com', 'pending');
    `);
    const pending = await askLink(MAX.email);
    const unknown = await askLink('nobody@example.com');
    expect(pending.location).toBe(unknown.location);
    expect(shape(pending.mail!)).toEqual(shape(unknown.mail!));
    expect(rows(`SELECT maker_id FROM card_logins WHERE email = '${MAX.email}'`)).toEqual([{ maker_id: MAX.id }]);
    const used = await openLink(pending.mail!);
    expect(used.location).toBe(`${ORIGIN}/makers/collab`);
    cookieHeader = used.cookie;
    expect(await board()).toContain('You’ll be able to use the board once your shop is approved.');
    // No card with the shop's address.
    const res = await cardRoute.POST(
      new Request(`${ORIGIN}/api/publish/card`, {
        method: 'POST',
        body: JSON.stringify({ name: 'Grab', craft: 'wood', shopUrl: 'https://shop.example/x', toolsNote: 'Hands', pieces: [] }),
        headers: { origin: ORIGIN, cookie: cookieHeader, 'content-type': 'application/json' },
      })
    );
    expect(res.status).toBe(401);
    expect(rows(`SELECT COUNT(*) AS n FROM makers WHERE kind = 'card' AND owner_email = '${MAX.email}'`)[0].n).toBe(0);
    // Approved: the same session is on the board as the shop.
    current.exec(`UPDATE makers SET status = 'listed' WHERE id = 6`);
    expect(await access()).toMatchObject({ state: 'in', maker: { id: MAX.id, kind: 'hosted' } });
  });

  // Review finding 8: several shops on one address.
  it('several shops on one address: a listed one signs in (lowest id first), and the board names the others', async () => {
    current.exec(`UPDATE hosted_sites SET editor_email = '${CANDLES.email}' WHERE site_key IN ('testwoodshop', 'testdiner')`);
    cookieHeader = (await openLink((await askLink(CANDLES.email)).mail!)).cookie;
    expect(await access()).toMatchObject({ state: 'in', maker: { id: CANDLES.id } });
    const page = await board();
    expect(page).toContain('Signed in as Test Candle Co.');
    expect(page).toContain('Your email also belongs to Test Wood Shop, Test Beer Garden. The board signs in one shop per email address, so you post and answer as Test Candle Co.');
    // The lowest id isn't listed: the listed one signs in instead.
    current.exec(`UPDATE makers SET status = 'hidden' WHERE id = 1`);
    cookieHeader = (await openLink((await askLink(CANDLES.email)).mail!)).cookie;
    expect(await access()).toMatchObject({ state: 'in', maker: { id: WOOD.id } });
    expect(await board()).toContain('Your email also belongs to Test Candle Co, Test Beer Garden.');
    // One shop alone on its address: no such line.
    current.exec(`UPDATE hosted_sites SET editor_email = '${WOOD.email}' WHERE site_key = 'testwoodshop'`);
    await as(WOOD);
    expect(await board()).not.toContain('Your email also belongs to');
  });

  // Review finding 6: code shipped before migration 0094 must not sign every card maker out.
  it('before migration 0094, card sign-in works as it did (no maker_id column), and other errors still throw', async () => {
    const dir = path.join(process.cwd(), 'migrations');
    current = openMemoryDb();
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql') && n !== '0094_collab_board.sql').sort()) current.exec(readFileSync(path.join(dir, f), 'utf8'));
    seed(current);
    expect(rows(`SELECT name FROM pragma_table_info('card_sessions')`).map((r) => r.name)).not.toContain('maker_id');
    for (const email of [CARD.email, 'nobody@example.com']) {
      const asked = await askLink(email);
      expect(asked.location).toBe(`${ORIGIN}/makers/new?sent=1`);
      const used = await openLink(asked.mail!);
      // A plain card sign-in, as before the board.
      expect(used.location).toBe(`${ORIGIN}/makers/card`);
      expect(await cards.sessionEmail(d1(current), used.cookie)).toBe(email);
    }
    expect(cards.noMakerColumn(new Error('D1_ERROR: no such column: maker_id: SQLITE_ERROR'))).toBe(true);
    expect(cards.noMakerColumn(new Error('table card_logins has no column named maker_id'))).toBe(true);
    expect(cards.noMakerColumn(new Error('D1_ERROR: database is locked'))).toBe(false);
  });

  it('before migration 0094, a hosted shop’s address gets the same answer and email but a link that opens no card', async () => {
    const dir = path.join(process.cwd(), 'migrations');
    current = openMemoryDb();
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql') && n !== '0094_collab_board.sql').sort()) current.exec(readFileSync(path.join(dir, f), 'utf8'));
    seed(current);
    expect(rows(`SELECT name FROM pragma_table_info('card_logins')`).map((r) => r.name)).not.toContain('maker_id');
    const known = await askLink(CANDLES.email);
    const unknown = await askLink('nobody@example.com');
    expect(known.status).toBe(unknown.status);
    expect(known.location).toBe(`${ORIGIN}/makers/new?sent=1`);
    expect(known.location).toBe(unknown.location);
    expect(shape(known.mail!)).toEqual(shape(unknown.mail!));
    expect(known.mail!.to).toBe(CANDLES.email);
    // Nothing is stored for the shop's address, so its link opens nothing: no card session, so no card.
    expect(rows(`SELECT COUNT(*) AS n FROM card_logins WHERE email = '${CANDLES.email}'`)[0].n).toBe(0);
    const used = await openLink(known.mail!);
    expect(used.location).toBe(`${ORIGIN}/makers/new?error=link`);
    expect(used.cookie).toBe('');
    expect(rows(`SELECT COUNT(*) AS n FROM card_sessions WHERE email = '${CANDLES.email}'`)[0].n).toBe(0);
    // The unknown address still gets its plain card link, as before.
    expect((await openLink(unknown.mail!)).location).toBe(`${ORIGIN}/makers/card`);
  });
});

describe('posting', () => {
  it('posts at once for an approved maker; refuses pending, hidden, blocked and signed-out visitors', async () => {
    await as(CANDLES);
    const res = await newPost();
    expect(res.status).toBe(303);
    expect(where(res)).toMatch(/\/makers\/collab\/p\/\d+\?did=posted$/);
    expect(rows('SELECT maker_id, title, crafts, status FROM collab_posts')).toEqual([{ maker_id: 1, title: 'Wooden bases for my candles', crafts: 'wood', status: 'open' }]);
    await collab.blockMaker(d1(current), CARD.id);
    for (const who of [null, PENDING, HIDDEN, CARD]) {
      await as(who);
      const r = await newPost('Should not appear');
      expect(where(r)).toBe(`${ORIGIN}/makers/collab`);
    }
    expect(rows(`SELECT COUNT(*) AS n FROM collab_posts`)[0].n).toBe(1);
  });

  it('refuses a post from another origin', async () => {
    await as(CANDLES);
    expect((await act({ action: 'post', title: 'x', crafts: 'wood' }, 'https://evil.example')).status).toBe(403);
    expect(rows(`SELECT COUNT(*) AS n FROM collab_posts`)[0].n).toBe(0);
  });

  it('keeps text plain and capped, and only the 8 crafts', async () => {
    await as(CANDLES);
    expect(where(await act({ action: 'post', title: '   ', crafts: 'wood' }))).toContain('error=title');
    expect(where(await act({ action: 'post', title: 'Bases', crafts: 'lasers' }))).toContain('error=crafts');
    await act({ action: 'post', title: `Bases\r\nfor\tjars ${'x'.repeat(200)}`, body: `line one\r\n\r\n\r\n\r\nline two\u0000 ${'y'.repeat(900)}`, crafts: ['wood', 'lasers', 'wood', 'ceramics'] });
    const r = rows('SELECT title, body, crafts FROM collab_posts')[0] as { title: string; body: string; crafts: string };
    expect(r.title.startsWith('Bases for jars x')).toBe(true);
    expect(r.title.length).toBe(collab.LIMITS.title);
    expect(r.body.startsWith('line one\n\nline two ')).toBe(true);
    expect(r.body.length).toBe(collab.LIMITS.body);
    expect(r.crafts).toBe('wood,ceramics');
  });

  it('allows a few posts a day per maker', async () => {
    await as(CANDLES);
    for (let i = 0; i < collab.LIMITS.postsPerDay; i++) expect(where(await newPost(`Idea ${i}`))).toContain('did=posted');
    expect(where(await newPost('One too many'))).toContain('error=rate');
    // Deleting a post doesn't make room for another the same day.
    const one = rows(`SELECT id FROM collab_posts LIMIT 1`)[0].id;
    expect(where(await act({ action: 'delete', id: String(one) }))).toContain('did=deleted');
    expect(where(await newPost('After a delete'))).toContain('error=rate');
    // A day later there is room again (with a fresh sign-in: the session lasts 2 hours).
    vi.setSystemTime(new Date(NOW.getTime() + 25 * 3600_000));
    await as(CANDLES);
    expect(where(await newPost('Next day'))).toContain('did=posted');
  });

  it('lets a poster edit, close, reopen and delete only their own posts', async () => {
    const mine = insertPost(CANDLES.id, 'Candle bases');
    await as(WOOD);
    expect(where(await act({ action: 'edit', id: String(mine), title: 'Taken over', crafts: 'wood' }))).toContain('error=gone');
    expect(where(await act({ action: 'close', id: String(mine) }))).toContain('error=gone');
    expect(where(await act({ action: 'delete', id: String(mine) }))).toContain('error=gone');
    expect(rows(`SELECT title, status FROM collab_posts WHERE id = ${mine}`)).toEqual([{ title: 'Candle bases', status: 'open' }]);

    await as(CANDLES);
    expect(where(await act({ action: 'edit', id: String(mine), title: 'Candle bases, walnut', crafts: ['wood', 'other'] }))).toContain('did=saved');
    expect(where(await act({ action: 'close', id: String(mine) }))).toContain('did=closed');
    expect(rows(`SELECT title, crafts, status, closed_at FROM collab_posts WHERE id = ${mine}`)).toEqual([{ title: 'Candle bases, walnut', crafts: 'wood,other', status: 'closed', closed_at: NOW.toISOString() }]);
    expect(where(await act({ action: 'reopen', id: String(mine) }))).toContain('did=reopened');
    expect(rows(`SELECT status, closed_at FROM collab_posts WHERE id = ${mine}`)).toEqual([{ status: 'open', closed_at: null }]);
    expect(where(await act({ action: 'delete', id: String(mine) }))).toContain('did=deleted');
    expect(rows(`SELECT COUNT(*) AS n FROM collab_posts`)[0].n).toBe(0);
  });

  it('takes one real photo, serves it only to approved makers, and deletes it with the post', async () => {
    bucket = memBucket();
    await as(CANDLES);
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    const res = await act({ action: 'post', title: 'Bases', crafts: 'wood', photo: new File([png], 'sketch.png', { type: 'image/png' }) });
    const id = Number(/p\/(\d+)/.exec(where(res))![1]);
    const key = rows(`SELECT photo_key FROM collab_posts WHERE id = ${id}`)[0].photo_key as string;
    expect(key).toMatch(/^collab\/1\/[0-9a-f]{24}\.png$/);
    expect(bucket.store.has(key)).toBe(true);

    const get = () => photoRoute.GET(new Request(`${ORIGIN}/api/makers/collab/photo/${id}`, { headers: cookieHeader ? { cookie: cookieHeader } : {} }), { params: Promise.resolve({ id: String(id) }) });
    await as(WOOD);
    const ok = await get();
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toBe('image/png');
    expect(ok.headers.get('cache-control')).toBe('private, no-store');
    for (const who of [null, PENDING]) {
      await as(who);
      expect((await get()).status).toBe(404);
    }

    // A file that only claims to be a photo is refused, and nothing is stored.
    await as(CANDLES);
    const fake = new File([new TextEncoder().encode('<svg onload=alert(1)>')], 'x.png', { type: 'image/png' });
    expect(where(await act({ action: 'post', title: 'Fake', crafts: 'wood', photo: fake }))).toContain('error=photo_type');
    expect(bucket.store.size).toBe(1);
    expect(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');

    // The free cards' photo route (public while a listed card uses a photo) never serves a board photo, not even to
    // a signed-in maker; and the cards' daily sweep, which lists only cards/, leaves it where it is.
    for (const who of [CANDLES, CARD, null]) {
      await as(who);
      const viaCards = await cardPhotoRoute.GET(new Request(`${ORIGIN}/makers/photo/${key}`, { headers: cookieHeader ? { cookie: cookieHeader } : {} }), { params: Promise.resolve({ key: key.split('/') }) });
      expect(viaCards.status).toBe(404);
    }
    await sweepCardPhotos(d1(current), bucket as unknown as R2Bucket, Math.floor(NOW.getTime() / 1000));
    expect(bucket.store.has(key)).toBe(true);

    await as(CANDLES);
    await act({ action: 'delete', id: String(id) });
    expect(bucket.store.size).toBe(0);
  });
});

describe('reports', () => {
  it('hides a reported post from everyone but its poster, once per maker, until the owner restores it', async () => {
    const id = insertPost(WOOD.id, 'Ceramic lids for wooden boxes');
    await as(WOOD);
    expect(where(await act({ action: 'report', id: String(id) }))).toContain('error=own');
    await as(CANDLES);
    expect(where(await act({ action: 'report', id: String(id) }))).toContain('did=reported');
    expect(rows(`SELECT reported_at FROM collab_posts WHERE id = ${id}`)[0].reported_at).toBe(NOW.toISOString());
    // Hidden from the reporter and everyone else...
    expect(await board()).not.toContain('Ceramic lids');
    await as(CARD);
    expect(await board()).not.toContain('Ceramic lids');
    expect(await collab.viewPost(d1(current), await inMaker(CARD), id)).toBeNull();
    // ...but its poster still sees it, and is told why.
    await as(WOOD);
    expect(await postPage(id)).toContain('Someone reported this post');
    // The same maker can report it only once.
    await as(CANDLES);
    expect(where(await act({ action: 'report', id: String(id) }))).toContain('did=already');
    expect(rows(`SELECT COUNT(*) AS n FROM collab_reports`)[0].n).toBe(1);

    // The owner restores it: back on the board, and the same maker still can't hide it again.
    expect(await collab.restorePost(d1(current), id)).toBe(true);
    await as(CARD);
    expect(await board()).toContain('Ceramic lids');
    await as(CANDLES);
    expect(where(await act({ action: 'report', id: String(id) }))).toContain('did=already');
    expect(rows(`SELECT reported_at FROM collab_posts WHERE id = ${id}`)[0].reported_at).toBeNull();
    // Another maker can.
    await as(CARD);
    expect(where(await act({ action: 'report', id: String(id) }))).toContain('did=reported');
  });

  it('can’t be used by pending, hidden or blocked makers', async () => {
    const id = insertPost(WOOD.id, 'Lids');
    await collab.blockMaker(d1(current), CARD.id);
    for (const who of [PENDING, HIDDEN, CARD]) {
      await as(who);
      await act({ action: 'report', id: String(id) });
    }
    expect(rows(`SELECT COUNT(*) AS n FROM collab_reports`)[0].n).toBe(0);
    expect(rows(`SELECT reported_at FROM collab_posts`)[0].reported_at).toBeNull();
  });
});

describe('blocks', () => {
  it('hide all of a maker’s posts and stop them posting and replying, until unblocked', async () => {
    const a = insertPost(WOOD.id, 'Lids one');
    insertPost(WOOD.id, 'Lids two');
    const theirs = insertPost(CANDLES.id, 'Candle bases');
    await collab.blockMaker(d1(current), WOOD.id);
    await as(CANDLES);
    const page = await board();
    expect(page).not.toContain('Lids one');
    expect(page).not.toContain('Lids two');
    expect(await relay.sendReply(d1(current), await inMaker(CANDLES), a, 'Hi', ORIGIN)).toBe('gone');
    await as(WOOD);
    expect(where(await newPost('Blocked post'))).toBe(`${ORIGIN}/makers/collab`);
    expect(where(await act({ action: 'reply', id: String(theirs), message: 'Hello' }))).toBe(`${ORIGIN}/makers/collab`);
    expect(sent).toHaveLength(0);
    expect(rows(`SELECT COUNT(*) AS n FROM collab_posts WHERE maker_id = 2`)[0].n).toBe(2);

    await collab.unblockMaker(d1(current), WOOD.id);
    await as(CANDLES);
    expect(await board()).toContain('Lids one');
  });

  it('a maker who leaves the directory loses the board, and their posts stop showing', async () => {
    insertPost(WOOD.id, 'Lids one');
    current.exec(`UPDATE makers SET status = 'hidden', hidden_by = 'owner' WHERE id = 2`);
    await as(CANDLES);
    expect(await board()).not.toContain('Lids one');
    await as(WOOD);
    expect((await access()).state).toBe('not_approved');
  });
});

describe('the owner’s Collab tab', () => {
  const ownerAct = async (fields: Record<string, string>, origin = ORIGIN) => ownerRoute.POST(await formReq(`${ORIGIN}/api/publish/owner/collab`, fields, origin));

  it('needs the owner session and a same-origin request', async () => {
    const id = insertPost(WOOD.id, 'Lids', { reported_at: NOW.toISOString() });
    vi.stubEnv('PUBLISH_OWNER_SESSION_SECRET', SESSION);
    // A maker's sign-in is not the owner's.
    await as(CANDLES);
    expect(where(await ownerAct({ action: 'restore', id: String(id) }))).toBe(`${ORIGIN}/admin?error=signed_out`);
    cookieHeader = (await owner.ownerSessionCookie({ email: 'owner@example.com' }, SESSION)).split(';')[0];
    expect((await ownerAct({ action: 'restore', id: String(id) }, 'https://evil.example')).status).toBe(403);
    expect(rows(`SELECT reported_at FROM collab_posts`)[0].reported_at).not.toBeNull();
    expect(where(await ownerAct({ action: 'restore', id: String(id) }))).toContain('did=restore');
    expect(rows(`SELECT reported_at FROM collab_posts`)[0].reported_at).toBeNull();
  });

  it('lists reported posts, deletes one with its photo, and blocks and unblocks a maker', async () => {
    bucket = memBucket();
    await bucket.put('collab/2/aa.png', new Uint8Array([1]));
    const id = insertPost(WOOD.id, 'Rude post', { reported_at: NOW.toISOString(), photo_key: 'collab/2/aa.png' });
    current.exec(`INSERT INTO collab_reports (post_id, maker_id) VALUES (${id}, 1), (${id}, 3)`);
    vi.stubEnv('PUBLISH_OWNER_SESSION_SECRET', SESSION);
    cookieHeader = (await owner.ownerSessionCookie({ email: 'owner@example.com' }, SESSION)).split(';')[0];
    const page = await html(AdminPage({ searchParams: Promise.resolve({}) }));
    expect(page).toContain('Rude post');
    expect(page).toContain('2 reports');
    expect(page).toContain('Block Test Wood Shop from the board');
    // Any listed maker can be blocked by name, a replier too (replies can't be reported).
    expect(page).toContain('<option value="3">Kim Clay</option>');
    expect(page).not.toContain('<option value="4">');

    expect(where(await ownerAct({ action: 'block', id: String(WOOD.id) }))).toContain('did=block');
    expect(rows(`SELECT maker_id FROM collab_blocks`)).toEqual([{ maker_id: 2 }]);
    expect(await html(AdminPage({ searchParams: Promise.resolve({}) }))).toContain('Unblock');
    expect(where(await ownerAct({ action: 'delete', id: String(id) }))).toContain('did=delete');
    expect(rows(`SELECT COUNT(*) AS n FROM collab_posts`)[0].n).toBe(0);
    expect(rows(`SELECT COUNT(*) AS n FROM collab_reports`)[0].n).toBe(0);
    expect(bucket.store.size).toBe(0);
    expect(where(await ownerAct({ action: 'unblock', id: String(WOOD.id) }))).toContain('did=unblock');
    expect(rows(`SELECT COUNT(*) AS n FROM collab_blocks`)[0].n).toBe(0);
    expect(where(await ownerAct({ action: 'nuke', id: '1' }))).toContain('error=failed');
  });
});

describe('the reply relay', () => {
  it('emails the poster with Reply-To set to the replier, and never shows the poster’s address to the replier', async () => {
    const id = insertPost(WOOD.id, 'Ceramic lids for wooden boxes');
    await as(CARD);
    const page = await postPage(id);
    expect(page).toContain('Your email goes to them so they can write back.');
    expect(page).not.toContain(WOOD.email);
    const res = await act({ action: 'reply', id: String(id), message: 'Hello! I throw stoneware lids.\nHappy to send samples.', replyTo: 'attacker@example.com' });
    expect(where(res)).toBe(`${ORIGIN}/makers/collab/p/${id}?did=sent`);
    expect(where(res)).not.toContain(WOOD.email);
    expect(sent).toHaveLength(1);
    const m = sent[0] as { to: string; replyTo: string; subject: string; text: string; html: string; kind: string };
    expect(m.to).toBe(WOOD.email);
    // From publiSH's own record of the replier, never a form field.
    expect(m.replyTo).toBe(CARD.email);
    expect(m.kind).toBe('collab_reply');
    expect(m.subject).toBe('Kim Clay answered your idea: Ceramic lids for wooden boxes');
    expect(m.text).toContain('Hello! I throw stoneware lids.\nHappy to send samples.');
    expect(m.text).toContain('Their shop: https://shop.example/kimclay');
    expect(m.text).toContain(`${ORIGIN}/makers/m/kim-clay`);
    expect(m.html).toContain('Kim Clay');
    // Only who replied to which post, and when: never the message.
    expect(rows('SELECT post_id, maker_id, created_at FROM collab_replies')).toEqual([{ post_id: id, maker_id: CARD.id, created_at: NOW.toISOString() }]);
    expect(rows(`SELECT name FROM pragma_table_info('collab_replies')`).map((r) => r.name)).toEqual(['id', 'post_id', 'maker_id', 'created_at']);
  });

  it('refuses a reply to your own post, a closed one, an empty one, and a post you can’t see', async () => {
    const own = insertPost(CARD.id, 'Mine');
    const closed = insertPost(WOOD.id, 'Done', { status: 'closed', closed_at: NOW.toISOString() });
    const reported = insertPost(WOOD.id, 'Reported', { reported_at: NOW.toISOString() });
    const open = insertPost(WOOD.id, 'Open');
    const me = await inMaker(CARD);
    expect(await relay.sendReply(d1(current), me, own, 'Hi', ORIGIN)).toBe('own');
    expect(await relay.sendReply(d1(current), me, closed, 'Hi', ORIGIN)).toBe('closed');
    expect(await relay.sendReply(d1(current), me, reported, 'Hi', ORIGIN)).toBe('gone');
    expect(await relay.sendReply(d1(current), me, 9999, 'Hi', ORIGIN)).toBe('gone');
    expect(await relay.sendReply(d1(current), me, open, ' \n\u0000 ', ORIGIN)).toBe('empty');
    await as(CARD);
    expect(where(await act({ action: 'reply', id: String(own), message: 'Hi' }))).toContain('error=own');
    for (const who of [null, PENDING, HIDDEN]) {
      await as(who);
      expect(where(await act({ action: 'reply', id: String(open), message: 'Hi' }))).toBe(`${ORIGIN}/makers/collab`);
    }
    expect(sent).toHaveLength(0);
  });

  it('keeps to the limits per maker, per post and per pair, and logs nothing for a send that failed before going out', async () => {
    const posts = Array.from({ length: 12 }, (_, i) => insertPost(WOOD.id, `Idea ${i}`));
    const me = await inMaker(CANDLES);
    sendOk = false;
    sendAttempted = false;
    expect(await relay.sendReply(d1(current), me, posts[0], 'Hi', ORIGIN)).toBe('failed');
    expect(rows(`SELECT COUNT(*) AS n FROM collab_replies`)[0].n).toBe(0);
    sendOk = true;
    expect(await relay.sendReply(d1(current), me, posts[0], 'Hi', ORIGIN)).toBe('sent');
    expect(await relay.sendReply(d1(current), me, posts[0], 'Again', ORIGIN)).toBe('rate_pair');
    for (let i = 1; i < collab.LIMITS.repliesPerMakerDay; i++) expect(await relay.sendReply(d1(current), me, posts[i], 'Hi', ORIGIN)).toBe('sent');
    expect(await relay.sendReply(d1(current), me, posts[11], 'Hi', ORIGIN)).toBe('rate_maker');

    // Per post, from everyone: the log filled straight in (rows from other makers).
    const busy = posts[11];
    for (let i = 0; i < collab.LIMITS.repliesPerPostDay; i++) current.prepare('INSERT INTO collab_replies (post_id, maker_id, created_at) VALUES (?, 5, ?)').run(busy, NOW.toISOString());
    expect(await relay.sendReply(d1(current), await inMaker(CARD), busy, 'Hi', ORIGIN)).toBe('rate_post');
  });

  it('is safe against header injection in every field', async () => {
    const id = insertPost(WOOD.id, 'Lids\r\nBcc: victim@example.com');
    current.exec(`UPDATE makers SET name = 'Kim\r\nBcc: other@example.com' WHERE id = 3`);
    await relay.sendReply(d1(current), await inMaker(CARD), id, 'Hi\r\nBcc: third@example.com', ORIGIN);
    const m = sent[0] as { subject: string; replyTo: string; to: string };
    expect(m.subject).not.toMatch(/[\r\n]/);
    expect(m.subject).toBe('Kim Bcc: other@example.com answered your idea: Lids Bcc: victim@example.com');
    expect(m.to).toBe(WOOD.email);
    expect(m.replyTo).toBe(CARD.email);

    // An address publiSH holds that isn't exactly one plain address sends nothing.
    for (const bad of ['kim@cards.example\r\nBcc: x@example.com', 'kim@cards.example, x@example.com', 'Kim <kim@cards.example>', 'kim@cards.example\n']) {
      expect(relay.safeAddress(bad)).toBeNull();
    }
    expect(relay.safeAddress(' kim@cards.example ')).toBe('kim@cards.example');
    current.prepare('UPDATE makers SET owner_email = ? WHERE id = 3').run('kim@cards.example\r\nBcc: x@example.com');
    sent.length = 0;
    const id2 = insertPost(WOOD.id, 'Second');
    expect(await relay.sendReply(d1(current), { id: 3, slug: 'kim-clay', kind: 'card', name: 'Kim', shopUrl: 'https://shop.example/kimclay', email: 'kim@cards.example\r\nBcc: x@example.com' }, id2, 'Hi', ORIGIN)).toBe('no_address');
    expect(sent).toHaveLength(0);
  });
});

describe('migration 0094', () => {
  // 0094 was kept free while 0095 merged first, so a D1 that already has 0095 takes 0094 after it. Both orders, from
  // an empty database, end with the same tables and columns.
  const files = () => readdirSync(path.join(process.cwd(), 'migrations')).filter((n) => n.endsWith('.sql')).sort();
  const apply = (db: DatabaseSync, f: string) => db.exec(readFileSync(path.join(process.cwd(), 'migrations', f), 'utf8'));
  const shape = (db: DatabaseSync) =>
    JSON.stringify(
      db
        .prepare(`SELECT m.name AS t, p.name AS c FROM sqlite_master m JOIN pragma_table_info(m.name) p WHERE m.type = 'table' ORDER BY m.name, p.name`)
        .all()
    );

  it('applies after 0093, and after 0095, from an empty database', () => {
    const all = files();
    expect(all).toContain('0094_collab_board.sql');
    const inOrder = openMemoryDb();
    for (const f of all) apply(inOrder, f);
    const late = openMemoryDb();
    for (const f of all.filter((n) => n !== '0094_collab_board.sql')) apply(late, f);
    apply(late, '0094_collab_board.sql');
    expect(shape(late)).toBe(shape(inOrder));
    for (const t of ['card_logins', 'card_sessions']) expect(late.prepare(`SELECT name FROM pragma_table_info('${t}')`).all().map((r) => r.name)).toContain('maker_id');
    for (const t of ['collab_posts', 'collab_reports', 'collab_replies', 'collab_blocks']) expect(late.prepare(`SELECT name FROM sqlite_master WHERE name = ?`).all(t)).toHaveLength(1);
  });
});

describe('retention', () => {
  it('deletes closed posts 90 days after they closed, with their photos, and the reply log after 90 days', async () => {
    bucket = memBucket();
    await bucket.put('collab/2/old.png', new Uint8Array([1]));
    const old = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();
    const gone = insertPost(WOOD.id, 'Closed long ago', { status: 'closed', closed_at: old(91), photo_key: 'collab/2/old.png', created_at: old(200) });
    const kept = insertPost(WOOD.id, 'Closed lately', { status: 'closed', closed_at: old(89) });
    const openOld = insertPost(WOOD.id, 'Open for ages', { created_at: old(300) });
    current.prepare('INSERT INTO collab_replies (post_id, maker_id, created_at) VALUES (?, 1, ?), (?, 1, ?)').run(openOld, old(95), openOld, old(10));
    current.prepare('INSERT INTO collab_reports (post_id, maker_id) VALUES (?, 3)').run(gone);
    const r = await purgeCollab(d1(current), bucket as unknown as R2Bucket, NOW);
    expect(r).toEqual({ posts: 1, unlisted: 0, replies: 1, photos: 0 });
    expect(rows('SELECT id FROM collab_posts ORDER BY id').map((x) => x.id)).toEqual([kept, openOld]);
    expect(rows('SELECT COUNT(*) AS n FROM collab_reports')[0].n).toBe(0);
    expect(rows('SELECT COUNT(*) AS n FROM collab_replies')[0].n).toBe(1);
    expect(bucket.store.size).toBe(0);
    // Without the bucket the posts still go.
    insertPost(WOOD.id, 'Closed long ago too', { status: 'closed', closed_at: old(120) });
    expect((await purgeCollab(d1(current), null, NOW)).posts).toBe(1);
  });

  it('removes a maker’s posts with the maker row', async () => {
    insertPost(WOOD.id, 'Lids');
    current.exec('DELETE FROM makers WHERE id = 2');
    expect(rows('SELECT COUNT(*) AS n FROM collab_posts')[0].n).toBe(0);
  });
});

describe('review fixes', () => {
  const ownerIn = async () => {
    vi.stubEnv('PUBLISH_OWNER_SESSION_SECRET', SESSION);
    cookieHeader = (await owner.ownerSessionCookie({ email: 'owner@example.com' }, SESSION)).split(';')[0];
  };
  const getPhoto = (id: number) =>
    photoRoute.GET(new Request(`${ORIGIN}/api/makers/collab/photo/${id}`, { headers: cookieHeader ? { cookie: cookieHeader } : {} }), { params: Promise.resolve({ id: String(id) }) });

  // Finding 1: the limits were a count read before sending and a log row written after, so replies sent together all
  // read 0 and all went.
  it('replies sent at the same moment can’t pass the limits: one per pair, ten per maker', async () => {
    sendDelayMs = 20;
    const one = insertPost(WOOD.id, 'Lids');
    await as(CARD);
    const same = await Promise.all(Array.from({ length: 15 }, () => formReq(`${ORIGIN}/api/makers/collab`, { action: 'reply', id: String(one), message: 'Hi' })));
    const outs = await Promise.all(same.map((r) => makerRoute.POST(r)));
    expect(sent).toHaveLength(1);
    expect(outs.filter((r) => where(r).includes('did=sent'))).toHaveLength(1);
    expect(outs.filter((r) => where(r).includes('error=rate_pair'))).toHaveLength(14);
    expect(rows('SELECT COUNT(*) AS n FROM collab_replies')[0].n).toBe(1);

    sent.length = 0;
    const many = Array.from({ length: 15 }, (_, i) => insertPost(CANDLES.id, `Idea ${i}`));
    const reqs = await Promise.all(many.map((id) => formReq(`${ORIGIN}/api/makers/collab`, { action: 'reply', id: String(id), message: 'Hi' })));
    const outs2 = await Promise.all(reqs.map((r) => makerRoute.POST(r)));
    // One already went today (to WOOD's post), so nine more.
    expect(sent).toHaveLength(collab.LIMITS.repliesPerMakerDay - 1);
    expect(outs2.filter((r) => where(r).includes('error=rate_maker'))).toHaveLength(15 - (collab.LIMITS.repliesPerMakerDay - 1));
    expect(rows(`SELECT COUNT(*) AS n FROM collab_replies WHERE maker_id = ${CARD.id}`)[0].n).toBe(collab.LIMITS.repliesPerMakerDay);
  });

  it('a send that failed before going out gives its place back, even when sent together with others', async () => {
    sendDelayMs = 10;
    sendOk = false;
    sendAttempted = false;
    const id = insertPost(WOOD.id, 'Lids');
    const me = await inMaker(CARD);
    expect(await Promise.all([1, 2, 3].map(() => relay.sendReply(d1(current), me, id, 'Hi', ORIGIN)))).toEqual(expect.arrayContaining(['failed']));
    expect(rows('SELECT COUNT(*) AS n FROM collab_replies')[0].n).toBe(0);
    sendOk = true;
    expect(await relay.sendReply(d1(current), me, id, 'Hi', ORIGIN)).toBe('sent');
  });

  it('a send that was attempted but reported failure keeps its place, so a retry can’t send it twice', async () => {
    const id = insertPost(WOOD.id, 'Lids');
    const me = await inMaker(CARD);
    sendOk = false;
    sendAttempted = true;
    expect(await relay.sendReply(d1(current), me, id, 'Hi', ORIGIN)).toBe('unsure');
    expect(sent.length).toBe(1);
    expect(rows('SELECT COUNT(*) AS n FROM collab_replies')[0].n).toBe(1);
    // The retry is held by the pair limit, so the poster never gets the same reply twice.
    sendOk = true;
    expect(await relay.sendReply(d1(current), me, id, 'Hi', ORIGIN)).toBe('rate_pair');
    expect(sent.length).toBe(1);
    // A send that throws may have reached the provider too: kept.
    const other = insertPost(WOOD.id, 'Bases');
    expect(await relay.sendReply(d1(current), me, other, 'Hi', ORIGIN, NOW, async () => { throw new Error('timeout'); })).toBe('unsure');
    expect(rows(`SELECT COUNT(*) AS n FROM collab_replies WHERE post_id = ${other}`)[0].n).toBe(1);
    // A failure before the send (nothing went out) gives it back.
    const third = insertPost(WOOD.id, 'Wicks');
    expect(await relay.sendReply(d1(current), me, third, 'Hi', ORIGIN, NOW, async () => ({ success: false, attempted: false }))).toBe('failed');
    expect(rows(`SELECT COUNT(*) AS n FROM collab_replies WHERE post_id = ${third}`)[0].n).toBe(0);
    // The replier is told plainly, through the route and on the post.
    await as(CANDLES);
    sendOk = false;
    const fourth = insertPost(WOOD.id, 'Jars');
    expect(where(await act({ action: 'reply', id: String(fourth), message: 'Hi' }))).toBe(`${ORIGIN}/makers/collab/p/${fourth}?error=unsure#reply`);
    expect(await postPage(fourth, { error: 'unsure' })).toContain('It may not have gone through. You can try again tomorrow.');
  });

  // Finding 2a: one maker could hide the whole board by reporting every post.
  it('a maker may report three posts a day, even all at once; the fourth hides nothing', async () => {
    const ids = Array.from({ length: 5 }, (_, i) => insertPost(WOOD.id, `Post ${i}`));
    await as(CANDLES);
    const reqs = await Promise.all(ids.map((id) => formReq(`${ORIGIN}/api/makers/collab`, { action: 'report', id: String(id) })));
    const outs = await Promise.all(reqs.map((r) => makerRoute.POST(r)));
    expect(outs.filter((r) => where(r).includes('did=reported'))).toHaveLength(3);
    expect(outs.filter((r) => where(r).includes('error=rate_report'))).toHaveLength(2);
    expect(rows('SELECT COUNT(*) AS n FROM collab_posts WHERE reported_at IS NOT NULL')[0].n).toBe(3);
    expect(rows('SELECT COUNT(*) AS n FROM collab_reports')[0].n).toBe(3);
    // Another maker still can.
    await as(CARD);
    const left = rows('SELECT id FROM collab_posts WHERE reported_at IS NULL')[0].id;
    expect(where(await act({ action: 'report', id: String(left) }))).toContain('did=reported');
    // The next day there is room again.
    vi.setSystemTime(new Date(NOW.getTime() + 25 * 3600_000));
    await as(CANDLES);
    const last = rows('SELECT id FROM collab_posts WHERE reported_at IS NULL')[0].id;
    expect(where(await act({ action: 'report', id: String(last) }))).toContain('did=reported');
  });

  // Finding 2c: the owner wasn't told a post had been hidden.
  it('emails the owner, once per new report, with only a link to the Collab tab', async () => {
    const id = insertPost(WOOD.id, 'Secret title words');
    await as(CANDLES);
    await act({ action: 'report', id: String(id) });
    expect(sent).toHaveLength(1);
    const m = sent[0] as { to: string; subject: string; text: string; html: string; kind: string; replyTo?: string };
    expect(m).toMatchObject({ to: 'support@lefthanddev.com', kind: 'collab_report', subject: 'A post on the collab board was reported' });
    expect(m.text).toMatch(/Open the Collab tab: https?:\/\/[^\s]+\/admin\/collab/);
    for (const part of [m.subject, m.text, m.html]) {
      expect(part).not.toContain('Secret title words');
      expect(part).not.toContain('Test Candle Co');
      expect(part).not.toContain(CANDLES.email);
    }
    // The same maker again, and a refused report: no more emails.
    await act({ action: 'report', id: String(id) });
    await as(WOOD);
    await act({ action: 'report', id: String(id) });
    expect(sent).toHaveLength(1);
    // A failed alert never undoes the report.
    sendOk = false;
    const id2 = insertPost(WOOD.id, 'Other');
    await as(CARD);
    expect(where(await act({ action: 'report', id: String(id2) }))).toContain('did=reported');
    expect(rows(`SELECT reported_at FROM collab_posts WHERE id = ${id2}`)[0].reported_at).not.toBeNull();
  });

  // Finding 2b + 3: the owner couldn't see who reported, or the photo they were judging.
  it('the Collab tab shows who reported each post, with a Block for each, and the post’s photo', async () => {
    bucket = memBucket();
    await bucket.put('collab/2/p.png', new Uint8Array([0x89, 0x50]), { httpMetadata: { contentType: 'image/png' } });
    const id = insertPost(WOOD.id, 'Rude post', { photo_key: 'collab/2/p.png' });
    await as(CANDLES);
    await act({ action: 'report', id: String(id) });
    // A second report (made before the first hid it from everyone).
    current.prepare('INSERT INTO collab_reports (post_id, maker_id, created_at) VALUES (?, ?, ?)').run(id, CARD.id, new Date(NOW.getTime() + 1000).toISOString());
    await collab.blockMaker(d1(current), CARD.id);
    await ownerIn();
    const page = await html(AdminPage({ searchParams: Promise.resolve({}) }));
    expect(page).toContain('Reported by');
    expect(page).toContain('href="/makers/m/testcandles"');
    expect(page).toContain('Block Test Candle Co');
    expect(page).toContain('href="/makers/m/kim-clay"');
    // Already blocked: said so, no second Block.
    expect(page).not.toContain('Block Kim Clay');
    expect(page).toMatch(/Kim Clay ↗<\/a><span[^>]*>blocked<\/span>/);
    expect(page).toContain(`src="/api/makers/collab/photo/${id}"`);
    const reported = await collab.reportedPosts(d1(current));
    expect(reported[0].reporters).toEqual([
      { id: CANDLES.id, name: 'Test Candle Co', slug: 'testcandles', blocked: false },
      { id: CARD.id, name: 'Kim Clay', slug: 'kim-clay', blocked: true },
    ]);
  });

  it('serves a reported post’s photo to the owner, but not to a signed-out visitor or another maker', async () => {
    bucket = memBucket();
    await bucket.put('collab/2/p.png', new Uint8Array([0x89, 0x50]), { httpMetadata: { contentType: 'image/png' } });
    const id = insertPost(WOOD.id, 'Lids', { photo_key: 'collab/2/p.png' });
    await as(CARD);
    expect((await getPhoto(id)).status).toBe(200);
    await as(CANDLES);
    await act({ action: 'report', id: String(id) });
    // Reported: another maker can't see it any more...
    for (const who of [CARD, CANDLES, null]) {
      await as(who);
      expect((await getPhoto(id)).status).toBe(404);
    }
    // ...the owner can, never cached.
    await ownerIn();
    const res = await getPhoto(id);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(res.headers.get('content-type')).toBe('image/png');
    // A forged owner cookie is nobody.
    cookieHeader = cookieHeader.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A'));
    expect((await getPhoto(id)).status).toBe(404);
    // Only on publiSH's own Worker.
    await ownerIn();
    setSiteKey('testcandles');
    expect((await getPhoto(id)).status).toBe(404);
  });

  // Finding 4a + 4c: deleting a card left its board photos in R2 and its reply emails in the log.
  it('deleting a card deletes its board posts, its collab/<id>/ photos (not collab/<id>0/), and its reply email records', async () => {
    bucket = memBucket();
    current.exec(`INSERT INTO makers (id, slug, kind, owner_email, name, craft, shop_url, status) VALUES (30, 'kim-thirty', 'card', 'thirty@cards.example', 'Thirty', 'wood', 'https://shop.example/30', 'listed')`);
    for (const k of ['collab/3/a.png', 'collab/3/b.png', 'collab/30/c.png', 'collab/31/d.png']) await bucket.put(k, new Uint8Array([1]));
    insertPost(CARD.id, 'Mine', { photo_key: 'collab/3/a.png' });
    const theirs = insertPost(30, 'Theirs', { photo_key: 'collab/30/c.png' });
    current.exec(`INSERT INTO email_log (kind, to_email, success) VALUES
      ('collab_reply', '${CARD.email}', 1), ('card_signin', '${CARD.email}', 1), ('order_confirmation', '${CARD.email}', 1),
      ('collab_reply', 'thirty@cards.example', 1)`);
    expect(await cards.deleteCard(d1(current), bucket as unknown as R2Bucket, CARD.email)).toBe(true);
    expect([...bucket.store.keys()].sort()).toEqual(['collab/30/c.png', 'collab/31/d.png']);
    expect(rows('SELECT id FROM collab_posts')).toEqual([{ id: theirs }]);
    expect(rows('SELECT kind, to_email FROM email_log ORDER BY id')).toEqual([
      { kind: 'order_confirmation', to_email: CARD.email },
      { kind: 'collab_reply', to_email: 'thirty@cards.example' },
    ]);
    expect(cards.collabFolder(1)).toBe('collab/1/');
    expect('collab/10/x.png'.startsWith(cards.collabFolder(1))).toBe(false);
  });

  it('the daily sweep deletes collab/ photos no post uses once a day old, and keeps used and fresh ones', async () => {
    bucket = memBucket();
    const ago = (h: number) => new Date(NOW.getTime() - h * 3600_000);
    bucket.putAt('collab/2/used.png', ago(500));
    bucket.putAt('collab/2/orphan.png', ago(25));
    bucket.putAt('collab/9/gone-maker.png', ago(48));
    bucket.putAt('collab/2/fresh.png', ago(2));
    bucket.putAt('cards/abc/card.png', ago(500));
    insertPost(WOOD.id, 'Lids', { photo_key: 'collab/2/used.png' });
    const r = await purgeCollab(d1(current), bucket as unknown as R2Bucket, NOW);
    expect(r.photos).toBe(2);
    expect([...bucket.store.keys()].sort()).toEqual(['cards/abc/card.png', 'collab/2/fresh.png', 'collab/2/used.png']);
  });

  // Finding 4b: the privacy page promised posts go "when their listing is removed", which never happens.
  it('deletes a maker’s posts and photos once they have been off the directory 90 days in a row, and not before', async () => {
    bucket = memBucket();
    const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000);
    bucket.putAt('collab/2/a.png', NOW);
    insertPost(WOOD.id, 'Wood idea', { photo_key: 'collab/2/a.png' });
    insertPost(CANDLES.id, 'Candle idea');
    insertPost(CARD.id, 'Card idea');
    await collab.blockMaker(d1(current), CARD.id);
    current.exec(`UPDATE makers SET status = 'hidden', hidden_by = 'owner' WHERE id IN (1, 2)`);
    await purgeCollab(d1(current), bucket as unknown as R2Bucket, NOW);
    // Hidden meanwhile, as before.
    await as(PENDING);
    current.exec(`UPDATE makers SET status = 'listed' WHERE id = 4`);
    expect(await board()).not.toContain('Wood idea');
    current.exec(`UPDATE makers SET status = 'pending' WHERE id = 4`);
    // Candles is listed again on day 50, and off again on day 60: its 90 days start over.
    current.exec(`UPDATE makers SET status = 'listed' WHERE id = 1`);
    await purgeCollab(d1(current), bucket as unknown as R2Bucket, day(50));
    current.exec(`UPDATE makers SET status = 'hidden' WHERE id = 1`);
    await purgeCollab(d1(current), bucket as unknown as R2Bucket, day(60));
    expect((await purgeCollab(d1(current), bucket as unknown as R2Bucket, day(89))).unlisted).toBe(0);
    expect(rows('SELECT COUNT(*) AS n FROM collab_posts')[0].n).toBe(3);
    const r = await purgeCollab(d1(current), bucket as unknown as R2Bucket, day(91));
    expect(r.unlisted).toBe(1);
    expect(rows('SELECT title FROM collab_posts ORDER BY id').map((x) => x.title)).toEqual(['Candle idea', 'Card idea']);
    expect(bucket.store.has('collab/2/a.png')).toBe(false);
    // Candles goes 90 days after day 60; a board block alone (Kim, still listed) never counts.
    await purgeCollab(d1(current), bucket as unknown as R2Bucket, day(149));
    expect(rows('SELECT COUNT(*) AS n FROM collab_posts')[0].n).toBe(2);
    await purgeCollab(d1(current), bucket as unknown as R2Bucket, day(151));
    expect(rows('SELECT title FROM collab_posts').map((x) => x.title)).toEqual(['Card idea']);
    await purgeCollab(d1(current), bucket as unknown as R2Bucket, day(400));
    expect(rows('SELECT title FROM collab_posts').map((x) => x.title)).toEqual(['Card idea']);
  });

  it('an Approve between two cleanups starts the 90 days over: hidden, listed and hidden again within a day', async () => {
    const market = await import('@/lib/market');
    const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000);
    insertPost(CANDLES.id, 'Candle idea');
    await market.hideMaker(d1(current), CANDLES.id);
    await purgeCollab(d1(current), null, NOW);
    expect(rows('SELECT since FROM collab_unlisted WHERE maker_id = 1')[0].since).toBe(NOW.toISOString());
    // Day 60: the owner approves and hides again, both before the next run.
    expect(await market.approveMaker(d1(current), CANDLES.id, day(60))).toBe(true);
    expect(rows('SELECT COUNT(*) AS n FROM collab_unlisted WHERE maker_id = 1')[0].n).toBe(0);
    await market.hideMaker(d1(current), CANDLES.id);
    await purgeCollab(d1(current), null, day(60.5));
    // Day 91 is 90 days from day 0, not from the re-hide: the post stays.
    expect((await purgeCollab(d1(current), null, day(91))).unlisted).toBe(0);
    expect(rows('SELECT COUNT(*) AS n FROM collab_posts')[0].n).toBe(1);
    expect((await purgeCollab(d1(current), null, day(151))).unlisted).toBe(1);

    // An Approve that leaves the maker hidden (its site is off) doesn't start anything over.
    insertPost(HIDDEN.id, 'Beer garden idea');
    current.exec(`UPDATE makers SET site_off = 1, hidden_by = 'site' WHERE id = ${HIDDEN.id}`);
    await purgeCollab(d1(current), null, day(151));
    expect(await market.approveMaker(d1(current), HIDDEN.id, day(152))).toBe(true);
    expect(rows(`SELECT status FROM makers WHERE id = ${HIDDEN.id}`)[0].status).toBe('hidden');
    expect(rows(`SELECT COUNT(*) AS n FROM collab_unlisted WHERE maker_id = ${HIDDEN.id}`)[0].n).toBe(1);
    expect(await market.approveMaker(d1(current), 999, day(152))).toBe(false);
  });

  it('a hosted shop listed again by its own card between two cleanups starts the 90 days over', async () => {
    const market = await import('@/lib/market');
    const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000);
    const card = { name: 'Test Candle Co', craft: 'candles' as const, town: '', blurb: '', portrait: '', toolsNote: '', shopUrl: 'https://testcandles.lefthanddev.com', pieces: [] };
    insertPost(CANDLES.id, 'Candle idea');
    await market.hideFromSite(d1(current), 'testcandles');
    await purgeCollab(d1(current), null, NOW);
    // Day 60: the site answers with its card (listed again: it was approved), then says it's off, between two runs.
    await market.storeCard(d1(current), 'testcandles', card, day(60));
    expect(rows('SELECT status FROM makers WHERE id = 1')[0].status).toBe('listed');
    expect(rows('SELECT COUNT(*) AS n FROM collab_unlisted WHERE maker_id = 1')[0].n).toBe(0);
    await market.hideFromSite(d1(current), 'testcandles');
    await purgeCollab(d1(current), null, day(60.5));
    expect((await purgeCollab(d1(current), null, day(91))).unlisted).toBe(0);
    expect((await purgeCollab(d1(current), null, day(151))).unlisted).toBe(1);

    // A card that stays hidden (the owner's Hide holds) doesn't start anything over.
    insertPost(WOOD.id, 'Wood idea');
    await market.hideMaker(d1(current), WOOD.id);
    await purgeCollab(d1(current), null, day(151));
    await market.storeCard(d1(current), 'testwoodshop', { ...card, name: 'Test Wood Shop', craft: 'wood', shopUrl: 'https://testwoodshop.lefthanddev.com' }, day(152));
    expect(rows(`SELECT COUNT(*) AS n FROM collab_unlisted WHERE maker_id = ${WOOD.id}`)[0].n).toBe(1);
  });

  it('Approve and the daily pull still work on a database without migration 0094 (no collab_unlisted)', async () => {
    const market = await import('@/lib/market');
    const dir = path.join(process.cwd(), 'migrations');
    current = openMemoryDb();
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql') && n !== '0094_collab_board.sql').sort()) current.exec(readFileSync(path.join(dir, f), 'utf8'));
    seed(current);
    current.exec(`UPDATE makers SET status = 'pending', approved_at = NULL WHERE id = 1`);
    expect(await market.approveMaker(d1(current), CANDLES.id)).toBe(true);
    expect(rows('SELECT status FROM makers WHERE id = 1')[0].status).toBe('listed');
    await market.storeCard(d1(current), 'testcandles', { name: 'Renamed', craft: 'candles', town: '', blurb: '', portrait: '', toolsNote: '', shopUrl: 'https://testcandles.lefthanddev.com', pieces: [] });
    expect(rows('SELECT name, status FROM makers WHERE id = 1')[0]).toEqual({ name: 'Renamed', status: 'listed' });
    expect(market.noUnlistedTable(new Error('D1_ERROR: no such table: collab_unlisted: SQLITE_ERROR'))).toBe(true);
    expect(market.noUnlistedTable(new Error('D1_ERROR: no such table: makers'))).toBe(false);
  });

  it('one cleanup step failing (no collab_unlisted) is logged by name and the other steps still run', async () => {
    bucket = memBucket();
    const old = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();
    await bucket.put('collab/2/closed.png', new Uint8Array([1]));
    bucket.putAt('collab/9/orphan.png', new Date(NOW.getTime() - 2 * 86_400_000));
    const closed = insertPost(WOOD.id, 'Closed long ago', { status: 'closed', closed_at: old(91), photo_key: 'collab/2/closed.png' });
    const open = insertPost(WOOD.id, 'Open');
    current.prepare('INSERT INTO collab_replies (post_id, maker_id, created_at) VALUES (?, 1, ?)').run(open, old(95));
    current.prepare(`INSERT INTO email_log (kind, to_email, success, created_at) VALUES ('collab_reply', ?, 1, datetime(?))`).run(WOOD.email, old(95));
    current.exec('DROP TABLE collab_unlisted');
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const r = await purgeCollab(d1(current), bucket as unknown as R2Bucket, NOW);
      expect(r).toEqual({ posts: 1, unlisted: 0, replies: 1, photos: 1 });
      expect(rows(`SELECT id FROM collab_posts`).map((x) => x.id)).toEqual([open]);
      expect(rows(`SELECT COUNT(*) AS n FROM collab_posts WHERE id = ${closed}`)[0].n).toBe(0);
      expect(rows(`SELECT COUNT(*) AS n FROM email_log WHERE kind = 'collab_reply'`)[0].n).toBe(0);
      expect(bucket.store.size).toBe(0);
      // Logged by the step's name only: no addresses, no rows, no error text.
      expect(err.mock.calls).toEqual([['[collab] cleanup step failed:', 'unlisted makers']]);
    } finally {
      err.mockRestore();
    }
  });

  it('the privacy page says what the cleanup does, and nothing it doesn’t', () => {
    const page = readFileSync(path.join(process.cwd(), 'app/privacy/page.tsx'), 'utf8').replace(/\s+/g, ' ');
    expect(page).not.toContain('when their listing is removed');
    expect(page).toContain('once they have been off the directory for 90 days in a row, we delete their posts with their photos');
    expect(page).toContain('Deleting a free card deletes its posts, their photos and our email log&rsquo;s record of answers sent to it at once');
    expect(page).toContain('we get an email saying a post was reported');
  });

  it('keeps the email log’s record of reply emails 90 days', async () => {
    current.exec(`INSERT INTO email_log (kind, to_email, success, created_at) VALUES
      ('collab_reply', 'a@example.com', 1, '2026-09-01 00:00:00'), ('collab_reply', 'b@example.com', 1, '2026-11-01 00:00:00'),
      ('order_confirmation', 'c@example.com', 1, '2026-01-01 00:00:00')`);
    await purgeCollab(d1(current), null, NOW);
    expect(rows('SELECT to_email FROM email_log ORDER BY id').map((x) => x.to_email)).toEqual(['b@example.com', 'c@example.com']);
  });

  // Finding 5: C1 controls (NEL U+0085 among them) are line breaks to some mail software, and \s doesn't match them.
  it('takes C1 control characters out of every header value', async () => {
    expect(collab.oneLine('x\u0085Bcc: y')).toBe('x Bcc: y');
    expect(collab.oneLine('a\u0080b\u009fc\u2028d\u2029e')).toBe('a b c d e');
    expect(collab.plainLines('a\u0085b\nc')).toBe('a b\nc');
    expect(relay.safeAddress('kim@cards.example\u0085')).toBeNull();
    expect(relay.safeAddress('kim@cards.example\u0085Bcc: x@example.com')).toBeNull();
    const id = insertPost(WOOD.id, 'x\u0085Bcc: y');
    current.exec(`UPDATE makers SET name = 'Kim\u0085Bcc: z' WHERE id = 3`);
    expect(await relay.sendReply(d1(current), await inMaker(CARD), id, 'Hi\u0085there', ORIGIN)).toBe('sent');
    const m = sent[0] as { subject: string; text: string };
    expect(m.subject).not.toMatch(/[\u0080-\u009f\u2028\u2029\r\n]/);
    expect(m.subject).toBe('Kim Bcc: z answered your idea: x Bcc: y');
    expect(m.text).not.toMatch(/[\u0080-\u009f]/);
    // Through the post form too.
    await as(CANDLES);
    await act({ action: 'post', title: 'Title\u0085Bcc: q', body: 'B', crafts: 'wood' });
    expect(rows(`SELECT title FROM collab_posts WHERE maker_id = 1`)[0].title).toBe('Title Bcc: q');
  });
});
