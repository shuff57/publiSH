// Free link cards on the makers directory (lib/market-cards.ts, app/api/publish/card, app/makers/new|signin|card):
// the emailed sign-in link, one card per address, the owner's Approve and Hide, editing and deleting only your own
// card, photos in R2, https-only links, the piece cap, and "Bring in from Etsy". Made-up makers and addresses only
// (example.test); no real person or shop.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let current: DatabaseSync;
let cookieHeader = '';
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(current) }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(cookieHeader ? { cookie: cookieHeader } : {}) }));
vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
  useRouter: () => ({ refresh: () => {}, push: () => {} }),
}));

/** An in-memory R2 bucket: put, get, list by prefix (with each object's upload time), delete one or many. */
class FakeBucket {
  objects = new Map<string, { body: Uint8Array; type?: string; uploaded: Date }>();
  async put(key: string, body: Uint8Array, opts?: { httpMetadata?: { contentType?: string } }) {
    this.objects.set(key, { body, type: opts?.httpMetadata?.contentType, uploaded: new Date() });
  }
  /** Makes an object look as if it went up `ms` ago. */
  age(key: string, ms: number) {
    this.objects.get(key)!.uploaded = new Date(Date.now() - ms);
  }
  async get(key: string) {
    const o = this.objects.get(key);
    return o ? { body: new Blob([o.body as BlobPart]).stream(), httpMetadata: { contentType: o.type }, httpEtag: '"e"' } : null;
  }
  async list({ prefix = '' }: { prefix?: string; cursor?: string }) {
    return { objects: [...this.objects].filter(([k]) => k.startsWith(prefix)).map(([key, o]) => ({ key, uploaded: o.uploaded })), truncated: false };
  }
  async delete(keys: string | string[]) {
    for (const k of Array.isArray(keys) ? keys : [keys]) this.objects.delete(k);
  }
}
let bucket: FakeBucket;
vi.mock('@/lib/market-bucket', () => ({ marketBucket: () => bucket as unknown as R2Bucket }));

const sent: { to: string; link: string }[] = [];
vi.mock('@/lib/email/send', () => ({
  sendCardSignInLink: async (to: string, link: string) => {
    sent.push({ to, link });
    return { success: true, error: null };
  },
}));

const cards = await import('@/lib/market-cards');
const market = await import('@/lib/market');
const ownerSession = await import('@/lib/publish-owner');
const { setSiteKey } = await import('@/lib/site');
const { showcaseAllows, showcaseGate, showcaseSitemap, withJoinHeaders, withShowcaseAnalytics } = await import('@/lib/showcase');
const { buildCsp } = await import('@/lib/security-headers');
const linkRoute = await import('@/app/api/publish/card/link/route');
const signinRoute = await import('@/app/api/publish/card/signin/route');
const saveRoute = await import('@/app/api/publish/card/route');
const photoRoute = await import('@/app/api/publish/card/photo/route');
const etsyRoute = await import('@/app/api/publish/card/etsy/route');
const deleteRoute = await import('@/app/api/publish/card/delete/route');
const signoutRoute = await import('@/app/api/publish/card/signout/route');
const servePhoto = await import('@/app/makers/photo/[...key]/route');
const { default: MakerPage } = await import('@/app/makers/m/[slug]/page');
const { default: MakersBoard } = await import('@/components/owner/MakersBoard');
const { default: YourCardPage } = await import('@/app/makers/card/page');

// What the card routes answer, read loosely in the tests.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J = Record<string, any>;

const ORIGIN = 'https://publish.lefthanddev.com';
const ANNA = 'anna@example.test';
const BEN = 'ben@example.test';
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 2, 3]);

function migrated(): DatabaseSync {
  const db = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) db.exec(readFileSync(path.join(dir, f), 'utf8'));
  return db;
}
const rows = (sql: string) => current.prepare(sql).all();

let ipSeq = 0;
/** A same-origin POST from publiSH's own page, from one IP. */
function post(pathname: string, body: FormData | string | null, opts: { cookie?: string; ip?: string; origin?: string; json?: boolean } = {}) {
  const headers: Record<string, string> = { origin: opts.origin ?? ORIGIN, 'cf-connecting-ip': opts.ip ?? `198.51.100.${++ipSeq % 250}` };
  if (opts.cookie) headers.cookie = opts.cookie;
  if (typeof body === 'string') {
    headers['content-type'] = 'application/json';
    headers['content-length'] = String(new TextEncoder().encode(body).length);
  } else if (body) headers['content-length'] = '4096';
  return new Request(`${ORIGIN}${pathname}`, { method: 'POST', headers, body: body ?? undefined });
}
const form = (fields: Record<string, string | Blob>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

/** Signs an address in through the real link and sign-in routes; the cookie to send. */
async function signIn(email: string): Promise<string> {
  await linkRoute.POST(post('/api/publish/card/link', form({ email })));
  const token = new URL(sent.at(-1)!.link).hash.replace('#t=', '');
  const res = await signinRoute.POST(post('/api/publish/card/signin', form({ token })));
  const set = res.headers.get('set-cookie')!;
  return set.split(';')[0];
}

/** Uploads one photo as this maker; its key. */
async function upload(cookie: string): Promise<string> {
  const f = form({ file: new File([JPEG as BlobPart], 'mug.jpg', { type: 'image/jpeg' }) });
  const r = await (await photoRoute.POST(post('/api/publish/card/photo', f, { cookie }))).json() as J;
  return r.key;
}

/** GET /makers/photo/<key>, as a visitor or with a cookie. */
const getPhoto = (key: string, cookie = '') =>
  servePhoto.GET(new Request(`${ORIGIN}/makers/photo/${key}`, { headers: cookie ? { cookie } : {} }), { params: Promise.resolve({ key: key.split('/') }) });
const HOUR = 60 * 60 * 1000;

const card = (photoKey: string, extra: Record<string, unknown> = {}) => ({
  name: 'Anna’s Pots',
  craft: 'ceramics',
  town: 'Testville',
  blurb: 'Small batches.',
  shopUrl: 'https://anna-pots.example.test/shop',
  toolsNote: 'Thrown on my own wheel. No AI images.',
  pieces: [{ name: 'Blue mug', price: 28, url: 'https://anna-pots.example.test/mug', photoKey }],
  ...extra,
});
const save = (cookie: string, body: unknown) => saveRoute.POST(post('/api/publish/card', JSON.stringify(body), { cookie }));

beforeEach(() => {
  current = migrated();
  bucket = new FakeBucket();
  sent.length = 0;
  setSiteKey('showcase');
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', ORIGIN);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  setSiteKey(undefined);
  cookieHeader = '';
});

describe('the emailed sign-in link', () => {
  it('refuses public card routes in a scoped board without writing or sending', async () => {
    vi.stubEnv('PUBLISH_LOGIN_SITES', '{}');
    expect((await linkRoute.POST(post('/api/publish/card/link', form({ email: ANNA })))).status).toBe(404);
    const creditRoute = await import('@/app/api/publish/card/credit/route');
    expect((await creditRoute.POST(post('/api/publish/card/credit', form({ action: 'ask' })))).status).toBe(404);
    expect(sent).toEqual([]);
    expect(rows('SELECT * FROM card_logins')).toEqual([]);
  });
  it('stores only a hash of the token, and puts the token in the link’s #fragment on the configured address', async () => {
    const res = await linkRoute.POST(post('/api/publish/card/link', form({ email: ' Anna@Example.TEST ' })));
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`${ORIGIN}/makers/new?sent=1`);
    expect(sent).toHaveLength(1);
    const link = new URL(sent[0].link);
    expect(sent[0].to).toBe(ANNA);
    expect(link.origin + link.pathname).toBe(`${ORIGIN}/makers/signin`);
    const token = link.hash.replace('#t=', '');
    const stored = rows('SELECT token_hash, email FROM card_logins') as { token_hash: string; email: string }[];
    expect(stored).toHaveLength(1);
    expect(stored[0].token_hash).toBe(await cards.sha256(token));
    expect(JSON.stringify(rows('SELECT * FROM card_logins'))).not.toContain(token);
  });

  it('takes an address whose domain ends in punycode (xn--), and still refuses junk', () => {
    expect(cards.normEmail('Anna@Example.XN--P1AI')).toBe('anna@example.xn--p1ai');
    expect(cards.normEmail('anna+cards@example.test')).toBe('anna+cards@example.test');
    for (const bad of ['anna@example', 'anna@example.x', 'anna@example.xn--', 'anna@example.1com', 'a b@example.test']) expect(cards.normEmail(bad)).toBeNull();
  });

  it('the email and the sign-in page speak of the makers market, your card and the collab board', async () => {
    const { cardSignIn } = await import('@/lib/email/templates/card-signin');
    const mail = cardSignIn({ link: `${ORIGIN}/makers/signin#t=x` });
    expect(mail.subject).toBe('Your sign-in link for the makers market');
    expect(mail.text).toContain('sign in to publiSH’s makers market. This link signs you in to your card or the makers’ collab board:');
    expect(mail.html).toContain('This link signs you in to your card or the makers&rsquo; collab board.');
    const page = readFileSync(path.join(process.cwd(), 'components/showcase/CardSignIn.tsx'), 'utf8');
    expect(page).toContain('Sign in to the makers market');
    // The same link signs a hosted shop's owner in to the collab board (#69), so both say so, for everyone alike.
    expect(page).toContain('This link signs you in to your card or the makers’ collab board.');
    expect(page).toMatch(/collab board/i);
    expect(mail.html).toMatch(/collab board/i);
    expect(mail.text).toMatch(/collab board/i);
  });

  it('builds the link from the configured address, never from the request’s host', async () => {
    await linkRoute.POST(new Request('https://evil.example.test/api/publish/card/link', { method: 'POST', headers: { origin: 'https://evil.example.test', 'content-length': '100' }, body: form({ email: ANNA }) }));
    expect(new URL(sent[0].link).origin).toBe(ORIGIN);
  });

  it('works once', async () => {
    const token = await cards.issueLink(d1(current), ANNA);
    expect(await cards.redeemLink(d1(current), token)).toBe(ANNA);
    expect(await cards.redeemLink(d1(current), token)).toBeNull();
    const again = await signinRoute.POST(post('/api/publish/card/signin', form({ token })));
    expect(again.headers.get('location')).toBe(`${ORIGIN}/makers/new?error=link`);
    expect(again.headers.get('set-cookie')).toBeNull();
  });

  it('runs out after 15 minutes', async () => {
    const t0 = 1_800_000_000;
    const token = await cards.issueLink(d1(current), ANNA, t0);
    expect(await cards.redeemLink(d1(current), token, t0 + 15 * 60 + 1)).toBeNull();
    const fresh = await cards.issueLink(d1(current), ANNA, t0);
    expect(await cards.redeemLink(d1(current), fresh, t0 + 14 * 60)).toBe(ANNA);
  });

  it('gives the same answer and the same email whether or not the address has a card', async () => {
    const cookie = await signIn(ANNA);
    await save(cookie, card(await upload(cookie)));
    sent.length = 0;
    const known = await linkRoute.POST(post('/api/publish/card/link', form({ email: ANNA })));
    const unknown = await linkRoute.POST(post('/api/publish/card/link', form({ email: 'nobody@example.test' })));
    expect(known.status).toBe(unknown.status);
    expect(known.headers.get('location')).toBe(unknown.headers.get('location'));
    expect(await known.text()).toBe(await unknown.text());
    expect(sent.map((s) => s.to)).toEqual([ANNA, 'nobody@example.test']);
  });

  it('is limited per address and per IP', async () => {
    const ask = (email: string, ip: string) => linkRoute.POST(post('/api/publish/card/link', form({ email }), { ip }));
    for (let i = 0; i < 3; i++) expect((await ask(BEN, `203.0.113.${i}`)).headers.get('location')).toContain('sent=1');
    expect((await ask(BEN, '203.0.113.99')).headers.get('location')).toContain('error=busy');
    for (let i = 0; i < 10; i++) await ask(`p${i}@example.test`, '192.0.2.7');
    expect((await ask('another@example.test', '192.0.2.7')).headers.get('location')).toContain('error=busy');
    // The counters never hold an address.
    expect(JSON.stringify(rows('SELECT key FROM rate_limits'))).not.toContain('example.test');
  });

  it('refuses a bad address and another site’s form, and sends nothing for a bot', async () => {
    expect((await linkRoute.POST(post('/api/publish/card/link', form({ email: 'not-an-email' })))).headers.get('location')).toContain('error=email');
    expect((await linkRoute.POST(post('/api/publish/card/link', form({ email: ANNA }), { origin: 'https://other.example.test' }))).status).toBe(403);
    const bot = await linkRoute.POST(post('/api/publish/card/link', form({ email: ANNA, website: 'spam' })));
    expect(bot.headers.get('location')).toContain('sent=1');
    expect(sent).toHaveLength(0);
  });

  it('starts a short __Host- session cookie: HttpOnly, Secure, SameSite=Lax', async () => {
    const token = await cards.issueLink(d1(current), ANNA);
    const res = await signinRoute.POST(post('/api/publish/card/signin', form({ token })));
    expect(res.headers.get('location')).toBe(`${ORIGIN}/makers/card`);
    const set = res.headers.get('set-cookie')!;
    expect(set).toMatch(/^__Host-publish_card=[A-Za-z0-9_-]{43}; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=7200$/);
    // Only a hash of the session is stored.
    const value = set.split(';')[0].split('=')[1];
    expect(JSON.stringify(rows('SELECT * FROM card_sessions'))).not.toContain(value);
    expect(await cards.sessionEmail(d1(current), `${cards.CARD_COOKIE}=${value}`)).toBe(ANNA);
    expect(await cards.sessionEmail(d1(current), `${cards.CARD_COOKIE}=${value}`, Math.floor(Date.now() / 1000) + 7201)).toBeNull();
  });

  it('signing out ends the session', async () => {
    const cookie = await signIn(ANNA);
    const res = await signoutRoute.POST(post('/api/publish/card/signout', null, { cookie }));
    expect(res.headers.get('set-cookie')).toContain('Max-Age=0');
    expect(await cards.sessionEmail(d1(current), cookie)).toBeNull();
  });

  it('the daily tidy drops old links, ended sessions and the sign-in emails’ log rows', async () => {
    const t0 = 1_800_000_000;
    await cards.issueLink(d1(current), ANNA, t0);
    await cards.startSession(d1(current), ANNA, t0);
    current.exec(`INSERT INTO email_log (kind, to_email, success, created_at) VALUES ('card_signin', '${ANNA}', 1, datetime(${t0}, 'unixepoch')), ('join_request', 'owner@example.test', 1, datetime(${t0}, 'unixepoch'))`);
    await cards.purgeCardLogins(d1(current), t0 + 2 * 86_400);
    expect(rows('SELECT * FROM card_logins')).toHaveLength(0);
    expect(rows('SELECT * FROM card_sessions')).toHaveLength(0);
    expect(rows('SELECT kind FROM email_log')).toEqual([{ kind: 'join_request' }]);
  });
});

describe('the card', () => {
  it('starts pending, and only the owner’s Approve lists it', async () => {
    const cookie = await signIn(ANNA);
    const res = await (await save(cookie, card(await upload(cookie)))).json() as J;
    expect(res).toMatchObject({ ok: true, created: true, status: 'pending' });
    expect(res.slug).toMatch(/^anna-s-pots-[a-f0-9]{6}$/);
    expect(await market.listedMakers(d1(current))).toHaveLength(0);
    const [m] = rows(`SELECT id, kind, site_key, owner_email FROM makers`) as { id: number; kind: string; site_key: null; owner_email: string }[];
    expect(m).toMatchObject({ kind: 'card', site_key: null, owner_email: ANNA });
    await market.approveMaker(d1(current), m.id);
    const listed = await market.listedMakers(d1(current));
    expect(listed.map((x) => [x.kind, x.name, x.shopUrl, x.pieces[0].url])).toEqual([['card', 'Anna’s Pots', 'https://anna-pots.example.test/shop', 'https://anna-pots.example.test/mug']]);
    expect(listed[0].pieces[0].photo).toMatch(/^\/makers\/photo\/cards\/[a-f0-9]{24}\/[a-f0-9]{24}\.jpg$/);
    // The public maker carries no address, in any field.
    expect(JSON.stringify(listed)).not.toContain(ANNA);
  });

  it('one card per address: saving again edits it', async () => {
    const cookie = await signIn(ANNA);
    const key = await upload(cookie);
    await save(cookie, card(key));
    const again = await (await save(cookie, card(key, { name: 'Anna’s Pottery' }))).json() as J;
    expect(again).toMatchObject({ ok: true, created: false });
    expect(rows(`SELECT name FROM makers`)).toEqual([{ name: 'Anna’s Pottery' }]);
    expect(() => current.exec(`INSERT INTO makers (slug, kind, owner_email, name, craft, shop_url) VALUES ('x-1', 'card', '${ANNA}', 'X', 'other', 'https://x.example.test')`)).toThrow();
  });

  it('an edit to a listed card stays listed; the owner’s Hide holds over edits', async () => {
    const cookie = await signIn(ANNA);
    const key = await upload(cookie);
    await save(cookie, card(key));
    const id = Number((rows('SELECT id FROM makers')[0] as { id: number }).id);
    await market.approveMaker(d1(current), id);
    expect((await (await save(cookie, card(key, { town: 'Elsewhere' }))).json() as J).status).toBe('listed');
    expect(rows('SELECT status, town FROM makers')).toEqual([{ status: 'listed', town: 'Elsewhere' }]);
    await market.hideMaker(d1(current), id);
    expect((await (await save(cookie, card(key, { town: 'Back again' }))).json() as J).status).toBe('hidden');
    expect(rows('SELECT status, hidden_by FROM makers')).toEqual([{ status: 'hidden', hidden_by: 'owner' }]);
    expect(await market.listedMakers(d1(current))).toHaveLength(0);
  });

  it('a listed card whose shop link changes waits for the owner again; other edits stay live, and Hide holds', async () => {
    const cookie = await signIn(ANNA);
    const key = await upload(cookie);
    await save(cookie, card(key));
    const id = Number((rows('SELECT id FROM makers')[0] as { id: number }).id);
    await market.approveMaker(d1(current), id);
    // Words and photos: still listed, and the editor gets no review note.
    const words = await (await save(cookie, card(key, { blurb: 'New glazes.', name: 'Anna’s Pottery' }))).json() as J;
    expect(words).toMatchObject({ ok: true, status: 'listed' });
    expect(words.review).toBeUndefined();
    expect(await market.listedMakers(d1(current))).toHaveLength(1);
    // The same link written the same way is no change.
    expect((await (await save(cookie, card(key, { shopUrl: 'https://anna-pots.example.test/shop' }))).json() as J).status).toBe('listed');
    // A new shop link: pending, off the directory and its page, until Approve.
    const moved = await (await save(cookie, card(key, { shopUrl: 'https://anna-pots-new.example.test/' }))).json() as J;
    expect(moved).toMatchObject({ ok: true, status: 'pending', review: true });
    expect(rows('SELECT status, shop_url FROM makers')).toEqual([{ status: 'pending', shop_url: 'https://anna-pots-new.example.test/' }]);
    expect(await market.listedMakers(d1(current))).toHaveLength(0);
    expect(await market.listedSlugs(d1(current))).toEqual([]);
    await market.approveMaker(d1(current), id);
    expect(await market.listedMakers(d1(current))).toHaveLength(1);
    // An owner-hidden card stays hidden whatever link it gets.
    await market.hideMaker(d1(current), id);
    expect((await (await save(cookie, card(key, { shopUrl: 'https://anna-elsewhere.example.test/' }))).json() as J).status).toBe('hidden');
    expect(rows('SELECT status, hidden_by FROM makers')).toEqual([{ status: 'hidden', hidden_by: 'owner' }]);
  });

  it('a listed card whose piece links change waits for the owner again; reordering, photos and Hide do not', async () => {
    const cookie = await signIn(ANNA);
    const [k1, k2, k3] = [await upload(cookie), await upload(cookie), await upload(cookie)];
    const MUG = { name: 'Blue mug', price: 28, url: 'https://anna-pots.example.test/mug', photoKey: k1 };
    const BOWL = { name: 'Bowl', price: 40, url: 'https://anna-pots.example.test/bowl', photoKey: k2 };
    const PLAIN = { name: 'Cup', price: 12, url: '', photoKey: k3 };
    await save(cookie, card(k1, { pieces: [MUG, BOWL] }));
    const id = Number((rows('SELECT id FROM makers')[0] as { id: number }).id);
    const status = () => (rows('SELECT status FROM makers')[0] as { status: string }).status;
    const edit = async (pieces: unknown[]) => (await (await save(cookie, card(k1, { pieces }))).json()) as J;
    await market.approveMaker(d1(current), id);
    // The same links in another order, written another way, with another photo, or a piece with no link of its own:
    // still listed, and no review note.
    for (const pieces of [[BOWL, MUG], [{ ...MUG, url: 'https://ANNA-POTS.example.test/mug' }, BOWL], [{ ...MUG, photoKey: k3 }, BOWL], [MUG, BOWL, PLAIN]]) {
      const r = await edit(pieces);
      expect(r).toMatchObject({ ok: true, status: 'listed' });
      expect(r.review).toBeUndefined();
    }
    // A piece link added, removed or changed: pending, off the market, until Approve.
    for (const pieces of [
      [MUG, BOWL, { ...PLAIN, url: 'https://elsewhere.example.test/cup' }],
      [MUG],
      [{ ...MUG, url: 'https://anna-pots.example.test/mug-2' }],
    ]) {
      expect(await edit(pieces)).toMatchObject({ ok: true, status: 'pending', review: true });
      expect(await market.listedMakers(d1(current))).toHaveLength(0);
      await market.approveMaker(d1(current), id);
      expect(status()).toBe('listed');
    }
    // An owner-hidden card stays hidden whatever piece links it gets.
    await market.hideMaker(d1(current), id);
    expect((await edit([{ ...MUG, url: 'https://anna-pots.example.test/mug-3' }])).status).toBe('hidden');
    expect(rows('SELECT status, hidden_by FROM makers')).toEqual([{ status: 'hidden', hidden_by: 'owner' }]);    // The editor and the card page say why it waits.
    expect(readFileSync(path.join(process.cwd(), 'components/showcase/CardEditor.tsx'), 'utf8')).toContain('A shop or piece link changed');
    expect(readFileSync(path.join(process.cwd(), 'app/makers/card/page.tsx'), 'utf8')).toContain('again when a shop or piece link changes');
  });

  it('a pending card is not shown, and never in the sitemap; a listed one is, at its /makers/m page', async () => {
    const cookie = await signIn(ANNA);
    const { slug } = await (await save(cookie, card(await upload(cookie)))).json() as J;
    expect(await market.listedSlugs(d1(current))).toEqual([]);
    await market.approveMaker(d1(current), Number((rows('SELECT id FROM makers')[0] as { id: number }).id));
    expect(await market.listedSlugs(d1(current))).toEqual([slug]);
    const map = showcaseSitemap([slug]);
    expect(map).toContain(`/makers/m/${slug}`);
    for (const p of ['/makers/new', '/makers/signin', '/makers/card', '/makers/photo']) expect(map).not.toContain(`${ORIGIN}${p}<`);
  });

  it('every link is https only', async () => {
    const cookie = await signIn(ANNA);
    const key = await upload(cookie);
    for (const shopUrl of ['http://anna.example.test', 'javascript:alert(1)', 'ftp://anna.example.test', 'https://user:pw@anna.example.test', 'anna.example.test', 'https://localhost']) {
      const r = await (await save(cookie, card(key, { shopUrl }))).json() as J;
      expect(r).toMatchObject({ ok: false, error: expect.stringContaining('https://') });
    }
    const bad = await (await save(cookie, card(key, { pieces: [{ name: 'Mug', price: 5, url: 'http://anna.example.test/mug', photoKey: key }] }))).json() as J;
    expect(bad).toMatchObject({ ok: false, error: expect.stringContaining('https://') });
    // A piece with no link of its own uses the shop's.
    await save(cookie, card(key, { pieces: [{ name: 'Mug', price: 5, url: '', photoKey: key }] }));
    expect(rows('SELECT url FROM maker_pieces')).toEqual([{ url: 'https://anna-pots.example.test/shop' }]);
  });

  it('takes at most 8 pieces, each with a real photo of its own', async () => {
    const cookie = await signIn(ANNA);
    const key = await upload(cookie);
    const piece = { name: 'Mug', price: 5, url: '', photoKey: key };
    expect((await (await save(cookie, card(key, { pieces: Array(9).fill(piece) }))).json() as J).error).toContain('at most 8');
    expect((await (await save(cookie, card(key, { pieces: Array(8).fill(piece) }))).json() as J).ok).toBe(true);
    expect((await (await save(cookie, card(key, { pieces: [{ ...piece, photoKey: '' }] }))).json() as J).error).toContain('photo');
  });

  it('can’t use another maker’s photo', async () => {
    const anna = await signIn(ANNA);
    const annaKey = await upload(anna);
    const ben = await signIn(BEN);
    const r = await (await save(ben, card(annaKey, { name: 'Ben' }))).json() as J;
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining('photo') });
  });

  it('a maker edits and deletes only their own card', async () => {
    const anna = await signIn(ANNA);
    await save(anna, card(await upload(anna)));
    const ben = await signIn(BEN);
    const benKey = await upload(ben);
    await save(ben, card(benKey, { name: 'Ben Woodworks', craft: 'wood' }));
    // Ben's save never touches Anna's row.
    await save(ben, card(benKey, { name: 'Ben Woodworks (new)', craft: 'wood' }));
    expect(rows('SELECT name, owner_email FROM makers ORDER BY id')).toEqual([
      { name: 'Anna’s Pots', owner_email: ANNA },
      { name: 'Ben Woodworks (new)', owner_email: BEN },
    ]);
    // Ben deleting deletes Ben's card only.
    const res = await deleteRoute.POST(post('/api/publish/card/delete', form({ confirm: 'yes' }), { cookie: ben }));
    expect(res.headers.get('location')).toBe(`${ORIGIN}/makers/new?deleted=1`);
    expect(rows('SELECT owner_email FROM makers')).toEqual([{ owner_email: ANNA }]);
    // Signed out, nobody saves or deletes anything.
    expect((await save('', card(benKey))).status).toBe(401);
    expect((await deleteRoute.POST(post('/api/publish/card/delete', form({ confirm: 'yes' })))).headers.get('location')).toContain('signed_out');
    expect(rows('SELECT count(*) AS n FROM makers')).toEqual([{ n: 1 }]);
  });

  it('deleting removes the row, its pieces, its R2 photos, its sessions and links at once', async () => {
    const anna = await signIn(ANNA);
    const k1 = await upload(anna);
    const k2 = await upload(anna);
    await save(anna, card(k1, { pieces: [{ name: 'A', price: 1, url: '', photoKey: k1 }, { name: 'B', price: 2, url: '', photoKey: k2 }] }));
    const ben = await signIn(BEN);
    const benKey = await upload(ben);
    current.exec(`INSERT INTO email_log (kind, to_email, success) VALUES ('card_signin', '${ANNA}', 1)`);
    expect([...bucket.objects.keys()].filter((k) => k !== benKey)).toHaveLength(2);
    // Needs the tick.
    expect((await deleteRoute.POST(post('/api/publish/card/delete', form({}), { cookie: anna }))).headers.get('location')).toContain('error=confirm');
    const res = await deleteRoute.POST(post('/api/publish/card/delete', form({ confirm: 'yes' }), { cookie: anna }));
    expect(res.headers.get('set-cookie')).toContain('Max-Age=0');
    expect(rows('SELECT * FROM makers')).toHaveLength(0);
    expect(rows('SELECT * FROM maker_pieces')).toHaveLength(0);
    expect(rows(`SELECT * FROM card_sessions WHERE email = '${ANNA}'`)).toHaveLength(0);
    expect(rows(`SELECT * FROM card_logins WHERE email = '${ANNA}'`)).toHaveLength(0);
    expect(rows(`SELECT * FROM email_log WHERE to_email = '${ANNA}'`)).toHaveLength(0);
    // Anna's photos are gone; Ben's stays.
    expect([...bucket.objects.keys()]).toEqual([benKey]);
    expect(await cards.sessionEmail(d1(current), anna)).toBeNull();
  });

  it('a save drops the uploads the card no longer uses', async () => {
    const anna = await signIn(ANNA);
    const keep = await upload(anna);
    bucket.age(await upload(anna), 2 * HOUR);
    await save(anna, card(keep));
    expect([...bucket.objects.keys()]).toEqual([keep]);
  });

  it('photos are checked by their bytes, and served from publiSH', async () => {
    const anna = await signIn(ANNA);
    const notPhoto = form({ file: new File(['<html>'], 'x.jpg', { type: 'image/jpeg' }) });
    expect((await (await photoRoute.POST(post('/api/publish/card/photo', notPhoto, { cookie: anna }))).json() as J).ok).toBe(false);
    const key = await upload(anna);
    const own = await getPhoto(key, anna);
    expect(own.status).toBe(200);
    expect(own.headers.get('content-type')).toBe('image/jpeg');
    const miss = await servePhoto.GET(new Request(`${ORIGIN}/makers/photo/products/x.jpg`), { params: Promise.resolve({ key: ['products', 'x.jpg'] }) });
    expect(miss.status).toBe(404);
  });

  it('a photo is public only while a listed card uses it; before that only its maker sees it, never cached', async () => {
    const anna = await signIn(ANNA);
    const key = await upload(anna);
    const ben = await signIn(BEN);
    // Uploaded, not saved: nobody else sees it, not even another signed-in maker.
    expect((await getPhoto(key)).status).toBe(404);
    expect((await getPhoto(key, ben)).status).toBe(404);
    const own = await getPhoto(key, anna);
    expect(own.status).toBe(200);
    expect(own.headers.get('cache-control')).toBe('private, no-store');
    // Saved but pending: still private.
    await save(anna, card(key));
    expect((await getPhoto(key)).status).toBe(404);
    // Listed: public, cached for an hour at most.
    const id = Number((rows('SELECT id FROM makers')[0] as { id: number }).id);
    await market.approveMaker(d1(current), id);
    const pub = await getPhoto(key);
    expect(pub.status).toBe(200);
    expect(pub.headers.get('cache-control')).toBe('public, max-age=3600');
    // Hidden by the owner: private again.
    await market.hideMaker(d1(current), id);
    expect((await getPhoto(key)).status).toBe(404);
    expect((await getPhoto(key, anna)).headers.get('cache-control')).toBe('private, no-store');
  });

  it('the signed-in platform owner sees a saved card’s photos whatever its status, never cached; only on publiSH', async () => {
    const SECRET = 'o'.repeat(48);
    vi.stubEnv('PUBLISH_OWNER_SESSION_SECRET', SECRET);
    const owner = (await ownerSession.ownerSessionCookie({ email: 'owner@example.test' }, SECRET)).split(';')[0];
    const anna = await signIn(ANNA);
    const key = await upload(anna);
    const ben = await signIn(BEN);
    // An upload no card uses stays the maker's own, even for the owner.
    expect((await getPhoto(key, owner)).status).toBe(404);
    expect(await cards.cardUsesPhoto(d1(current), key)).toBe(false);
    // Saved and pending: the owner sees it, private; a visitor and another maker still get a 404.
    await save(anna, card(key));
    expect(await cards.cardUsesPhoto(d1(current), key)).toBe(true);
    const seen = await getPhoto(key, owner);
    expect(seen.status).toBe(200);
    expect(seen.headers.get('cache-control')).toBe('private, no-store');
    expect(seen.headers.get('content-type')).toBe('image/jpeg');
    expect((await getPhoto(key)).status).toBe(404);
    expect((await getPhoto(key, ben)).status).toBe(404);
    // A forged or expired owner cookie is nobody.
    expect((await getPhoto(key, `${owner}x`)).status).toBe(404);
    expect((await getPhoto(key, (await ownerSession.ownerSessionCookie({ email: 'owner@example.test' }, SECRET, 1)).split(';')[0])).status).toBe(404);
    // Hidden by the owner: still visible to the owner, private.
    const id = Number((rows('SELECT id FROM makers')[0] as { id: number }).id);
    await market.hideMaker(d1(current), id);
    expect((await getPhoto(key, owner)).headers.get('cache-control')).toBe('private, no-store');
    // Listed: the public answer is unchanged, the owner's too.
    await market.approveMaker(d1(current), id);
    expect((await getPhoto(key, owner)).headers.get('cache-control')).toBe('public, max-age=3600');
    // Not on a client's site, even for the owner.
    await market.hideMaker(d1(current), id);
    setSiteKey('testcandles');
    expect((await getPhoto(key, owner)).status).toBe(404);
  });

  it('the photo folder is a random id kept per address, not a hash anyone can work out from the email', async () => {
    const db = d1(current);
    const prefix = await cards.photoPrefix(db, ANNA);
    expect(prefix).toMatch(/^cards\/[a-f0-9]{24}\/$/);
    expect(await cards.photoPrefix(db, ANNA)).toBe(prefix);
    expect(prefix).not.toContain((await cards.sha256(`card-photos:${ANNA}`)).slice(0, 24));
    expect(prefix).not.toContain((await cards.sha256(ANNA)).slice(0, 24));
    // The same address in another database gets another folder: nothing about it comes from the address.
    const other = migrated();
    expect(await cards.photoPrefix(d1(other), ANNA)).not.toBe(prefix);
    expect(await cards.existingPhotoPrefix(db, BEN)).toBeNull();
    expect(rows('SELECT count(*) AS n FROM card_photo_folders')).toEqual([{ n: 1 }]);
    // And the uploaded photo's address carries that folder.
    const anna = await signIn(ANNA);
    expect(await upload(anna)).toMatch(new RegExp(`^${prefix}[a-f0-9]{24}\\.jpg$`));
  });

  it('a save keeps a photo another open tab added in the last hour, and drops it once it is older', async () => {
    const anna = await signIn(ANNA);
    const inTabA = await upload(anna);
    const inTabB = await upload(anna);
    // Tab B saves without tab A's new photo: tab A's stays.
    await save(anna, card(inTabB));
    expect([...bucket.objects.keys()].sort()).toEqual([inTabA, inTabB].sort());
    // An hour on, still unused: the next save drops it.
    bucket.age(inTabA, HOUR + 1000);
    await save(anna, card(inTabB));
    expect([...bucket.objects.keys()]).toEqual([inTabB]);
  });

  it('Delete is on the page with no saved card, and removes the photos added and the address', async () => {
    const anna = await signIn(ANNA);
    const key = await upload(anna);
    cookieHeader = anna;
    const html = renderToStaticMarkup(await YourCardPage({}));
    expect(html).toContain('action="/api/publish/card/delete"');
    expect(html).toContain('Yes, delete what I’ve added');
    const res = await deleteRoute.POST(post('/api/publish/card/delete', form({ confirm: 'yes' }), { cookie: anna }));
    expect(res.headers.get('location')).toBe(`${ORIGIN}/makers/new?deleted=1`);
    expect(bucket.objects.has(key)).toBe(false);
    expect(bucket.objects.size).toBe(0);
    expect(rows('SELECT * FROM card_photo_folders')).toHaveLength(0);
    expect(rows(`SELECT * FROM card_sessions WHERE email = '${ANNA}'`)).toHaveLength(0);
  });

  it('the daily sweep removes photo folders no card uses after a day, and nothing else', async () => {
    const db = d1(current);
    // Anna saves a card; Ben uploads and leaves; Cleo uploads just now; and an old folder has no row at all.
    const anna = await signIn(ANNA);
    const annaKey = await upload(anna);
    await save(anna, card(annaKey));
    const ben = await signIn(BEN);
    const benKey = await upload(ben);
    const cleo = await signIn('cleo@example.test');
    const cleoKey = await upload(cleo);
    const stray = `cards/${'c'.repeat(24)}/${'d'.repeat(24)}.jpg`;
    await bucket.put(stray, JPEG);
    for (const k of [annaKey, benKey, stray]) bucket.age(k, 25 * HOUR);
    current.exec(`UPDATE card_photo_folders SET created_at = created_at - 90000 WHERE email IN ('${ANNA}', '${BEN}')`);
    const r = await cards.sweepCardPhotos(db, bucket as unknown as R2Bucket);
    expect(r).toEqual({ folders: 2, photos: 2 });
    expect([...bucket.objects.keys()].sort()).toEqual([annaKey, cleoKey].sort());
    expect((rows('SELECT email FROM card_photo_folders ORDER BY email') as { email: string }[]).map((x) => x.email)).toEqual([ANNA, 'cleo@example.test']);
    // Anna's photo still shows once listed; with no bucket the sweep does nothing.
    expect(await cards.sweepCardPhotos(db, null)).toEqual({ folders: 0, photos: 0 });
  });

  it('a card saved while the sweep runs keeps its photos (the row goes first, and only when no card has it)', async () => {
    const ben = await signIn(BEN);
    const benKey = await upload(ben);
    bucket.age(benKey, 25 * HOUR);
    current.exec(`UPDATE card_photo_folders SET created_at = created_at - 90000`);
    // Ben saves right after the sweep has read the folders (and seen no card for him), before it deletes.
    const base = d1(current);
    const racing = {
      ...base,
      prepare(sql: string) {
        const st = base.prepare(sql);
        if (!/FROM card_photo_folders f/.test(sql)) return st;
        const all = st.all.bind(st);
        st.all = async () => {
          const r = await all();
          await save(ben, card(benKey));
          return r;
        };
        return st;
      },
    };
    expect(await cards.sweepCardPhotos(racing, bucket as unknown as R2Bucket)).toEqual({ folders: 0, photos: 0 });
    expect(bucket.objects.has(benKey)).toBe(true);
    expect(rows('SELECT email FROM card_photo_folders')).toEqual([{ email: BEN }]);
  });

  it('the sweep never removes a folder a saved piece points at, with or without its row', async () => {
    const anna = await signIn(ANNA);
    const annaKey = await upload(anna);
    await save(anna, card(annaKey));
    // The card now belongs to another address (as after a mix-up), and the folder row has gone: the piece still
    // points at the photo, so it stays.
    current.exec(`UPDATE makers SET owner_email = 'other@example.test'`);
    bucket.age(annaKey, 25 * HOUR);
    current.exec(`UPDATE card_photo_folders SET created_at = created_at - 90000`);
    expect(await cards.sweepCardPhotos(d1(current), bucket as unknown as R2Bucket)).toEqual({ folders: 0, photos: 0 });
    current.exec(`DELETE FROM card_photo_folders`);
    expect(await cards.sweepCardPhotos(d1(current), bucket as unknown as R2Bucket)).toEqual({ folders: 0, photos: 0 });
    expect(bucket.objects.has(annaKey)).toBe(true);
  });

  it('the Worker’s daily cron runs the photo sweep with the bucket from env', () => {
    const src = readFileSync(path.join(process.cwd(), 'custom-worker.js'), 'utf8');
    expect(src).toMatch(/sweepCardPhotos\(env\.DB, env\.MARKET\)/);
  });
});

describe('Bring in from Etsy', () => {
  const PHOTO = (i: number) => `https://i.etsystatic.com/1/r/il/aa/${i}/il_fullxfull.${i}_t.jpg`;
  const csv = (n: number) =>
    ['TITLE,DESCRIPTION,PRICE,CURRENCY_CODE,QUANTITY,TAGS,MATERIALS,IMAGE1,IMAGE2,SKU', ...Array.from({ length: n }, (_, i) => `Piece ${i + 1},Made by hand,${10 + i},USD,1,,clay,${PHOTO(i + 1)},${PHOTO(100 + i)},S-${i + 1}`)].join('\n');

  it('reuses the Etsy import, keeps the first 8 listings, and copies their first photo each into publish-market', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      calls.push(String(url));
      return new Response(JPEG as BodyInit, { headers: { 'content-type': 'image/jpeg' } });
    });
    const anna = await signIn(ANNA);
    const file = new File([csv(12)], 'EtsyListingsDownload.csv', { type: 'text/csv' });
    const r = await (await etsyRoute.POST(post('/api/publish/card/etsy', form({ file }), { cookie: anna }))).json() as J;
    expect(r.ok).toBe(true);
    expect(r.total).toBe(12);
    expect(r.pieces.map((p: { name: string }) => p.name)).toEqual(Array.from({ length: 8 }, (_, i) => `Piece ${i + 1}`));
    expect(calls).toEqual(Array.from({ length: 8 }, (_, i) => PHOTO(i + 1)));
    const prefix = await cards.photoPrefix(d1(current), ANNA);
    expect([...bucket.objects.keys()].every((k) => k.startsWith(prefix))).toBe(true);
    expect(bucket.objects.size).toBe(8);
    // And they save as the card's pieces.
    const saved = await (await save(anna, card(r.pieces[0].photoKey, { pieces: r.pieces }))).json() as J;
    expect(saved.ok).toBe(true);
    expect(rows('SELECT count(*) AS n FROM maker_pieces')).toEqual([{ n: 8 }]);
    expect(cards.cardListingsFromEtsy(Array(20).fill({}))).toHaveLength(8);
  });

  it('never fetches a photo off Etsy’s image host', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      calls.push(String(url));
      return new Response(JPEG as BodyInit);
    });
    const anna = await signIn(ANNA);
    const file = new File([`TITLE,PRICE,IMAGE1\nMug,5,https://169.254.169.254/latest\nBowl,6,http://i.etsystatic.com/x.jpg\n`], 'e.csv');
    const r = await (await etsyRoute.POST(post('/api/publish/card/etsy', form({ file }), { cookie: anna }))).json() as J;
    expect(calls).toEqual([]);
    expect(r.pieces.map((p: { photoKey: string }) => p.photoKey)).toEqual(['', '']);
    expect(r.failed).toHaveLength(2);
  });

  it('refuses the wrong download, and needs a session', async () => {
    const anna = await signIn(ANNA);
    const wrong = new File(['Sale Date,Order ID\n2026-12-01,1\n'], 'EtsySoldOrders.csv');
    expect((await (await etsyRoute.POST(post('/api/publish/card/etsy', form({ file: wrong }), { cookie: anna }))).json() as J).error).toContain('isn’t Etsy’s listings download');
    expect((await etsyRoute.POST(post('/api/publish/card/etsy', form({ file: wrong })))).status).toBe(401);
  });
});

describe('publiSH’s gate, headers and pages', () => {
  it('lets the card pages, the photo path and the card POSTs through; nothing else under /makers/photo', () => {
    for (const p of ['/makers/new', '/makers/signin', '/makers/card']) expect(showcaseAllows(p)).toBe(true);
    expect(showcaseAllows(`/makers/photo/cards/${'a'.repeat(24)}/${'b'.repeat(24)}.webp`)).toBe(true);
    expect(showcaseAllows('/makers/photo/products/x.jpg')).toBe(false);
    expect(showcaseAllows('/makers/photo/cards/../../x')).toBe(false);
    for (const p of ['/api/publish/card', '/api/publish/card/link', '/api/publish/card/signin', '/api/publish/card/photo', '/api/publish/card/etsy', '/api/publish/card/delete', '/api/publish/card/signout']) {
      expect(showcaseGate(new Request(`${ORIGIN}${p}`, { method: 'POST' }))).toBeNull();
    }
    expect(showcaseGate(new Request(`${ORIGIN}/api/publish/card/other`, { method: 'POST' }))?.status).toBe(405);
  });

  it('never caches, indexes or refers the card pages, and loads no visitor counter on them', () => {
    for (const p of ['/makers/new', '/makers/signin', '/makers/card', '/api/publish/card']) {
      const res = withJoinHeaders(new Request(`${ORIGIN}${p}`), new Response('x'));
      expect(res.headers.get('cache-control')).toBe('private, no-store');
      expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      // Not no-referrer: under it a browser sends "Origin: null" on the forms' POSTs, and the routes refuse them.
      expect(res.headers.get('referrer-policy')).toBe('same-origin');
    }
    const csp = "default-src 'self'; script-src 'self'";
    const out = withShowcaseAnalytics(new Response('x', { headers: { 'content-security-policy': csp } }), '/makers/signin');
    expect(out.headers.get('content-security-policy')).toBe(csp);
  });

  it('card photos need no wider CSP: they come from publiSH itself', () => {
    const csp = buildCsp(false);
    // The photos, the editor's fetches and its forms all stay on publiSH's own address.
    expect(csp).toMatch(/(^|; )img-src [^;]*'self'/);
    expect(csp).toMatch(/(^|; )(connect-src|default-src) [^;]*'self'/);
    expect(csp).toMatch(/(^|; )form-action [^;]*'self'/);
    expect(cards.photoUrl('cards/x')).toMatch(/^\/makers\/photo\//);
  });

  it('a listed card’s page links to the outside shop and to /join, and shows no address', async () => {
    const anna = await signIn(ANNA);
    const { slug } = await (await save(anna, card(await upload(anna)))).json() as J;
    await market.approveMaker(d1(current), Number((rows('SELECT id FROM makers')[0] as { id: number }).id));
    const html = renderToStaticMarkup(await MakerPage({ params: Promise.resolve({ slug }) }));
    expect(html).toContain('href="https://anna-pots.example.test/shop"');
    expect(html).toContain('Visit the shop');
    expect(html).toContain('href="https://anna-pots.example.test/mug"');
    expect(html).toContain('href="/join"');
    expect(html).not.toContain(ANNA);
  });

  it('the owner’s board shows cards next to hosted shops, with a Card label and the email', async () => {
    const anna = await signIn(ANNA);
    await save(anna, card(await upload(anna)));
    current.exec(`INSERT INTO makers (slug, kind, site_key, name, craft, shop_url) VALUES ('testcandles', 'hosted', 'testcandles', 'Test Candle Co', 'candles', 'https://testcandles.lefthanddev.com')`);
    const makers = await market.boardMakers(d1(current));
    expect(makers.map((m) => [m.kind, m.ownerEmail]).sort()).toEqual([
      ['card', ANNA],
      ['hosted', null],
    ]);
    const html = renderToStaticMarkup(<MakersBoard owner={{ email: 'owner@example.test', exp: 0 }} makers={makers} />);
    expect(html).toContain('>Card<');
    expect(html).toContain(ANNA);
    expect(html).toContain('Test Candle Co');
  });

  it('the owner’s board shows a pending card’s piece photos with their names, and no thumbnails for a hosted shop', async () => {
    const anna = await signIn(ANNA);
    const k1 = await upload(anna);
    const k2 = await upload(anna);
    await save(anna, card(k1, { pieces: [{ name: 'Blue mug', price: 28, url: '', photoKey: k1 }, { name: 'Speckled bowl', price: 40, url: '', photoKey: k2 }] }));
    current.exec(`INSERT INTO makers (slug, kind, site_key, name, craft, shop_url) VALUES ('testcandles', 'hosted', 'testcandles', 'Test Candle Co', 'candles', 'https://testcandles.lefthanddev.com')`);
    current.exec(`INSERT INTO maker_pieces (maker_id, name, photo, url, position) SELECT id, 'Jar candle', 'https://testcandles.lefthanddev.com/p/jar.jpg', 'https://testcandles.lefthanddev.com/shop', 0 FROM makers WHERE kind = 'hosted'`);
    const makers = await market.boardMakers(d1(current));
    expect(makers.find((m) => m.kind === 'card')!.status).toBe('pending');
    const html = renderToStaticMarkup(<MakersBoard owner={{ email: 'owner@example.test', exp: 0 }} makers={makers} />);
    expect(html).toContain('aria-label="Anna’s Pots: piece photos"');
    expect(html).toContain(`src="/makers/photo/${k1}" alt="Blue mug"`);
    expect(html).toContain(`src="/makers/photo/${k2}" alt="Speckled bowl"`);
    expect(html).toContain('>Speckled bowl</span>');
    expect(html).not.toContain('Test Candle Co: piece photos');
    expect(html).not.toContain('jar.jpg');
  });

  it('/makers/card shows only the signed-in maker’s own card, and sends anyone else to sign in', async () => {
    const anna = await signIn(ANNA);
    await save(anna, card(await upload(anna)));
    const ben = await signIn(BEN);
    cookieHeader = ben;
    const html = renderToStaticMarkup(await YourCardPage({}));
    expect(html).toContain('Make your card');
    expect(html).not.toContain('Anna’s Pots');
    expect(html).toContain('Move your shop to publiSH');
    cookieHeader = '';
    await expect(YourCardPage({})).rejects.toThrow('REDIRECT /makers/new?error=signed_out');
  });

  it('has no Ask AI anywhere on the card pages', () => {
    for (const f of ['app/makers/new/page.tsx', 'app/makers/signin/page.tsx', 'app/makers/card/page.tsx', 'components/showcase/CardEditor.tsx', 'lib/market-cards.ts']) {
      expect(readFileSync(path.join(process.cwd(), f), 'utf8')).not.toMatch(/lib\/ai\/|AskAi|\/api\/(sandbox|admin)\/ai/);
    }
  });
});
