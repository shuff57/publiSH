// "Made together" credits (lib/credits.ts, migration 0111): a listed maker credits another on a piece; the partner is
// emailed and must say yes before anything shows; then the credit shows on the piece where it is sold, in the makers
// directory, and on a hosted partner's own shop. Decline, expiry, removal by either side, the listed-only rule, no
// address to either side, the signed site requests, the per-seller limit and a publiSH outage on a hosted shop.
// Made-up sites and people only (__tests__/helpers/test-sites.ts).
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

vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(current) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => null }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(cookieHeader ? { cookie: cookieHeader } : {}) }));
vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
// The card page's editor is a client component; rendering it here needs a router.
vi.mock('next/navigation', async (orig) => ({ ...(await orig<typeof import('next/navigation')>()), useRouter: () => ({ refresh() {}, push() {}, replace() {} }) }));
/** An in-memory R2 bucket: put, get, list by prefix (with each object's upload time), delete one or many. */
class FakeBucket {
  objects = new Map<string, { body: Uint8Array; type?: string; uploaded: Date }>();
  async put(key: string, body: Uint8Array, opts?: { httpMetadata?: { contentType?: string } }) {
    this.objects.set(key, { body, type: opts?.httpMetadata?.contentType, uploaded: new Date() });
  }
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
  keys(prefix = '') {
    return [...this.objects.keys()].filter((k) => k.startsWith(prefix));
  }
}
let bucket = new FakeBucket();
// What the Worker would finish after the answer is sent (ctx.waitUntil), so a test can wait for it.
const jobs: Promise<unknown>[] = [];
const waitUntil = vi.fn((p: Promise<unknown>) => {
  jobs.push(p);
});
const settle = async () => {
  while (jobs.length) await Promise.allSettled(jobs.splice(0));
};
vi.mock('@opennextjs/cloudflare', () => ({ getCloudflareContext: () => ({ env: { MARKET: bucket, IMAGES: bucket }, ctx: { waitUntil } }), initOpenNextCloudflareForDev: () => {} }));
// The hosted site's admin routes, signed in as its admin.
vi.mock('@/lib/admin-api', async (orig) => ({ ...(await orig<typeof import('@/lib/admin-api')>()), guardWrite: async () => null }));
vi.mock('@/lib/auth/guards', async (orig) => ({ ...(await orig<typeof import('@/lib/auth/guards')>()), requireAdmin: async () => ({ ok: true, session: {} }) }));
vi.mock('@/lib/email/transport', () => ({
  sendEmail: async (m: Record<string, unknown>) => {
    sent.push(m);
    return sendOk ? { success: true, error: null } : { success: false, error: 'down' };
  },
}));

const credits = await import('@/lib/credits');
const site = await import('@/lib/credits-site');
const sc = await import('@/lib/signed-credits');
const sr = await import('@/lib/signed-report');
const sm = await import('@/lib/signed-market');
const cards = await import('@/lib/market-cards');
const { setSiteKey } = await import('@/lib/site');
const { stagingUrl } = await import('@/lib/publish-owner-sites');
const { showcaseAllows, showcaseGate, withJoinHeaders, withMakersImages } = await import('@/lib/showcase');
const creditsRoute = await import('@/app/api/publish/credits/route');
const cardCreditRoute = await import('@/app/api/publish/card/credit/route');
const signinRoute = await import('@/app/api/publish/card/signin/route');
const { default: CreditsPage } = await import('@/app/makers/credits/page');
const { default: MakersPage } = await import('@/app/makers/page');
const { default: MakerPage } = await import('@/app/makers/m/[slug]/page');
const { default: CardPage } = await import('@/app/makers/card/page');
const { default: MadeTogether } = await import('@/components/MadeTogether');
const { getPublicPiece } = await import('@/lib/catalog');
const { loadPieceCtx } = await import('@/lib/page-context');
const pieceRoute = await import('@/app/api/admin/pieces/[id]/route');
const adminCreditsRoute = await import('@/app/api/admin/credits/route');
const { default: PrivacyPage } = await import('@/app/privacy/page');
const panel = await import('@/components/showcase/CreditsPanel');

const ORIGIN = 'https://publish.lefthanddev.com';
const MASTER = 'm'.repeat(48);
const NOW = new Date('2026-12-12T18:00:00Z');
const nowSec = () => Math.floor(Date.now() / 1000);

// The made-up makers: two listed hosted shops, a listed card with two pieces, a pending card, and a hidden shop.
const CANDLES = { id: 1, email: 'pat@testcandles.example', site: 'testcandles', shop: 'https://testcandles.lefthanddev.com' };
const WOOD = { id: 2, email: 'sam@testwoodshop.example', site: 'testwoodshop' };
const CARD = { id: 3, email: 'kim@cards.example' };
const PENDING = { id: 4, email: 'lee@cards.example' };
const HIDDEN = { id: 5, email: 'ash@testdiner.example' };
const ALL_EMAILS = [CANDLES.email, WOOD.email, CARD.email, PENDING.email, HIDDEN.email];
const KEY_A = `cards/${'a'.repeat(24)}/${'1'.repeat(24)}.jpg`;
const KEY_B = `cards/${'a'.repeat(24)}/${'2'.repeat(24)}.jpg`;

function migrated(): DatabaseSync {
  const db = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) db.exec(readFileSync(path.join(dir, f), 'utf8'));
  return db;
}

let publishDb: DatabaseSync;
let siteDb: DatabaseSync;
const WOOD_SHOP = () => stagingUrl('testwoodshop').replace(/\/$/, '');

function seed(db: DatabaseSync) {
  // D1 enforces foreign keys; node:sqlite needs asking.
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(TEST_LEDGER_SQL);
  db.exec(`
    INSERT OR REPLACE INTO hosted_sites (site_key, client, editor_email, status) VALUES
      ('testcandles', 'Test Candle Co', '${CANDLES.email}', 'customer'),
      ('testwoodshop', 'Test Wood Shop', '${WOOD.email}', 'customer'),
      ('testdiner', 'Test Beer Garden', '${HIDDEN.email}', 'customer');
    INSERT INTO makers (id, slug, kind, site_key, name, craft, shop_url, status, approved_at) VALUES
      (1, 'testcandles', 'hosted', 'testcandles', 'Test Candle Co', 'candles', '${CANDLES.shop}', 'listed', '2026-12-01'),
      (2, 'testwoodshop', 'hosted', 'testwoodshop', 'Test Wood Shop', 'wood', '${WOOD_SHOP()}', 'listed', '2026-12-01'),
      (5, 'testdiner', 'hosted', 'testdiner', 'Test Beer Garden', 'other', 'https://testdiner.lefthanddev.com', 'hidden', '2026-12-01');
    INSERT INTO makers (id, slug, kind, owner_email, name, craft, shop_url, status, approved_at) VALUES
      (3, 'kim-clay', 'card', '${CARD.email}', 'Kim Clay', 'ceramics', 'https://shop.example/kimclay', 'listed', '2026-12-01'),
      (4, 'lee-paper', 'card', '${PENDING.email}', 'Lee Paper', 'paper', 'https://shop.example/leepaper', 'pending', NULL);
    INSERT INTO maker_pieces (maker_id, name, price_cents, currency, photo, url, position, photo_key) VALUES
      (3, 'Speckled mug', 3200, 'USD', '/makers/photo/${KEY_A}', 'https://shop.example/kimclay/mug', 0, '${KEY_A}'),
      (3, 'Small bowl', 2800, 'USD', '/makers/photo/${KEY_B}', 'https://shop.example/kimclay/bowl', 1, '${KEY_B}'),
      (1, 'Cedar jar candle', 2400, 'USD', 'https://testcandles.lefthanddev.com/api/images/cedar.jpg', '${CANDLES.shop}/piece/cedar-jar', 0, NULL);
  `);
}

/** The made-up candle shop's own D1: one current menu with a visible piece. */
function seedShop(db: DatabaseSync) {
  db.exec(`
    UPDATE shop_settings SET live = 1;
    INSERT INTO menus (id, slug, title, status) VALUES (1, 'winter', 'Winter', 'current');
    INSERT INTO products (slug, name, price, stock_qty, images, menu_id, visible, position) VALUES
      ('cedar-jar', 'Cedar jar candle', 24, 5, '["/api/images/products/cedar.jpg"]', 1, 1, 0);
  `);
}

const pdb = () => d1(publishDb);
const rows = (db: DatabaseSync, sql: string) => db.prepare(sql).all();
const send = async (m: import('@/lib/email/transport').SendEmailInput) => {
  sent.push({ ...m });
  return { success: sendOk };
};
const cardPiece = (key = KEY_A) => ({ ref: { kind: 'card' as const, key }, name: 'Speckled mug', photo: `/makers/photo/${key}`, url: 'https://shop.example/kimclay/mug' });
const sitePiece = (slug = 'cedar-jar') => ({ ref: { kind: 'site' as const, slug }, name: 'Cedar jar candle', photo: 'https://testcandles.lefthanddev.com/api/images/cedar.jpg', url: `${CANDLES.shop}/piece/${slug}` });
const maker = async (id: number) => (await credits.creditMaker(pdb(), id))!;
const lastId = () => Number(rows(publishDb, 'SELECT MAX(id) AS id FROM maker_credits')[0].id);

/** Signs this browser in through the makers' real session: a card maker's, or a hosted owner's (board-only). */
const as = async (m: { id: number; email: string } | null) => {
  current = publishDb;
  const isCard = m && (m.id === CARD.id || m.id === PENDING.id);
  cookieHeader = m ? (await cards.startSession(pdb(), m.email, undefined, isCard ? null : m.id)).split(';')[0] : '';
};
async function formReq(url: string, fields: Record<string, string>, origin = ORIGIN): Promise<Request> {
  const body = new URLSearchParams(fields).toString();
  return new Request(url, { method: 'POST', body, headers: { 'content-type': 'application/x-www-form-urlencoded', origin, ...(cookieHeader ? { cookie: cookieHeader } : {}) } });
}
const act = async (fields: Record<string, string>, origin = ORIGIN) => cardCreditRoute.POST(await formReq(`${ORIGIN}/api/publish/card/credit`, fields, origin));
const where = (res: Response) => res.headers.get('location') ?? '';
const html = async (el: Promise<React.ReactElement> | React.ReactElement) => renderToStaticMarkup(await el);
const makerPage = (slug: string) => html(MakerPage({ params: Promise.resolve({ slug }) }));
const creditsPage = (q: Record<string, string> = {}) => html(CreditsPage({ searchParams: Promise.resolve(q) }));

/** A hosted site's fetch to publiSH, answered by publiSH's own route (its D1 and site for the length of the call). */
const toPublish = (mutate?: (r: Request) => Request): typeof fetch =>
  (async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(String(input), init);
    if (new URL(req.url).origin !== ORIGIN) throw new TypeError('fetch failed');
    const was = current;
    current = publishDb;
    setSiteKey('showcase');
    try {
      const r = mutate ? mutate(req) : req;
      return await (r.method === 'GET' ? creditsRoute.GET(r) : creditsRoute.POST(r));
    } finally {
      current = was;
    }
  }) as typeof fetch;
const nowhere = (async () => {
  throw new TypeError('fetch failed');
}) as typeof fetch;
const linkFor = async (siteKey = CANDLES.site) => ({ key: await sr.siteReportKey(MASTER, siteKey), siteKey, base: ORIGIN });

beforeEach(() => {
  publishDb = migrated();
  seed(publishDb);
  siteDb = migrated();
  current = publishDb;
  setSiteKey('showcase');
  sent.length = 0;
  sendOk = true;
  cookieHeader = '';
  bucket = new FakeBucket();
  jobs.length = 0;
  waitUntil.mockClear();
  vi.stubEnv('PUBLISH_REPORT_SECRET', MASTER);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  setSiteKey(undefined);
  cookieHeader = '';
});

describe('a credit from ask to accept', () => {
  it('shows nowhere until the partner accepts, then on the piece, in the directory and on the partner’s own shop', async () => {
    // Kim (a free card) asks the candle shop (hosted) about her mug, from her card's page.
    await as(CARD);
    const asked = await act({ action: 'ask', piece: KEY_A, partner: String(CANDLES.id), back: 'card' });
    expect(where(asked)).toBe(`${ORIGIN}/makers/card?credit=sent`);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: CANDLES.email, kind: 'credit_request' });
    expect(sent[0].replyTo).toBeUndefined();
    expect(`${sent[0].text}${sent[0].html}${sent[0].subject}`).not.toContain(CARD.email);
    expect(String(sent[0].text)).toContain(`${ORIGIN}/makers/credits`);

    // Before an answer: nothing anywhere.
    expect(await credits.shownCredits(pdb())).toEqual([]);
    expect(await makerPage('kim-clay')).not.toContain('Made with');
    expect(await makerPage('testcandles')).not.toContain('Pieces I helped make');
    expect(await html(MakersPage())).not.toContain('Made together');
    expect((await credits.siteAnswer(pdb(), CANDLES.site)).helped).toEqual([]);

    // The partner signs in (the hosted owner's emailed link) and lands on the request.
    const token = await cards.issueLink(pdb(), CANDLES.email, nowSec(), CANDLES.id);
    const landed = await signinRoute.POST(await formReq(`${ORIGIN}/api/publish/card/signin`, { token }));
    expect(where(landed)).toBe(`${ORIGIN}/makers/credits`);
    await as(CANDLES);
    const page = await creditsPage();
    expect(page).toContain('Speckled mug');
    expect(page).toContain('Kim Clay');
    expect(page).toContain('Accept');
    for (const e of ALL_EMAILS) expect(page).not.toContain(e);

    expect(where(await act({ action: 'accept', id: String(lastId()) }))).toBe(`${ORIGIN}/makers/credits?credit=accepted`);

    // 1. On the piece, on the seller's shop (a card: the piece on its directory page).
    const kim = await makerPage('kim-clay');
    expect(kim).toContain('Made together');
    expect(kim).toMatch(/Made with\s*(<!-- -->)?\s*<span><a href="\/makers\/m\/testcandles">Test Candle Co<\/a>/);
    // Only the credited piece says so.
    expect(kim.match(/Made with/g)).toHaveLength(1);
    // 2. The directory's badge, and the partner's "Pieces I helped make", linking to where it is sold.
    expect(await html(MakersPage())).toContain('Made together');
    const candles = await makerPage('testcandles');
    expect(candles).toContain('Pieces I helped make');
    expect(candles).toContain('href="https://shop.example/kimclay/mug"');
    expect(candles).toContain('Sold by');
    // 3. On the partner's own shop: its copy of publiSH's answer, with the seller named and the photo's full address.
    setSiteKey(CANDLES.site);
    expect(await site.refreshCredits(d1(siteDb), await linkFor(), toPublish())).toBe(true);
    const cached = await site.cachedCredits(d1(siteDb));
    expect(cached.helped).toEqual([
      {
        id: lastId(),
        name: 'Speckled mug',
        photo: `${ORIGIN}/makers/photo/${KEY_A}`,
        url: 'https://shop.example/kimclay/mug',
        seller: { name: 'Kim Clay', href: `${ORIGIN}/makers/m/kim-clay` },
      },
    ]);
    const section = renderToStaticMarkup(<MadeTogether items={cached.helped} />);
    expect(section).toContain('Made together');
    expect(section).toContain('Sold by <a href="https://publish.lefthanddev.com/makers/m/kim-clay"');
    expect(section).toContain('href="https://shop.example/kimclay/mug"');
    for (const e of ALL_EMAILS) expect(JSON.stringify(cached)).not.toContain(e);
  });

  it('a hosted seller asks from its admin over a signed request; once accepted the piece page says "Made with"', async () => {
    seedShop(siteDb);
    setSiteKey(CANDLES.site);
    const link = await linkFor();
    expect(await site.askFromSite(link, { partner: CARD.id, slug: 'cedar-jar', name: 'Cedar jar candle', photo: 'https://testcandles.lefthanddev.com/api/images/cedar.jpg' }, toPublish())).toBe('sent');
    expect(sent[0]).toMatchObject({ to: CARD.email });
    expect(`${sent[0].text}${sent[0].html}`).not.toContain(CANDLES.email);
    // publiSH built the piece's link itself, from the shop's own address and the slug.
    expect(rows(publishDb, 'SELECT piece_ref, piece_url, status FROM maker_credits')).toEqual([{ piece_ref: 'site:cedar-jar', piece_url: `${CANDLES.shop}/piece/cedar-jar`, status: 'pending' }]);

    await site.refreshCredits(d1(siteDb), link, toPublish());
    expect((await site.cachedCredits(d1(siteDb))).asked).toMatchObject([{ slug: 'cedar-jar', partnerId: CARD.id, partner: 'Kim Clay', state: 'pending' }]);
    current = siteDb;
    const found = (await getPublicPiece(d1(siteDb), 'cedar-jar'))!;
    expect((await loadPieceCtx(d1(siteDb), found, null)).madeWith).toEqual([]);

    // Kim accepts from her card's sign-in.
    await as(CARD);
    expect(where(await act({ action: 'accept', id: String(lastId()) }))).toContain('credit=accepted');
    setSiteKey(CANDLES.site);
    await site.refreshCredits(d1(siteDb), link, toPublish());
    current = siteDb;
    expect((await loadPieceCtx(d1(siteDb), found, null)).madeWith).toEqual([{ name: 'Kim Clay', href: `${ORIGIN}/makers/m/kim-clay` }]);
    // And the directory badges the shop's piece on its page.
    current = publishDb;
    setSiteKey('showcase');
    const candles = await makerPage('testcandles');
    expect(candles).toContain('Made together');
    expect(candles).toContain('href="/makers/m/kim-clay"');
    // Kim's own page lists it as a piece she helped make.
    expect(await makerPage('kim-clay')).toContain('Pieces I helped make');
  });
});

describe('decline, expiry and removal', () => {
  it('a decline shows nothing, and the same piece can’t be asked of them again for 30 days', async () => {
    expect(await credits.askCredit(pdb(), CARD.id, CANDLES.id, cardPiece(), { send })).toBe('sent');
    await as(CANDLES);
    expect(where(await act({ action: 'decline', id: String(lastId()) }))).toContain('credit=declined');
    expect(await credits.shownCredits(pdb())).toEqual([]);
    expect((await credits.creditsOf(pdb(), CARD.id)).sent[0].state).toBe('declined');
    // The partner doesn't see it again; the seller can't remove it to ask again.
    expect((await credits.creditsOf(pdb(), CANDLES.id)).received).toEqual([]);
    expect(await credits.removeCredit(pdb(), CARD.id, lastId())).toBe(false);
    expect(await credits.askCredit(pdb(), CARD.id, CANDLES.id, cardPiece(), { send })).toBe('exists');
    // Accepting after a decline does nothing.
    expect(await credits.answerCredit(pdb(), await maker(CANDLES.id), lastId(), true)).toBe('gone');
    // 30 days on, the cleanup deletes it.
    await credits.purgeCredits(pdb(), nowSec() + credits.CREDIT_TTL_SEC + 1);
    expect(rows(publishDb, 'SELECT * FROM maker_credits')).toEqual([]);
  });

  it('a request nobody answers expires after 30 days: it can’t be accepted, the seller sees it ran out, the cleanup deletes it', async () => {
    const then = nowSec() - credits.CREDIT_TTL_SEC - 60;
    expect(await credits.askCredit(pdb(), CARD.id, CANDLES.id, cardPiece(), { send, now: then })).toBe('sent');
    const id = lastId();
    expect(await credits.answerCredit(pdb(), await maker(CANDLES.id), id, true)).toBe('gone');
    expect(await credits.hasOpenRequest(pdb(), CANDLES.id)).toBe(false);
    expect((await credits.creditsOf(pdb(), CANDLES.id)).received).toEqual([]);
    expect((await credits.creditsOf(pdb(), CARD.id)).sent[0].state).toBe('expired');
    expect(await credits.shownCredits(pdb())).toEqual([]);
    // An expired request doesn't block asking again.
    expect(await credits.askCredit(pdb(), CARD.id, CANDLES.id, cardPiece(), { send })).toBe('sent');
    await credits.purgeCredits(pdb(), nowSec() + credits.CREDIT_TTL_SEC + 1);
    expect(rows(publishDb, 'SELECT COUNT(*) AS n FROM maker_credits')[0].n).toBe(0);
    // The email log's request rows go 30 days on as well. The times are made from the test's own clock (Date is frozen at
    // NOW above, line 210) rather than SQLite's datetime('now'), which follows the real clock: before 18:00 UTC the two
    // agreed, and after it the "31 days ago" row was newer than the purge's cutoff and the row survived.
    const at = nowSec();
    publishDb.exec(`INSERT INTO email_log (kind, to_email, success, created_at) VALUES ('credit_request', '${CANDLES.email}', 1, datetime(${at}, 'unixepoch', '-31 days')), ('credit_request', '${CANDLES.email}', 1, datetime(${at}, 'unixepoch'))`);
    await credits.purgeCredits(pdb());
    expect(rows(publishDb, `SELECT COUNT(*) AS n FROM email_log WHERE kind = 'credit_request'`)[0].n).toBe(1);
  });

  it('either side can remove an accepted credit; nobody else can, and the partner can’t remove an open request', async () => {
    for (const remover of [CARD.id, CANDLES.id]) {
      expect(await credits.askCredit(pdb(), CARD.id, CANDLES.id, cardPiece(), { send })).toBe('sent');
      const id = lastId();
      expect(await credits.removeCredit(pdb(), CANDLES.id, id)).toBe(false);
      await credits.answerCredit(pdb(), await maker(CANDLES.id), id, true);
      expect(await credits.shownCredits(pdb())).toHaveLength(1);
      expect(await credits.removeCredit(pdb(), WOOD.id, id)).toBe(false);
      expect(await credits.removeCredit(pdb(), remover, id)).toBe(true);
      expect(await credits.shownCredits(pdb())).toEqual([]);
    }
    // The hosted seller removes over its signed request.
    setSiteKey(CANDLES.site);
    const link = await linkFor();
    expect(await credits.askCredit(pdb(), CANDLES.id, CARD.id, sitePiece(), { send })).toBe('sent');
    await credits.answerCredit(pdb(), await maker(CARD.id), lastId(), true);
    expect(await site.removeFromSite(link, lastId(), toPublish())).toBe('removed');
    expect(await site.removeFromSite(link, lastId(), toPublish())).toBe('gone');
  });

  it('the seller can withdraw a request; a card piece taken off the card takes its credit with it', async () => {
    expect(await credits.askCredit(pdb(), CARD.id, CANDLES.id, cardPiece(), { send })).toBe('sent');
    expect(await credits.removeCredit(pdb(), CARD.id, lastId())).toBe(true);
    expect(await credits.askCredit(pdb(), CARD.id, CANDLES.id, cardPiece(KEY_B), { send })).toBe('sent');
    await credits.answerCredit(pdb(), await maker(CANDLES.id), lastId(), true);
    expect(await credits.shownCredits(pdb())).toHaveLength(1);
    publishDb.exec(`DELETE FROM maker_pieces WHERE photo_key = '${KEY_B}'`);
    expect(await credits.shownCredits(pdb())).toEqual([]);
  });

  it('deleting a card deletes its credits, as seller and as partner', async () => {
    expect(await credits.askCredit(pdb(), CARD.id, CANDLES.id, cardPiece(), { send })).toBe('sent');
    expect(await credits.askCredit(pdb(), CANDLES.id, CARD.id, sitePiece(), { send })).toBe('sent');
    expect(await cards.deleteCard(pdb(), null, CARD.email)).toBe(true);
    expect(rows(publishDb, 'SELECT COUNT(*) AS n FROM maker_credits')[0].n).toBe(0);
  });
});

describe('only listed makers', () => {
  it('only a listed maker can ask or be asked, and accepting needs the partner listed now', async () => {
    expect(await credits.askCredit(pdb(), PENDING.id, CANDLES.id, cardPiece(), { send })).toBe('not_listed');
    expect(await credits.askCredit(pdb(), HIDDEN.id, CANDLES.id, sitePiece(), { send })).toBe('not_listed');
    expect(await credits.askCredit(pdb(), CARD.id, PENDING.id, cardPiece(), { send })).toBe('no_partner');
    expect(await credits.askCredit(pdb(), CARD.id, HIDDEN.id, cardPiece(), { send })).toBe('no_partner');
    expect(await credits.askCredit(pdb(), CARD.id, 999, cardPiece(), { send })).toBe('no_partner');
    expect(await credits.askCredit(pdb(), CARD.id, CARD.id, cardPiece(), { send })).toBe('self');
    expect(sent).toEqual([]);
    expect(await credits.askCredit(pdb(), CARD.id, CANDLES.id, cardPiece(), { send })).toBe('sent');
    publishDb.exec(`UPDATE makers SET status = 'hidden', hidden_by = 'owner' WHERE id = ${CANDLES.id}`);
    expect(await credits.answerCredit(pdb(), await maker(CANDLES.id), lastId(), true)).toBe('not_listed');
    // A pending card can't ask from its page either, and only a card asks there.
    await as(PENDING);
    expect(where(await act({ action: 'ask', piece: KEY_A, partner: String(CANDLES.id) }))).toContain('credit=bad');
    await as(WOOD);
    expect(where(await act({ action: 'ask', piece: KEY_A, partner: String(CANDLES.id) }))).toContain('credit=bad');
    // The picker offers listed makers only (the candle shop is hidden now), never the asker.
    expect((await credits.pickableMakers(pdb(), CARD.id)).map((m) => m.id)).toEqual([WOOD.id]);
  });

  it('a credit of a maker who has been off the market 90 days in a row is deleted; a shorter absence only hides it', async () => {
    expect(await credits.askCredit(pdb(), CARD.id, CANDLES.id, cardPiece(), { send })).toBe('sent');
    await credits.answerCredit(pdb(), await maker(CANDLES.id), lastId(), true);
    publishDb.exec(`UPDATE makers SET status = 'hidden', hidden_by = 'site' WHERE id = ${CANDLES.id}`);
    // The collab board's daily cleanup notes who is off the market, and since when (lib/collab-purge.ts).
    publishDb.exec(`INSERT INTO collab_unlisted (maker_id, since) VALUES (${CANDLES.id}, '${new Date(NOW.getTime() - 89 * 86_400_000).toISOString()}')`);
    await credits.purgeCredits(pdb());
    expect(rows(publishDb, 'SELECT COUNT(*) AS n FROM maker_credits')[0].n).toBe(1);
    publishDb.exec(`UPDATE collab_unlisted SET since = '${new Date(NOW.getTime() - 91 * 86_400_000).toISOString()}'`);
    await credits.purgeCredits(pdb());
    expect(rows(publishDb, 'SELECT COUNT(*) AS n FROM maker_credits')[0].n).toBe(0);
  });

  it('a credit hides while either maker isn’t listed, and comes back when they are', async () => {
    expect(await credits.askCredit(pdb(), CARD.id, CANDLES.id, cardPiece(), { send })).toBe('sent');
    await credits.answerCredit(pdb(), await maker(CANDLES.id), lastId(), true);
    for (const id of [CARD.id, CANDLES.id]) {
      publishDb.exec(`UPDATE makers SET status = 'hidden', hidden_by = 'owner' WHERE id = ${id}`);
      expect(await credits.shownCredits(pdb())).toEqual([]);
      expect((await credits.siteAnswer(pdb(), CANDLES.site)).helped).toEqual([]);
      const own = await credits.creditsOf(pdb(), CARD.id);
      expect(own.sent[0]).toMatchObject({ state: 'accepted', hidden: true });
      publishDb.exec(`UPDATE makers SET status = 'listed', hidden_by = NULL WHERE id = ${id}`);
      expect(await credits.shownCredits(pdb())).toHaveLength(1);
    }
  });
});

describe('addresses', () => {
  it('neither side ever sees the other’s address: pages, answers and the email', async () => {
    expect(await credits.askCredit(pdb(), CARD.id, CANDLES.id, cardPiece(), { send })).toBe('sent');
    expect(await credits.askCredit(pdb(), CANDLES.id, CARD.id, sitePiece(), { send })).toBe('sent');
    const all = JSON.stringify([await credits.creditsOf(pdb(), CARD.id), await credits.creditsOf(pdb(), CANDLES.id), await credits.siteAnswer(pdb(), CANDLES.site), await credits.shownCredits(pdb())]);
    for (const e of ALL_EMAILS) expect(all).not.toContain(e);
    for (const m of [CARD, CANDLES]) {
      await as(m);
      const page = await creditsPage();
      for (const e of ALL_EMAILS) expect(page).not.toContain(e);
    }
    for (const m of sent) {
      expect(m.replyTo).toBeUndefined();
      for (const e of ALL_EMAILS.filter((x) => x !== m.to)) expect(`${m.text}${m.html}${m.subject}`).not.toContain(e);
    }
  });

  it('the email is safe against header injection, and a partner with no usable address is never emailed', async () => {
    const m = credits.creditEmail({ to: CANDLES.email, sellerName: 'Kim\r\nBcc: x@evil.example', sellerSlug: 'kim-clay', partnerName: 'Pat\nCc: y@evil.example', pieceName: 'Mug\r\nSubject: hi' })!;
    expect(m.subject).not.toMatch(/[\r\n]/);
    expect(m.html).not.toContain('<script');
    expect(credits.creditEmail({ to: 'a@b.example\r\nBcc: c@d.example', sellerName: 'K', sellerSlug: 'k', partnerName: 'P', pieceName: 'M' })).toBeNull();
    const html = credits.creditEmail({ to: CANDLES.email, sellerName: '<b>Kim</b>', sellerSlug: 'kim-clay', partnerName: 'P', pieceName: '<img src=x onerror=alert(1)>' })!.html;
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;b&gt;Kim&lt;/b&gt;');
    // A ledger address with a line break in it, or a preview's made-up one, is never emailed; the seller hears 'sent'
    // all the same (the answer never says whether a maker has an address), and the request waits unsent.
    publishDb.exec(`UPDATE hosted_sites SET editor_email = 'pat@testcandles.example' || char(10) || 'Bcc: x@evil.example' WHERE site_key = 'testcandles'`);
    expect(await credits.askCredit(pdb(), CARD.id, CANDLES.id, cardPiece(), { send })).toBe('sent');
    publishDb.exec(`UPDATE hosted_sites SET editor_email = 'testcandles@preview.lefthanddev.com' WHERE site_key = 'testcandles'`);
    expect(await credits.askCredit(pdb(), CARD.id, CANDLES.id, cardPiece(KEY_B), { send })).toBe('sent');
    expect(sent).toEqual([]);
    expect(rows(publishDb, 'SELECT COUNT(*) AS n FROM maker_credits')[0].n).toBe(2);
  });

  it('a request whose email didn’t go out is taken back', async () => {
    sendOk = false;
    expect(await credits.askCredit(pdb(), CARD.id, CANDLES.id, cardPiece(), { send })).toBe('not_sent');
    expect(rows(publishDb, 'SELECT COUNT(*) AS n FROM maker_credits')[0].n).toBe(0);
  });
});

describe('the per-seller limit', () => {
  it('holds against parallel requests: the slot is claimed before any email goes', async () => {
    // Twelve more listed makers to ask.
    for (let i = 0; i < 12; i++) {
      publishDb.exec(`INSERT INTO makers (id, slug, kind, owner_email, name, craft, shop_url, status, approved_at) VALUES (${100 + i}, 'maker-${i}', 'card', 'maker${i}@cards.example', 'Maker ${i}', 'wood', 'https://shop.example/m${i}', 'listed', '2026-12-01')`);
    }
    const results = await Promise.all(Array.from({ length: 12 }, (_, i) => credits.askCredit(pdb(), CARD.id, 100 + i, cardPiece(), { send })));
    expect(results.filter((r) => r === 'sent')).toHaveLength(credits.ASKS_PER_DAY);
    expect(results.filter((r) => r === 'busy')).toHaveLength(12 - credits.ASKS_PER_DAY);
    expect(sent).toHaveLength(credits.ASKS_PER_DAY);
    // A day later, one more may go.
    await credits.purgeCredits(pdb(), nowSec() + 86_400 + 1);
    expect(await credits.askCredit(pdb(), CARD.id, 111, cardPiece(KEY_B), { send, now: nowSec() + 86_400 + 2 })).toBe('sent');
  });
});

describe('the signed site requests', () => {
  const ask = (headers: Record<string, string>, method: 'GET' | 'POST' = 'GET', body = '', siteKey = CANDLES.site) => {
    current = publishDb;
    setSiteKey('showcase');
    const req = new Request(`${ORIGIN}${sc.CREDITS_PATH}?site=${siteKey}`, { method, headers, ...(method === 'POST' ? { body } : {}) });
    return method === 'GET' ? creditsRoute.GET(req) : creditsRoute.POST(req);
  };

  it('answers a board site that signed its GET, signed for that request', async () => {
    const key = await sr.siteReportKey(MASTER, CANDLES.site);
    const headers = await sc.signCreditRequest(key, CANDLES.site, 'GET');
    const res = await ask(headers);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(await sc.checkCreditAnswer(key, headers[sr.H.nonce], body, res.headers.get(sr.H.sig) ?? '')).toBe(true);
    expect(JSON.parse(body)).toMatchObject({ me: { listed: true } });
  });

  it('returns an empty signed answer on a scoped board even when copied credits exist', async () => {
    await acceptedCedar();
    const row = publishDb.prepare("SELECT site_key FROM hosted_sites WHERE site_key IN ('3d4u', '4u3d')").all()[0] as { site_key: string };
    publishDb.prepare('UPDATE makers SET site_key = ? WHERE id = 1').run(row.site_key);
    expect((await credits.siteAnswer(pdb(), '4u3d')).sold).toHaveLength(1);
    vi.stubEnv('PUBLISH_LOGIN_SITES', JSON.stringify({ '4u3d': 'https://4u3d-staging.your-account.workers.dev' }));
    vi.stubEnv('PUBLISH_STAGING_REPORT_SECRET', MASTER);
    const key = await sr.siteReportKey(MASTER, '4u3d');
    const headers = await sc.signCreditRequest(key, '4u3d', 'GET');
    const res = await ask(headers, 'GET', '', '4u3d');
    const body = await res.text();
    expect(res.status).toBe(200);
    expect(await sc.checkCreditAnswer(key, headers[sr.H.nonce], body, res.headers.get(sr.H.sig) ?? '')).toBe(true);
    expect(JSON.parse(body)).toEqual({ me: null, makers: [], sold: [], helped: [], asked: [] });
  });

  it('refuses a bad signature, a stale time, a replay, the wrong site, a stranger, another message’s signature and a swapped body', async () => {
    const key = await sr.siteReportKey(MASTER, CANDLES.site);
    const ok = await sc.signCreditRequest(key, CANDLES.site, 'GET');
    expect((await ask({ ...ok, [sr.H.sig]: 'f'.repeat(64) })).status).toBe(401);
    expect((await ask(await sc.signCreditRequest(key, CANDLES.site, 'GET', '', nowSec() - 600))).status).toBe(401);
    expect((await ask(ok)).status).toBe(200);
    expect((await ask(ok)).status).toBe(409);
    // Signed with the candle shop's key, asking as the wood shop (or the other way round).
    expect((await ask(await sc.signCreditRequest(key, WOOD.site, 'GET'), 'GET', '', WOOD.site)).status).toBe(401);
    expect((await ask(await sc.signCreditRequest(key, CANDLES.site, 'GET'), 'GET', '', WOOD.site)).status).toBe(401);
    // A site not on the board.
    const nope = await sr.siteReportKey(MASTER, 'nope');
    expect((await ask(await sc.signCreditRequest(nope, 'nope', 'GET'), 'GET', '', 'nope')).status).toBe(401);
    // The market pull's or refresh's signature is not a credit request's.
    expect((await ask(await sm.signMarketRequest(key, CANDLES.site))).status).toBe(401);
    expect((await ask(await sm.signRefreshRequest(key, CANDLES.site))).status).toBe(401);
    // A POST whose body was changed after signing.
    const body = JSON.stringify({ action: 'ask', partner: CARD.id, slug: 'cedar-jar', name: 'Cedar jar candle', photo: '' });
    const signed = await sc.signCreditRequest(key, CANDLES.site, 'POST', body);
    expect((await ask(signed, 'POST', body.replace(String(CARD.id), String(WOOD.id)))).status).toBe(401);
    expect((await ask(signed, 'POST', body)).status).toBe(200);
    // A hosted shop sends only a photo on its own origins; a path on publiSH (another card's photo) is refused.
    const other = JSON.stringify({ action: 'ask', partner: WOOD.id, slug: 'cedar-jar', name: 'Cedar jar candle', photo: `/makers/photo/${KEY_A}` });
    expect((await ask(await sc.signCreditRequest(key, CANDLES.site, 'POST', other), 'POST', other)).status).toBe(400);
    expect(rows(publishDb, `SELECT piece_photo FROM maker_credits WHERE partner_id = ${WOOD.id}`)).toEqual([]);
    // A GET signature can't be used as a POST.
    const g = await sc.signCreditRequest(key, CANDLES.site, 'GET');
    expect((await ask(g, 'POST', '')).status).toBe(401);
    // Not on a hosted site.
    setSiteKey(CANDLES.site);
    expect((await creditsRoute.GET(new Request(`${ORIGIN}${sc.CREDITS_PATH}?site=${CANDLES.site}`, { headers: await sc.signCreditRequest(key, CANDLES.site, 'GET') }))).status).toBe(404);
  });

  it('holds each site to an hourly number of requests', async () => {
    const db = pdb();
    for (let i = 0; i < sc.PER_HOUR; i++) expect(await sc.claimCreditNonce(db, CANDLES.site, i.toString(16).padStart(32, '0'))).toBe('ok');
    expect(await sc.claimCreditNonce(db, CANDLES.site, 'f'.repeat(32))).toBe('limited');
    expect(await sc.claimCreditNonce(db, WOOD.site, 'e'.repeat(32))).toBe('ok');
  });

  it('the site keeps only an answer publiSH signed for its own request', async () => {
    setSiteKey(CANDLES.site);
    const link = await linkFor();
    expect(await site.refreshCredits(d1(siteDb), link, toPublish())).toBe(true);
    const before = rows(siteDb, 'SELECT body FROM made_together_cache')[0].body;
    // An answer changed on the way (or signed for another request) is dropped; the last good one stays.
    const tamper = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const res = await toPublish()(input, init);
      const text = (await res.text()).replace('"listed":true', '"listed":false');
      return new Response(text, { status: res.status, headers: res.headers });
    }) as typeof fetch;
    expect(await site.refreshCredits(d1(siteDb), link, tamper, nowSec() + 10)).toBe(false);
    expect(rows(siteDb, 'SELECT body FROM made_together_cache')[0].body).toBe(before);
    // With the wrong key, nothing is asked.
    expect(await site.refreshCredits(d1(siteDb), { ...link, key: null }, toPublish())).toBe(false);
  });
});

describe('a hosted shop when publiSH can’t be reached', () => {
  it('hides a previously cached answer and disables credit calls when the shop is marked for isolation', async () => {
    await acceptedCedar();
    setSiteKey(CANDLES.site);
    current = siteDb;
    expect((await site.cachedCredits(d1(siteDb))).sold).toHaveLength(1);
    vi.stubEnv('PUBLISH_LOGIN_SITES', '{}');
    expect(await site.cachedCredits(d1(siteDb))).toMatchObject({ sold: [], helped: [], fetchedAt: 0 });
    expect(await site.pageCredits(d1(siteDb))).toEqual({ sold: [], helped: [] });
    expect(site.publishLink().key).toBeNull();
  });
  it('keeps its last answer, shows nothing when it never had one, and never throws', async () => {
    seedShop(siteDb);
    setSiteKey(CANDLES.site);
    current = siteDb;
    const found = (await getPublicPiece(d1(siteDb), 'cedar-jar'))!;
    // Never had an answer: empty, and the piece page still builds.
    expect(await site.cachedCredits(d1(siteDb))).toMatchObject({ sold: [], helped: [], fetchedAt: 0 });
    expect(await site.refreshCredits(d1(siteDb), await linkFor(), nowhere)).toBe(false);
    expect((await loadPieceCtx(d1(siteDb), found, null)).madeWith).toEqual([]);

    // A good answer, then publiSH goes away: the shop keeps showing it.
    expect(await credits.askCredit(pdb(), CANDLES.id, CARD.id, sitePiece(), { send })).toBe('sent');
    await credits.answerCredit(pdb(), await maker(CARD.id), lastId(), true);
    expect(await site.refreshCredits(d1(siteDb), await linkFor(), toPublish())).toBe(true);
    current = siteDb;
    expect(await site.refreshCredits(d1(siteDb), await linkFor(), nowhere, nowSec() + 7200)).toBe(false);
    expect((await loadPieceCtx(d1(siteDb), found, null)).madeWith).toEqual([{ name: 'Kim Clay', href: `${ORIGIN}/makers/m/kim-clay` }]);
    // But a copy that couldn't be refreshed for three days shows nothing: the partner may have taken it back.
    vi.setSystemTime(new Date(NOW.getTime() + site.SHOW_MAX_AGE_SEC * 1000 + 60_000));
    expect((await loadPieceCtx(d1(siteDb), found, null)).madeWith).toEqual([]);
    expect((await site.pageCredits(d1(siteDb))).helped).toEqual([]);
    vi.setSystemTime(NOW);

    // A page's background refresh asks at most once an hour, and a failure is quiet.
    const late = nowSec() + 7200;
    // Claimed (the copy is old), but publiSH is away: false, quietly; the next try waits an hour.
    expect(await site.refreshIfStale(d1(siteDb), await linkFor(), nowhere, late)).toBe(false);
    expect(rows(siteDb, 'SELECT tried_at FROM made_together_cache')[0].tried_at).toBe(late);
    expect(await site.refreshIfStale(d1(siteDb), await linkFor(), toPublish(), late + 60)).toBe(false);
    setSiteKey(CANDLES.site);
    current = siteDb;
    // A broken copy, or no table at all, reads as empty.
    siteDb.exec(`UPDATE made_together_cache SET body = '{not json'`);
    expect((await site.cachedCredits(d1(siteDb))).sold).toEqual([]);
    siteDb.exec('DROP TABLE made_together_cache');
    expect((await site.cachedCredits(d1(siteDb))).sold).toEqual([]);
    expect(await site.refreshIfStale(d1(siteDb), await linkFor(), nowhere, late + 7200)).toBe(false);
    expect((await loadPieceCtx(d1(siteDb), found, null)).madeWith).toEqual([]);
  });

  it('keeps only links back to publiSH’s own maker pages and https photos from an answer', () => {
    const a = site.readAnswer({
      me: { listed: true },
      sold: [
        { id: 1, slug: 'cedar-jar', partner: { name: 'Kim', href: 'https://evil.example/makers/m/kim' } },
        { id: 2, slug: 'cedar-jar', partner: { name: 'Kim', href: `${ORIGIN}/makers/m/kim-clay` } },
      ],
      helped: [{ id: 3, name: 'Mug', photo: 'javascript:alert(1)', url: 'http://shop.example/mug', seller: { name: 'Kim', href: `${ORIGIN}/makers/m/kim-clay` } }],
    });
    expect(a.sold.map((c) => c.id)).toEqual([2]);
    expect(a.helped).toEqual([]);
  });
});

describe('where the pages live', () => {
  it('publiSH answers the credit pages and routes; the private ones are never cached or indexed', async () => {
    expect(showcaseAllows('/makers/credits')).toBe(true);
    expect(showcaseAllows(sc.CREDITS_PATH)).toBe(true);
    expect(showcaseGate(new Request(`${ORIGIN}/api/publish/card/credit`, { method: 'POST' }))).toBeNull();
    expect(showcaseGate(new Request(`${ORIGIN}${sc.CREDITS_PATH}?site=x`, { method: 'POST' }))).toBeNull();
    const h = withJoinHeaders(new Request(`${ORIGIN}/makers/credits`), new Response('x'));
    expect(h.headers.get('cache-control')).toBe('private, no-store');
    expect(h.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    const p = withJoinHeaders(new Request(`${ORIGIN}/api/publish/card/credit`, { method: 'POST' }), new Response('x'));
    expect(p.headers.get('referrer-policy')).toBe('same-origin');
    // The credit lists show photos publiSH serves itself (lib/credit-photos.ts): their policy isn't widened.
    const csp = "default-src 'self'; img-src 'self' data:";
    for (const page of ['/makers/credits', '/makers/card']) {
      expect(withMakersImages(new Request(`${ORIGIN}${page}`), new Response('x', { headers: { 'content-security-policy': csp } })).headers.get('content-security-policy')).toBe(csp);
    }
    expect(showcaseAllows('/makers/credit-photo/12')).toBe(true);
    expect(showcaseAllows('/makers/credit-photo/x')).toBe(false);
    expect(withMakersImages(new Request(`${ORIGIN}/makers/new`), new Response('x', { headers: { 'content-security-policy': csp } })).headers.get('content-security-policy')).toBe(csp);
  });

  it('the card routes take only same-origin, signed-in posts', async () => {
    await as(CARD);
    expect((await act({ action: 'ask', piece: KEY_A, partner: '1' }, 'https://evil.example')).status).toBe(403);
    await as(null);
    expect(where(await act({ action: 'ask', piece: KEY_A, partner: '1' }))).toContain('/makers/new?error=signed_out');
    // A piece that isn't on the asker's own card.
    await as(CARD);
    expect(where(await act({ action: 'ask', piece: `cards/${'b'.repeat(24)}/${'3'.repeat(24)}.jpg`, partner: '1' }))).toContain('credit=bad');
    // A signed-out visitor to the credits page gets a sign-in prompt only.
    await as(null);
    expect(await creditsPage()).toContain('Get a sign-in link');
    // A card's own page offers the ask once listed.
    await as(CARD);
    const card = await html(CardPage({ searchParams: Promise.resolve({}) }));
    expect(card).toContain('Made with another maker');
    expect(card).toContain('Test Candle Co');
  });
});

describe('migration 0111', () => {
  it('needs a seller and partner that differ', () => {
    expect(() => publishDb.exec(`INSERT INTO maker_credits (seller_id, partner_id, piece_ref, piece_name, piece_url, created_at) VALUES (1, 1, 'site:x', 'X', 'https://a.example/x', 1)`)).toThrow();
  });
});

// ── Review fixes (PR #82) ─────────────────────────────────────────────────────────────────────────

/** A well-formed (tiny) JPEG: SOI, a JFIF APP0, a scan, EOI. Kept byte for byte: it carries no metadata. */
const JPEG = new Uint8Array([
  0xff, 0xd8,
  0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
  0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x12, 0x34,
  0xff, 0xd9,
]);
/** The network as the Workers see it: publiSH answers through its route, the candle shop serves a photo, the rest fails. */
const net = (publish: typeof fetch = toPublish(), photo: Uint8Array | string = JPEG): typeof fetch =>
  (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input instanceof Request ? input.url : input));
    if (u.origin === ORIGIN) return publish(input, init);
    if (u.origin === CANDLES.shop) return new Response(photo as BodyInit, { headers: { 'content-type': 'image/jpeg' } });
    throw new TypeError('fetch failed');
  }) as typeof fetch;
const cedarId = () => Number(rows(siteDb, `SELECT id FROM products WHERE slug = 'cedar-jar'`)[0].id);
/** The candle shop's own Worker: its key, publiSH's address, its D1. */
const asCandleShop = async () => {
  setSiteKey(CANDLES.site);
  vi.stubEnv('REPORT_KEY', await sr.siteReportKey(MASTER, CANDLES.site));
  vi.stubEnv('TRIAL_STATUS_URL', ORIGIN);
  current = siteDb;
};
const photoGet = async (id: number) => {
  const { GET } = await import('@/app/makers/credit-photo/[id]/route');
  setSiteKey('showcase');
  current = publishDb;
  return GET(new Request(`${ORIGIN}/makers/credit-photo/${id}`, { headers: cookieHeader ? { cookie: cookieHeader } : {} }), { params: Promise.resolve({ id: String(id) }) });
};
/** A hosted shop's accepted credit on its cedar jar, with Kim (a card) as the partner, and the shop's copy fresh. */
async function acceptedCedar() {
  // publiSH fetches the piece's photo from the shop after the answer.
  vi.stubGlobal('fetch', net());
  seedShop(siteDb);
  await asCandleShop();
  const link = await linkFor();
  expect(await site.askFromSite(link, { partner: CARD.id, slug: 'cedar-jar', name: 'Cedar jar candle', photo: `${CANDLES.shop}/api/images/products/cedar.jpg?w=768` }, net())).toBe('sent');
  await settle();
  const id = lastId();
  expect(await credits.answerCredit(pdb(), await maker(CARD.id), id, true)).toBe('ok');
  setSiteKey(CANDLES.site);
  expect(await site.refreshCredits(d1(siteDb), link, toPublish())).toBe(true);
  setSiteKey(CANDLES.site);
  current = siteDb;
  return { id, link };
}

describe('review 1: every maker an address owns', () => {
  it('card + shop on one address: the shop’s request can be answered and removed from the card’s sign-in', async () => {
    publishDb.exec(`UPDATE hosted_sites SET editor_email = '${CARD.email}' WHERE site_key = 'testwoodshop'`);
    expect(await credits.askCredit(pdb(), CANDLES.id, WOOD.id, sitePiece(), { send })).toBe('sent');
    const id = lastId();
    // Kim's card link lands on the request (it is the shop's, on her address).
    const token = await cards.issueLink(pdb(), CARD.email, nowSec(), null);
    expect(where(await signinRoute.POST(await formReq(`${ORIGIN}/api/publish/card/signin`, { token })))).toBe(`${ORIGIN}/makers/credits`);
    await as(CARD);
    const page = await creditsPage();
    expect(page).toContain('For Test Wood Shop');
    expect(page).toContain('For Kim Clay');
    expect(page).toContain('Cedar jar candle');
    expect(where(await act({ action: 'accept', id: String(id) }))).toContain('credit=accepted');
    expect((await credits.shownCredits(pdb())).map((c) => c.partner.id)).toEqual([WOOD.id]);
    expect(where(await act({ action: 'remove', id: String(id) }))).toContain('credit=removed');
    expect(await credits.shownCredits(pdb())).toEqual([]);
  });


  it('someone else’s credit is refused, whoever is signed in', async () => {
    expect(await credits.askCredit(pdb(), CARD.id, WOOD.id, cardPiece(), { send })).toBe('sent');
    const id = lastId();
    await as(CANDLES);
    expect(where(await act({ action: 'accept', id: String(id) }))).toContain('credit=gone');
    await credits.answerCredit(pdb(), await maker(WOOD.id), id, true);
    expect(where(await act({ action: 'remove', id: String(id) }))).toContain('credit=gone');
    expect(await credits.shownCredits(pdb())).toHaveLength(1);
    // An address that no longer belongs to a shop owns nothing of it.
    publishDb.exec(`UPDATE hosted_sites SET editor_email = 'new@testwoodshop.example' WHERE site_key = 'testwoodshop'`);
    await as(WOOD);
    expect(where(await act({ action: 'remove', id: String(id) }))).toContain('signed_out');
  });
});

describe('review 2: a piece that goes or changes on the hosted shop', () => {
  it('archive → hidden everywhere at once (deleted after 7 days still gone: re-check 3b)', async () => {
    const { id } = await acceptedCedar();
    expect((await credits.shownCredits(pdb())).map((c) => c.id)).toEqual([id]);
    vi.stubGlobal('fetch', net());
    await asCandleShop();
    expect((await pieceRoute.DELETE(new Request('https://testcandles.lefthanddev.com/api/admin/pieces/1', { method: 'DELETE' }), { params: Promise.resolve({ id: String(cedarId()) }) })).status).toBe(200);
    await settle();
    expect(rows(publishDb, `SELECT id, status FROM maker_credits WHERE piece_ref = 'site:cedar-jar'`)).toEqual([{ id, status: 'accepted' }]);
    expect(await credits.shownCredits(pdb())).toEqual([]);
    current = publishDb;
    setSiteKey('showcase');
    expect(await makerPage('kim-clay')).not.toContain('Pieces I helped make');
    // The photo is kept for the 7 days, and served to nobody while the credit is hidden.
    expect(bucket.keys('credits/')).toHaveLength(1);
    await as(null);
    expect((await photoGet(id)).status).toBe(404);
    setSiteKey(CANDLES.site);
    await site.refreshCredits(d1(siteDb), await linkFor(), toPublish());
    expect((await site.cachedCredits(d1(siteDb))).sold).toEqual([]);
  });

  it('rename → new name, and a new main photo follows', async () => {
    const { id } = await acceptedCedar();
    vi.stubGlobal('fetch', net());
    await asCandleShop();
    const piece = (await (await import('@/lib/catalog')).getPieceById(d1(siteDb), cedarId()))!;
    const body = {
      name: 'Cedar & smoke jar',
      menuId: piece.menuId,
      price: 24,
      images: ['/api/images/products/cedar-2.jpg'],
      finishes: [],
      sizes: [],
      stock: { kind: 'in-stock', qty: 5 },
      visible: true,
    };
    const res = await pieceRoute.PUT(new Request('https://testcandles.lefthanddev.com/api/admin/pieces/1', { method: 'PUT', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }), { params: Promise.resolve({ id: String(cedarId()) }) });
    expect(res.status).toBe(200);
    await settle();
    expect(rows(publishDb, `SELECT piece_name, piece_photo FROM maker_credits WHERE id = ${id}`)).toEqual([{ piece_name: 'Cedar & smoke jar', piece_photo: `${CANDLES.shop}/api/images/products/cedar-2.jpg?w=768` }]);
    current = publishDb;
    setSiteKey('showcase');
    expect(await makerPage('kim-clay')).toContain('Cedar &amp; smoke jar');
    // The new photo replaced the old one in publiSH's bucket.
    expect(bucket.keys('credits/')).toHaveLength(1);
  });

  it('publiSH unreachable during archive → hidden on the next admin load', async () => {
    const { id } = await acceptedCedar();
    vi.stubGlobal('fetch', nowhere);
    await asCandleShop();
    await pieceRoute.DELETE(new Request('https://testcandles.lefthanddev.com/api/admin/pieces/1', { method: 'DELETE' }), { params: Promise.resolve({ id: String(cedarId()) }) });
    await settle();
    expect(rows(publishDb, `SELECT id FROM maker_credits WHERE id = ${id}`)).toHaveLength(1);
    expect(rows(siteDb, 'SELECT slug, gone FROM made_together_outbox')).toEqual([{ slug: 'cedar-jar', gone: 1 }]);
    vi.stubGlobal('fetch', net());
    // The failed try backed the row off (re-check 2); the next admin load after that sends it.
    vi.setSystemTime(new Date(NOW.getTime() + 2 * 60_000));
    await asCandleShop();
    expect((await adminCreditsRoute.GET()).status).toBe(200);
    await settle();
    expect(rows(publishDb, `SELECT site_missing FROM maker_credits WHERE id = ${id}`)).toEqual([{ site_missing: 1 }]);
    expect(await credits.shownCredits(pdb())).toEqual([]);
    expect(rows(siteDb, 'SELECT slug FROM made_together_outbox')).toEqual([]);
  });

  it('publiSH’s safety net: a hosted credit on a piece missing from a fresh pull stops showing', async () => {
    expect(await credits.askCredit(pdb(), CANDLES.id, CARD.id, sitePiece(), { send })).toBe('sent');
    await credits.answerCredit(pdb(), await maker(CARD.id), lastId(), true);
    publishDb.exec(`UPDATE makers SET refreshed_at = '${NOW.toISOString()}' WHERE id = 1`);
    expect(await credits.shownCredits(pdb())).toHaveLength(1);
    publishDb.exec(`DELETE FROM maker_pieces WHERE maker_id = 1`);
    expect(await credits.shownCredits(pdb())).toEqual([]);
    // An old pull proves nothing: it shows.
    publishDb.exec(`UPDATE makers SET refreshed_at = '2026-12-01T00:00:00.000Z' WHERE id = 1`);
    expect(await credits.shownCredits(pdb())).toHaveLength(1);
    // A full card (the pull sends 8 at most) proves nothing either.
    publishDb.exec(`UPDATE makers SET refreshed_at = '${NOW.toISOString()}' WHERE id = 1`);
    for (let i = 0; i < 8; i++) publishDb.exec(`INSERT INTO maker_pieces (maker_id, name, photo, url, position) VALUES (1, 'P${i}', 'https://testcandles.lefthanddev.com/p.jpg', '${CANDLES.shop}/piece/p${i}', ${i})`);
    expect(await credits.shownCredits(pdb())).toHaveLength(1);
    // A piece with no photo is never in the pull (lib/market-listing.ts buildCard): missing from it proves nothing.
    publishDb.exec(`DELETE FROM maker_pieces WHERE maker_id = 1`);
    publishDb.exec(`UPDATE maker_credits SET piece_photo = '' WHERE seller_id = 1`);
    expect(await credits.shownCredits(pdb())).toHaveLength(1);
    publishDb.exec(`UPDATE maker_credits SET piece_photo = '${sitePiece().photo}' WHERE seller_id = 1`);
    // The shop's own panel says why it isn't showing.
    expect((await credits.creditsOf(pdb(), CANDLES.id)).sent[0]).toMatchObject({ hidden: true, why: 'piece_gone' });
  });
});

describe('review 3: partner photos go through publiSH', () => {
  it('an external photo URL is refused', async () => {
    seedShop(siteDb);
    await asCandleShop();
    expect(await site.askFromSite(await linkFor(), { partner: CARD.id, slug: 'cedar-jar', name: 'Cedar jar candle', photo: 'https://evil.example/tracker.jpg' }, net())).toBe('bad_photo');
    expect(rows(publishDb, 'SELECT COUNT(*) AS n FROM maker_credits')[0].n).toBe(0);
    expect(sent).toEqual([]);
  });

  it('the photo is fetched from the shop, kept under credits/, and served only while shown; it goes with the credit', async () => {
    const { id } = await acceptedCedar();
    expect(bucket.keys('credits/')).toHaveLength(1);
    // The shop's copy points at publiSH, not at the seller's site.
    expect((await site.cachedCredits(d1(siteDb))).sold).toHaveLength(1);
    current = publishDb;
    setSiteKey('showcase');
    expect((await credits.siteAnswer(pdb(), CARD.email && 'testcandles', undefined, ORIGIN)).sold).toHaveLength(1);
    const shown = (await credits.shownCredits(pdb()))[0];
    expect(shown.photo).toBe(`/makers/credit-photo/${id}`);
    await as(null);
    const ok = await photoGet(id);
    expect(ok.status).toBe(200);
    expect(new Uint8Array(await ok.arrayBuffer())).toEqual(JPEG);
    expect(ok.headers.get('x-content-type-options')).toBe('nosniff');
    // Hidden (the seller off the market): not served to the public.
    publishDb.exec(`UPDATE makers SET status = 'hidden' WHERE id = 1`);
    expect((await photoGet(id)).status).toBe(404);
    publishDb.exec(`UPDATE makers SET status = 'listed' WHERE id = 1`);
    // The partner removes it: not served, and the stored photo is deleted.
    expect(await credits.removeCredit(pdb(), CARD.id, id, { bucket: bucket as unknown as R2Bucket })).toBe(true);
    expect((await photoGet(id)).status).toBe(404);
    expect(bucket.keys('credits/')).toEqual([]);
  });

  it('a pending request’s photo is shown only to its two makers; strays are swept', async () => {
    vi.stubGlobal('fetch', net());
    seedShop(siteDb);
    await asCandleShop();
    expect(await site.askFromSite(await linkFor(), { partner: CARD.id, slug: 'cedar-jar', name: 'Cedar jar candle', photo: `${CANDLES.shop}/api/images/products/cedar.jpg` }, net())).toBe('sent');
    await settle();
    const id = lastId();
    await as(null);
    expect((await photoGet(id)).status).toBe(404);
    await as(CARD);
    const mine = await photoGet(id);
    expect(mine.status).toBe(200);
    expect(mine.headers.get('cache-control')).toBe('private, no-store');
    await as(WOOD);
    expect((await photoGet(id)).status).toBe(404);
    // A card deleted (ON DELETE CASCADE) leaves its photo behind; the daily cleanup sweeps it.
    expect(await cards.deleteCard(pdb(), null, CARD.email)).toBe(true);
    const [key] = bucket.keys('credits/');
    bucket.age(key, 2 * 3600_000);
    await credits.purgeCredits(pdb(), nowSec(), bucket as unknown as R2Bucket);
    expect(bucket.keys('credits/')).toEqual([]);
  });

  it('the CSP on /maker allows no https host but publiSH’s own (and staging’s on staging)', async () => {
    const { buildCsp } = await import('@/lib/security-headers');
    const { default: nextConfig } = await import('../next.config');
    const rules = await nextConfig.headers!();
    for (const r of rules.filter((x) => x.source === '/maker')) {
      for (const h of r.headers) expect(h.value).not.toMatch(/img-src [^;]*https:(\s|;|$)/);
    }
    const { withMakerPhotos } = await import('@/lib/maker-csp');
    const csp = buildCsp(false);
    const prod = withMakerPhotos('/maker', new Response('x', { headers: { 'content-security-policy': csp } }), undefined).headers.get('content-security-policy')!;
    expect(prod).toMatch(/img-src [^;]* https:\/\/publish\.lefthanddev\.com(;|$)/);
    expect(prod).not.toMatch(/img-src [^;]*https:(\s|;|$)/);
    const staging = withMakerPhotos('/maker', new Response('x', { headers: { 'content-security-policy': csp } }), 'https://publish-staging.your-account.workers.dev/').headers.get('content-security-policy')!;
    expect(staging).toMatch(/img-src [^;]* https:\/\/publish-staging\.your-account\.workers\.dev(;|$)/);
    // form-action names publiSH on every site; the pictures' list must not.
    expect(staging).not.toMatch(/img-src [^;]*publish\.lefthanddev\.com/);
    // Every other page keeps its policy.
    expect(withMakerPhotos('/about', new Response('x', { headers: { 'content-security-policy': csp } }), undefined).headers.get('content-security-policy')).toBe(csp);
    // The site keeps only photos on publiSH itself from an answer.
    const a = site.readAnswer(
      { helped: [{ id: 3, name: 'Mug', photo: 'https://evil.example/x.jpg', url: 'https://shop.example/mug', seller: { name: 'Kim', href: `${ORIGIN}/makers/m/kim-clay` } }] },
      ORIGIN
    );
    expect(a.helped[0].photo).toBe('');
  });
});

describe('review 4 and 5: the shop’s background refresh', () => {
  it('registers waitUntil before anything is awaited', async () => {
    const p = site.refreshSoon(d1(siteDb), await linkFor(), nowhere);
    expect(waitUntil).toHaveBeenCalledTimes(1);
    await p;
  });

  it('an older answer never overwrites a newer one', async () => {
    expect(await credits.askCredit(pdb(), CANDLES.id, CARD.id, sitePiece(), { send })).toBe('sent');
    const link = await linkFor();
    let releaseA!: () => void;
    const heldA = new Promise<void>((r) => (releaseA = r));
    // A starts first, with publiSH's answer from before the accept, and comes back last.
    const fetchA = (async (i: RequestInfo | URL, init?: RequestInit) => {
      const res = await toPublish()(i, init);
      await heldA;
      return res;
    }) as typeof fetch;
    setSiteKey(CANDLES.site);
    const a = site.refreshCredits(d1(siteDb), link, fetchA, Date.now());
    await new Promise((r) => setTimeout(r, 20));
    await credits.answerCredit(pdb(), await maker(CARD.id), lastId(), true);
    setSiteKey(CANDLES.site);
    expect(await site.refreshCredits(d1(siteDb), link, toPublish(), Date.now() + 5000)).toBe(true);
    releaseA();
    await a;
    expect((await site.cachedCredits(d1(siteDb))).sold).toHaveLength(1);
  });
});

describe('review 6 and 7: what the makers are told', () => {
  it('a removal promises hours, at most 3 days, never "within the hour"', async () => {
    const { REMOVED_NOTE } = await import('@/lib/credits-words');
    expect(REMOVED_NOTE).toMatch(/few hours/);
    expect(REMOVED_NOTE).toMatch(/3 days/);
    expect(panel.CREDIT_NOTES.removed.text).toBe(REMOVED_NOTE);
    for (const f of ['components/showcase/CreditsPanel.tsx', 'components/admin-ui/MadeWithPanel.tsx']) expect(readFileSync(path.join(process.cwd(), f), 'utf8')).not.toMatch(/within the hour/);
  });

  it('the privacy page says what the email log and each shop keep', async () => {
    setSiteKey('showcase');
    const text = (await html(PrivacyPage({}))).replace(/<[^>]+>/g, '').replace(/&rsquo;/g, '’');
    expect(text).toMatch(/email log keeps the partner’s address for 30 days/);
    expect(text).toMatch(/hosted shop keeps a copy of the credits’ names and pieces/);
  });

  it('a shop’s copy is emptied once it is over 3 days old', async () => {
    const { clearOldCreditCopy } = await import('@/lib/credits-site-purge');
    siteDb.exec(`INSERT INTO made_together_cache (id, body, fetched_at, tried_at) VALUES (1, '{"sold":[]}', ${nowSec() - 3600}, 0)`);
    await clearOldCreditCopy(d1(siteDb));
    expect(rows(siteDb, 'SELECT body FROM made_together_cache')[0].body).not.toBe('');
    await clearOldCreditCopy(d1(siteDb), nowSec() + site.SHOW_MAX_AGE_SEC);
    expect(rows(siteDb, 'SELECT body FROM made_together_cache')[0].body).toBe('');
  });
});

describe('review 8: re-asking and rate limits', () => {
  it('after the partner removes a credit, the seller can’t ask them about that piece again for 30 days', async () => {
    expect(await credits.askCredit(pdb(), CARD.id, CANDLES.id, cardPiece(), { send })).toBe('sent');
    const id = lastId();
    await credits.answerCredit(pdb(), await maker(CANDLES.id), id, true);
    expect(await credits.removeCredit(pdb(), CANDLES.id, id)).toBe(true);
    expect(await credits.shownCredits(pdb())).toEqual([]);
    expect(await credits.askCredit(pdb(), CARD.id, CANDLES.id, cardPiece(), { send })).toBe('exists');
    expect((await credits.creditsOf(pdb(), CARD.id)).sent[0].state).toBe('removed');
    expect((await credits.creditsOf(pdb(), CANDLES.id)).received).toEqual([]);
    // The hosted side keeps the state as it is.
    expect(site.readAnswer({ asked: [{ id: 1, slug: 'cedar-jar', partnerId: 3, partner: 'Kim', state: 'removed' }] }).asked[0].state).toBe('removed');
    await credits.purgeCredits(pdb(), nowSec() + credits.CREDIT_TTL_SEC + 1);
    vi.setSystemTime(new Date(NOW.getTime() + (credits.CREDIT_TTL_SEC + 2) * 1000));
    expect(await credits.askCredit(pdb(), CARD.id, CANDLES.id, cardPiece(), { send })).toBe('sent');
  });

  it('the admin’s list skips the signed GET while its copy is under a minute old', async () => {
    seedShop(siteDb);
    await asCandleShop();
    const calls: string[] = [];
    vi.stubGlobal('fetch', (async (i: RequestInfo | URL, init?: RequestInit) => {
      calls.push(String(i));
      return toPublish()(i, init);
    }) as typeof fetch);
    expect((await adminCreditsRoute.GET()).status).toBe(200);
    expect(calls).toHaveLength(1);
    await asCandleShop();
    expect((await adminCreditsRoute.GET()).status).toBe(200);
    expect(calls).toHaveLength(1);
    vi.setSystemTime(new Date(NOW.getTime() + 61_000));
    await asCandleShop();
    await adminCreditsRoute.GET();
    expect(calls).toHaveLength(2);
  });
});

describe('review 9: small items', () => {
  it('an accepted card-piece credit whose photo key is gone is deleted, and says "piece removed" until then', async () => {
    expect(await credits.askCredit(pdb(), CARD.id, CANDLES.id, cardPiece(KEY_B), { send })).toBe('sent');
    await credits.answerCredit(pdb(), await maker(CANDLES.id), lastId(), true);
    publishDb.exec(`DELETE FROM maker_pieces WHERE photo_key = '${KEY_B}'`);
    expect((await credits.creditsOf(pdb(), CARD.id)).sent[0]).toMatchObject({ hidden: true, why: 'piece_gone' });
    const card = renderToStaticMarkup(<panel.SentCredits items={(await credits.creditsOf(pdb(), CARD.id)).sent} />);
    expect(card).toContain('the piece is no longer on the shop');
    publishDb.exec(`UPDATE makers SET status = 'hidden' WHERE id = 1`);
    publishDb.exec(`INSERT INTO maker_pieces (maker_id, name, photo, url, position, photo_key) VALUES (3, 'Small bowl', '/makers/photo/${KEY_B}', 'https://shop.example/kimclay/bowl', 1, '${KEY_B}')`);
    expect((await credits.creditsOf(pdb(), CARD.id)).sent[0]).toMatchObject({ hidden: true, why: 'off_market' });
    publishDb.exec(`DELETE FROM maker_pieces WHERE photo_key = '${KEY_B}'`);
    await credits.purgeCredits(pdb());
    expect(rows(publishDb, 'SELECT COUNT(*) AS n FROM maker_credits')[0].n).toBe(0);
  });

  it('the ask answers the same whether or not the partner has an address we can email', async () => {
    publishDb.exec(`UPDATE hosted_sites SET editor_email = 'testcandles@preview.lefthanddev.com' WHERE site_key = 'testcandles'`);
    await as(CARD);
    expect(where(await act({ action: 'ask', piece: KEY_A, partner: String(CANDLES.id), back: 'card' }))).toBe(`${ORIGIN}/makers/card?credit=sent`);
    expect(sent).toEqual([]);
    expect(where(await act({ action: 'ask', piece: KEY_A, partner: String(WOOD.id), back: 'card' }))).toBe(`${ORIGIN}/makers/card?credit=sent`);
    expect(sent).toHaveLength(1);
  });
});

// ── Re-check fixes (PR #82, round 2) ──────────────────────────────────────────────────────────────

/** publiSH as a shop sees it, every call counted (method, and a POST's action and slug), answered by `answer`. */
function counted(answer: typeof fetch) {
  const calls: { method: string; action?: string; slug?: string }[] = [];
  const f = (async (i: RequestInfo | URL, init?: RequestInit) => {
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as { action?: string; slug?: string }) : {};
    calls.push({ method: init?.method ?? 'GET', action: body.action, slug: body.slug });
    return answer(i, init);
  }) as typeof fetch;
  return { calls, f };
}
/** A publiSH deployed before 'piece' existed: every POST gets a signed bad_request. */
const oldPublish = (key: string) =>
  (async (_i: RequestInfo | URL, init?: RequestInit) => {
    const nonce = new Headers(init?.headers).get(sr.H.nonce) ?? '';
    const body = JSON.stringify({ result: 'bad_request' });
    return new Response(body, { status: 400, headers: { 'content-type': 'application/json', [sr.H.sig]: await sc.signCreditAnswer(key, nonce, body) } });
  }) as typeof fetch;
/** A shop not on publiSH's board: an unsigned 401. */
const notOnBoard = (async () => new Response(JSON.stringify({ error: 'bad_signature' }), { status: 401 })) as typeof fetch;
const queue = (slug: string, agoMs = 0) =>
  siteDb.exec(`INSERT INTO made_together_outbox (slug, gone, name, photo, queued_at) VALUES ('${slug}', 1, '', '', ${Date.now() - agoMs})`);
const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000);
const privacyText = async () => {
  setSiteKey('showcase');
  return (await html(PrivacyPage({}))).replace(/<[^>]+>/g, '').replace(/&rsquo;/g, '’');
};

describe('re-check 2: the outbox backs off, has one drainer and an end', () => {
  it('two drains at once send each row once', async () => {
    await asCandleShop();
    current = publishDb;
    const link = await linkFor();
    for (const s of ['a-jar', 'b-jar', 'c-jar']) queue(s);
    const { calls, f } = counted(toPublish());
    await Promise.all([site.drainOutbox(d1(siteDb), link, f), site.drainOutbox(d1(siteDb), link, f)]);
    expect(calls.filter((c) => c.action === 'piece').map((c) => c.slug).sort()).toEqual(['a-jar', 'b-jar', 'c-jar']);
    expect(rows(siteDb, 'SELECT slug FROM made_together_outbox')).toEqual([]);
  });

  it('a signed bad_request (publiSH not yet updated) backs off instead of retrying at once', async () => {
    await asCandleShop();
    const link = await linkFor();
    queue('cedar-jar');
    const { calls, f } = counted(oldPublish(link.key));
    expect(await site.drainOutbox(d1(siteDb), link, f)).toBe(0);
    expect(calls).toHaveLength(1);
    expect(rows(siteDb, 'SELECT slug, attempts FROM made_together_outbox')).toEqual([{ slug: 'cedar-jar', attempts: 1 }]);
    await site.drainOutbox(d1(siteDb), link, f);
    expect(calls).toHaveLength(1);
    vi.setSystemTime(new Date(NOW.getTime() + 10 * 60_000));
    await site.drainOutbox(d1(siteDb), link, f);
    expect(calls).toHaveLength(2);
    expect(rows(siteDb, 'SELECT attempts FROM made_together_outbox')).toEqual([{ attempts: 2 }]);
  });

  it('a shop not on the board (401) backs off too', async () => {
    await asCandleShop();
    const link = await linkFor();
    queue('cedar-jar');
    const { calls, f } = counted(notOnBoard);
    await site.drainOutbox(d1(siteDb), link, f);
    await site.drainOutbox(d1(siteDb), link, f);
    expect(calls).toHaveLength(1);
  });

  it('a row is dropped after 3 days, unsent (publiSH’s own safety net covers it from there)', async () => {
    await asCandleShop();
    current = publishDb;
    const link = await linkFor();
    queue('old-jar', 3 * 86_400_000 + 1000);
    queue('new-jar');
    const { calls, f } = counted(toPublish());
    await site.drainOutbox(d1(siteDb), link, f);
    expect(calls.filter((c) => c.action === 'piece').map((c) => c.slug)).toEqual(['new-jar']);
    expect(rows(siteDb, 'SELECT slug FROM made_together_outbox')).toEqual([]);
    // The daily tidy drops it too, for a shop nobody signs in to.
    queue('old-jar', 3 * 86_400_000 + 1000);
    const { clearOldCreditCopy } = await import('@/lib/credits-site-purge');
    await clearOldCreditCopy(d1(siteDb));
    expect(rows(siteDb, 'SELECT slug FROM made_together_outbox')).toEqual([]);
  });

  it('an hour of admin loads (layout + Made with… panel) spends only a few signed calls while publiSH refuses', async () => {
    seedShop(siteDb);
    for (const s of ['a-jar', 'b-jar', 'c-jar']) queue(s);
    const { calls, f } = counted(notOnBoard);
    vi.stubGlobal('fetch', f);
    for (let m = 0; m < 60; m++) {
      vi.setSystemTime(new Date(NOW.getTime() + m * 60_000));
      await asCandleShop();
      site.syncPiecesSoon(d1(siteDb));
      expect((await adminCreditsRoute.GET()).status).toBe(200);
      await settle();
    }
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.length).toBeLessThanOrEqual(12);
    expect(readFileSync(path.join(process.cwd(), 'app/(admin)/admin/layout.tsx'), 'utf8')).toContain('syncPiecesSoon(getD1())');
  });

  it('with no copy to go by, only a few changed pieces are queued; a copy that lists none queues nothing', async () => {
    seedShop(siteDb);
    await asCandleShop();
    vi.stubGlobal('fetch', nowhere);
    const before = Array.from({ length: 30 }, (_, i) => ({ slug: `gone-${i}`, name: `Gone ${i}`, images: [] as string[] }));
    await site.notePieceChanges(d1(siteDb), before);
    await settle();
    const n = Number(rows(siteDb, 'SELECT COUNT(*) AS n FROM made_together_outbox')[0].n);
    expect(n).toBeGreaterThan(0);
    expect(n).toBeLessThanOrEqual(20);
    siteDb.exec('DELETE FROM made_together_outbox');
    siteDb.exec(`INSERT OR REPLACE INTO made_together_cache (id, body, fetched_at, tried_at) VALUES (1, '{"me":{"listed":true}}', ${nowSec()}, ${nowSec()})`);
    await site.notePieceChanges(d1(siteDb), before);
    expect(rows(siteDb, 'SELECT slug FROM made_together_outbox')).toEqual([]);
  });
});

describe('re-check 3: a hosted credit judged gone 7 days in a row is deleted, as the privacy page says', () => {
  /** A fresh pull of the candle shop that has another piece but not the cedar jar. */
  const pullWithout = (at: Date) =>
    publishDb.exec(`DELETE FROM maker_pieces WHERE maker_id = 1;
      INSERT INTO maker_pieces (maker_id, name, photo, url, position) VALUES (1, 'Pine jar', 'https://testcandles.lefthanddev.com/p.jpg', '${CANDLES.shop}/piece/pine-jar', 0);
      UPDATE makers SET refreshed_at = '${at.toISOString()}' WHERE id = 1`);
  const purgeOn = async (n: number) => {
    vi.setSystemTime(day(n));
    await credits.purgeCredits(pdb(), nowSec(), bucket as unknown as R2Bucket);
  };
  const exists = (id: number) => rows(publishDb, `SELECT id FROM maker_credits WHERE id = ${id}`).length === 1;

  it('deleted with its photo after 7 days missing from fresh pulls, not before', async () => {
    const { id } = await acceptedCedar();
    expect(bucket.keys('credits/')).toHaveLength(1);
    for (const n of [0, 3, 6]) {
      pullWithout(day(n));
      await purgeOn(n);
    }
    expect(rows(publishDb, `SELECT gone_since FROM maker_credits WHERE id = ${id}`)).toEqual([{ gone_since: Math.floor(NOW.getTime() / 1000) }]);
    expect(exists(id)).toBe(true);
    pullWithout(day(8));
    await purgeOn(8);
    expect(exists(id)).toBe(false);
    expect(bucket.keys('credits/')).toEqual([]);
    expect(await privacyText()).toMatch(/hidden at once and deleted with its photo once it has been gone from their shop for 7 days in a row/);
  });

  it('a piece that comes back starts the count again', async () => {
    const { id } = await acceptedCedar();
    pullWithout(day(0));
    await purgeOn(0);
    publishDb.exec(`INSERT INTO maker_pieces (maker_id, name, photo, url, position) VALUES (1, 'Cedar jar candle', 'https://testcandles.lefthanddev.com/c.jpg', '${CANDLES.shop}/piece/cedar-jar', 1);
      UPDATE makers SET refreshed_at = '${day(5).toISOString()}' WHERE id = 1`);
    await purgeOn(5);
    expect(rows(publishDb, `SELECT gone_since FROM maker_credits WHERE id = ${id}`)).toEqual([{ gone_since: null }]);
    pullWithout(day(6));
    await purgeOn(6);
    pullWithout(day(10));
    await purgeOn(10);
    expect(exists(id)).toBe(true);
  });

  it('a shop behind its Go Live switch (an empty pull) for 8 days keeps its credits; so does a stale pull', async () => {
    const { id } = await acceptedCedar();
    for (const n of [0, 4, 8]) {
      publishDb.exec(`DELETE FROM maker_pieces WHERE maker_id = 1; UPDATE makers SET refreshed_at = '${day(n).toISOString()}' WHERE id = 1`);
      await purgeOn(n);
    }
    expect(exists(id)).toBe(true);
    // Judged gone once, then the pulls stop: nothing proves it is still gone, so it stays.
    pullWithout(day(9));
    await purgeOn(9);
    await purgeOn(17);
    expect(exists(id)).toBe(true);
  });
});

describe('re-check 3b: the daily pull asks the shop about its credited pieces', () => {
  const SLUGS = 'x-publish-credit-slugs';
  const purgeOn = async (n: number) => {
    vi.setSystemTime(day(n));
    await credits.purgeCredits(pdb(), nowSec(), bucket as unknown as R2Bucket);
  };
  const exists = (id: number) => rows(publishDb, `SELECT id FROM maker_credits WHERE id = ${id}`).length === 1;
  /** The candle shop's own market-card route, as publiSH's pull reaches it. `old`: a site from before the check, which
   *  never sees its headers. `seen`: the headers of each request. */
  const toShopCard =
    (opts: { old?: boolean; seen?: Headers[] } = {}): typeof fetch =>
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const u = new URL(String(input));
      if (u.origin !== CANDLES.shop || u.pathname !== '/api/publish/market-card') throw new TypeError('fetch failed');
      const headers = new Headers(init?.headers);
      opts.seen?.push(new Headers(headers));
      if (opts.old) for (const h of [...headers.keys()]) if (h.startsWith('x-publish-credit')) headers.delete(h);
      const was = current;
      current = siteDb;
      setSiteKey(CANDLES.site);
      vi.stubEnv('REPORT_KEY', await sr.siteReportKey(MASTER, CANDLES.site));
      try {
        const { GET } = await import('@/app/api/publish/market-card/route');
        return await GET(new Request(u, { headers }));
      } finally {
        current = was;
        setSiteKey('showcase');
      }
    };
  /** publiSH's daily pull of the candle shop, at `at`. */
  const pullCandles = async (at: Date, fetcher: typeof fetch) => {
    vi.setSystemTime(at);
    current = publishDb;
    setSiteKey('showcase');
    const market = await import('@/lib/market');
    const t = (await market.pullTargets(pdb(), at)).find((x) => x.key === CANDLES.site)!;
    expect(t.origins[0]).toBe(CANDLES.shop);
    return market.pullSite(pdb(), t, MASTER, at, fetcher);
  };
  /** The shop listed, with 9 photographed pieces ahead of the cedar jar: its card is full and the jar isn't on it. */
  const fullShop = () => {
    siteDb.exec(`INSERT OR REPLACE INTO market_listing (id, listed, craft) VALUES (1, 1, 'candles')`);
    for (let i = 0; i < 9; i++) siteDb.exec(`INSERT INTO products (slug, name, price, stock_qty, images, menu_id, visible, position) VALUES ('jar-${i}', 'Jar ${i}', 20, 3, '["/api/images/products/jar-${i}.jpg"]', 1, 1, ${i - 10})`);
  };
  const archiveCedar = () => siteDb.exec(`UPDATE products SET archived_at = CURRENT_TIMESTAMP WHERE slug = 'cedar-jar'`);

  it('a full-card shop whose credited piece is archived and whose message never arrives: hidden at the next pull, deleted after 7 days with its photo', async () => {
    const { id } = await acceptedCedar();
    fullShop();
    // On the shop but not on the full card: the shop says it's there, so it shows.
    expect(await pullCandles(day(-1), toShopCard())).toBe('listed');
    expect(rows(publishDb, 'SELECT COUNT(*) AS n FROM maker_pieces WHERE maker_id = 1')[0].n).toBe(8);
    expect(await credits.shownCredits(pdb())).toHaveLength(1);
    archiveCedar();
    await pullCandles(day(0), toShopCard());
    expect(await credits.shownCredits(pdb())).toEqual([]);
    expect((await credits.creditsOf(pdb(), CANDLES.id)).sent[0]).toMatchObject({ hidden: true, why: 'piece_gone' });
    await purgeOn(0);
    for (const n of [3, 6]) {
      await pullCandles(day(n), toShopCard());
      await purgeOn(n);
    }
    expect(exists(id)).toBe(true);
    expect(bucket.keys('credits/')).toHaveLength(1);
    await pullCandles(day(8), toShopCard());
    await purgeOn(8);
    expect(exists(id)).toBe(false);
    expect(bucket.keys('credits/')).toEqual([]);
  });

  it('an older site that doesn’t answer the check is unknown: nothing hidden or deleted', async () => {
    const { id } = await acceptedCedar();
    fullShop();
    archiveCedar();
    const seen: Headers[] = [];
    for (const n of [0, 4, 8]) {
      expect(await pullCandles(day(n), toShopCard({ old: true, seen }))).toBe('listed');
      await purgeOn(n);
    }
    // publiSH asked; the site never saw it.
    expect(seen[0].get(SLUGS)).toBe('cedar-jar');
    expect(exists(id)).toBe(true);
    expect(await credits.shownCredits(pdb())).toHaveLength(1);
  });

  it('a shop behind Go Live, or an answer gone stale, is unknown: the clock neither starts nor finishes', async () => {
    const { id } = await acceptedCedar();
    fullShop();
    archiveCedar();
    siteDb.exec('UPDATE shop_settings SET live = 0');
    const seen: Headers[] = [];
    for (const n of [0, 4, 8]) {
      await pullCandles(day(n), toShopCard({ seen }));
      await purgeOn(n);
    }
    expect(seen[0].get(SLUGS)).toBe('cedar-jar');
    expect(rows(publishDb, `SELECT gone_since, site_checked_at FROM maker_credits WHERE id = ${id}`)).toEqual([{ gone_since: null, site_checked_at: null }]);
    expect(exists(id)).toBe(true);
    // Live again: one answer says it's gone (hidden, the clock starts); then the pulls fail and that answer goes stale.
    siteDb.exec('UPDATE shop_settings SET live = 1');
    await pullCandles(day(9), toShopCard());
    await purgeOn(9);
    expect(await credits.shownCredits(pdb())).toEqual([]);
    for (const n of [12, 17]) {
      await pullCandles(day(n), nowhere);
      await purgeOn(n);
    }
    expect(exists(id)).toBe(true);
  });

  it('the slug list is capped at 100 both ways, and the next pull asks about the rest first', async () => {
    seedShop(siteDb);
    siteDb.exec(`INSERT OR REPLACE INTO market_listing (id, listed, craft) VALUES (1, 1, 'candles')`);
    for (let i = 0; i < 150; i++)
      publishDb.exec(`INSERT INTO maker_credits (seller_id, partner_id, piece_ref, piece_name, piece_url, status, created_at) VALUES (1, 3, 'site:p-${i}', 'P', '${CANDLES.shop}/piece/p-${i}', 'accepted', ${nowSec()})`);
    const seen: Headers[] = [];
    await pullCandles(day(0), toShopCard({ seen }));
    expect(seen[0].get(SLUGS)!.split(',')).toHaveLength(100);
    expect(rows(publishDb, 'SELECT COUNT(*) AS n FROM maker_credits WHERE site_checked_at IS NOT NULL')[0].n).toBe(100);
    await pullCandles(day(1), toShopCard({ seen }));
    expect(rows(publishDb, 'SELECT COUNT(*) AS n FROM maker_credits WHERE site_checked_at IS NOT NULL')[0].n).toBe(150);
    // A list over the cap gets no answer about it, even signed.
    const key = await sr.siteReportKey(MASTER, CANDLES.site);
    const base = await sm.signMarketRequest(key, CANDLES.site);
    const list = Array.from({ length: 101 }, (_, i) => `p-${i}`).join(',');
    const sig = await sr.hmac(key, ['publiSH market credit pieces', base[sr.H.nonce], list].join('\n'));
    const res = await toShopCard()(`${CANDLES.shop}/api/publish/market-card`, { headers: { ...base, [SLUGS]: list, 'x-publish-credit-sig': sig } });
    const body = (await res.json()) as { listed: boolean; creditPieces?: unknown };
    expect(body.listed).toBe(true);
    expect(body.creditPieces).toBeUndefined();
    // The same list at the cap is answered (the shop has none of them).
    const base2 = await sm.signMarketRequest(key, CANDLES.site);
    const list2 = Array.from({ length: 100 }, (_, i) => `p-${i}`).join(',');
    const sig2 = await sr.hmac(key, ['publiSH market credit pieces', base2[sr.H.nonce], list2].join('\n'));
    const res2 = await toShopCard()(`${CANDLES.shop}/api/publish/market-card`, { headers: { ...base2, [SLUGS]: list2, 'x-publish-credit-sig': sig2 } });
    expect(((await res2.json()) as { creditPieces?: unknown }).creditPieces).toEqual({ present: [] });
  });

  it('a shop with 250 credited pieces: an archived one stays hidden on the days its slug isn’t asked about', async () => {
    seedShop(siteDb);
    siteDb.exec(`INSERT OR REPLACE INTO market_listing (id, listed, craft) VALUES (1, 1, 'candles')`);
    for (let i = 0; i < 250; i++) {
      siteDb.exec(`INSERT INTO products (slug, name, price, stock_qty, images, menu_id, visible, position) VALUES ('p-${i}', 'P ${i}', 20, 3, '["/api/images/products/p-${i}.jpg"]', 1, 1, ${i - 300})`);
      publishDb.exec(`INSERT INTO maker_credits (seller_id, partner_id, piece_ref, piece_name, piece_photo, piece_url, status, created_at, answered_at) VALUES (1, 3, 'site:p-${i}', 'P ${i}', '${CANDLES.shop}/api/images/products/p-${i}.jpg', '${CANDLES.shop}/piece/p-${i}', 'accepted', ${nowSec()}, ${nowSec()})`);
    }
    siteDb.exec(`UPDATE products SET archived_at = CURRENT_TIMESTAMP WHERE slug = 'p-5'`);
    const seen: Headers[] = [];
    const hidden = async () => !(await credits.shownCredits(pdb())).some((c) => c.ref.kind === 'site' && c.ref.slug === 'p-5');
    for (let n = 0; n < 5; n++) {
      await pullCandles(day(n), toShopCard({ seen }));
      expect(await hidden(), `day ${n}`).toBe(true);
    }
    // The slug really was left out of some days' asks.
    expect(seen.filter((h) => !h.get(SLUGS)!.split(',').includes('p-5')).length).toBeGreaterThan(0);
    expect(rows(publishDb, 'SELECT COUNT(*) AS n FROM maker_credits')[0].n).toBe(250);
  });

  it('owner rule: a menu switched to draft and back the same day keeps its accepted credits, hidden only meanwhile', async () => {
    const { id } = await acceptedCedar();
    vi.stubGlobal('fetch', net());
    const menusRoute = await import('@/app/api/admin/menus/[id]/route');
    const menu = (status: string) => {
      const body = JSON.stringify({ title: 'Winter', slug: 'winter', served: '', status, accent: '#7a4b2a', note: '', cover: null, courses: [] });
      return menusRoute.PUT(new Request('https://testcandles.lefthanddev.com/api/admin/menus/1', { method: 'PUT', body, headers: { 'content-type': 'application/json', 'content-length': String(body.length) } }), { params: Promise.resolve({ id: '1' }) });
    };
    await asCandleShop();
    expect((await menu('draft')).status).toBe(200);
    await settle();
    expect(rows(publishDb, `SELECT status FROM maker_credits WHERE id = ${id}`)).toEqual([{ status: 'accepted' }]);
    expect(await credits.shownCredits(pdb())).toEqual([]);
    expect(bucket.keys('credits/')).toHaveLength(1);
    await asCandleShop();
    expect((await menu('current')).status).toBe(200);
    await settle();
    expect((await credits.shownCredits(pdb())).map((c) => c.id)).toEqual([id]);
    expect(rows(publishDb, `SELECT status, gone_since FROM maker_credits WHERE id = ${id}`)).toEqual([{ status: 'accepted', gone_since: null }]);
  });

  it('owner rule: a piece the shop says is gone is hidden at once and deleted, with its photo, after 7 days in a row', async () => {
    const { id } = await acceptedCedar();
    siteDb.exec(`INSERT OR REPLACE INTO market_listing (id, listed, craft) VALUES (1, 1, 'candles')`);
    vi.stubGlobal('fetch', net());
    await asCandleShop();
    expect((await pieceRoute.DELETE(new Request('https://testcandles.lefthanddev.com/api/admin/pieces/1', { method: 'DELETE' }), { params: Promise.resolve({ id: String(cedarId()) }) })).status).toBe(200);
    await settle();
    expect(exists(id)).toBe(true);
    expect(await credits.shownCredits(pdb())).toEqual([]);
    for (const n of [1, 3, 6]) {
      await pullCandles(day(n), toShopCard());
      await purgeOn(n);
    }
    expect(exists(id)).toBe(true);
    expect(bucket.keys('credits/')).toHaveLength(1);
    await pullCandles(day(8), toShopCard());
    await purgeOn(8);
    expect(exists(id)).toBe(false);
    expect(bucket.keys('credits/')).toEqual([]);
    expect(await privacyText()).toMatch(/hidden at once and deleted with its photo once it has been gone from their shop for 7 days in a row/);
  });
});

describe('re-check 2b: a rename with a photo publiSH won’t take', () => {
  /** publiSH answering a 'piece' POST with `result(body)`, signed for the request. */
  const fakePublish = (key: string, result: (b: { photo?: string }) => string, calls: { photo?: string }[]) =>
    (async (_i: RequestInfo | URL, init?: RequestInit) => {
      const b = JSON.parse(String(init?.body ?? '{}')) as { photo?: string };
      if (init?.method === 'POST') calls.push(b);
      const nonce = new Headers(init?.headers).get(sr.H.nonce) ?? '';
      const body = JSON.stringify({ result: result(b) });
      return new Response(body, { status: 200, headers: { 'content-type': 'application/json', [sr.H.sig]: await sc.signCreditAnswer(key, nonce, body) } });
    }) as typeof fetch;

  it('the new name still lands and the kept photo stays', async () => {
    const { id } = await acceptedCedar();
    const before = rows(publishDb, `SELECT photo_key FROM maker_credits WHERE id = ${id}`)[0].photo_key;
    current = publishDb;
    siteDb.exec(`INSERT INTO made_together_outbox (slug, gone, name, photo, queued_at) VALUES ('cedar-jar', 0, 'Cedar and smoke jar', 'https://elsewhere.example/x.jpg', ${Date.now()})`);
    expect(await site.drainOutbox(d1(siteDb), await linkFor(), toPublish())).toBe(1);
    expect(rows(publishDb, `SELECT piece_name, photo_key FROM maker_credits WHERE id = ${id}`)).toEqual([{ piece_name: 'Cedar and smoke jar', photo_key: before }]);
    expect(rows(siteDb, 'SELECT slug FROM made_together_outbox')).toEqual([]);
  });

  it('an answer of bad_photo is delivered only once the name has gone through without the photo', async () => {
    await asCandleShop();
    const link = await linkFor();
    siteDb.exec(`INSERT INTO made_together_outbox (slug, gone, name, photo, queued_at) VALUES ('cedar-jar', 0, 'Cedar and smoke jar', 'https://elsewhere.example/x.jpg', ${Date.now()})`);
    const calls: { photo?: string }[] = [];
    await site.drainOutbox(d1(siteDb), link, fakePublish(link.key, (b) => (b.photo ? 'bad_photo' : 'ok'), calls));
    expect(calls.map((c) => c.photo)).toEqual(['https://elsewhere.example/x.jpg', '']);
    expect(rows(siteDb, 'SELECT slug FROM made_together_outbox')).toEqual([]);
    // If the name-only try fails too, the row stays (backed off).
    siteDb.exec(`INSERT INTO made_together_outbox (slug, gone, name, photo, queued_at) VALUES ('pine-jar', 0, 'Pine jar', 'https://elsewhere.example/y.jpg', ${Date.now()})`);
    await site.drainOutbox(d1(siteDb), link, fakePublish(link.key, () => 'bad_photo', []));
    expect(rows(siteDb, 'SELECT slug FROM made_together_outbox')).toEqual([{ slug: 'pine-jar' }]);
  });
});

describe('re-check 4: one shop per link', () => {
  /** Asks for a sign-in link the way /makers/new does (with its `for`); the answer, the email and the link's token. */
  const linkIn = async (email: string, forId?: number) => {
    current = publishDb;
    setSiteKey('showcase');
    cookieHeader = '';
    const linkRoute = await import('@/app/api/publish/card/link/route');
    const n = sent.length;
    const res = await linkRoute.POST(await formReq(`${ORIGIN}/api/publish/card/link`, { email, ...(forId ? { for: String(forId) } : {}) }));
    const mail = sent[n];
    return { res, mail, token: /#t=([A-Za-z0-9_-]+)/.exec(String(mail?.text ?? ''))?.[1] ?? '' };
  };
  const signIn = async (token: string) => {
    const r = await signinRoute.POST(await formReq(`${ORIGIN}/api/publish/card/signin`, { token }));
    cookieHeader = (r.headers.get('set-cookie') ?? '').split(';')[0];
    return r;
  };

  it('a link for shop A can’t accept a credit for shop B on the same address; B’s own link can', async () => {
    publishDb.exec(`UPDATE hosted_sites SET editor_email = '${CANDLES.email}' WHERE site_key = 'testwoodshop'`);
    expect(await credits.askCredit(pdb(), CARD.id, WOOD.id, cardPiece(), { send })).toBe('sent');
    const id = lastId();
    // The email about B carries B to the sign-in: the credits page, /makers/new, then its form.
    expect(String(sent.at(-1)!.text)).toContain(`${ORIGIN}/makers/credits?for=${WOOD.id}`);
    cookieHeader = '';
    expect(await creditsPage({ for: String(WOOD.id) })).toContain(`/makers/new?for=${WOOD.id}`);
    const { default: NewCardPage } = await import('@/app/makers/new/page');
    expect(await html(NewCardPage({ searchParams: Promise.resolve({ for: String(WOOD.id) }) }))).toContain(`name="for" value="${WOOD.id}"`);
    // A's link acts for A only.
    await signIn((await linkIn(CANDLES.email, CANDLES.id)).token);
    expect(where(await act({ action: 'accept', id: String(id) }))).toContain('credit=gone');
    const page = await creditsPage();
    expect(page).toContain('Signed in as Test Candle Co');
    expect(page).toContain('Test Wood Shop');
    expect(page).toContain('answer its credits from the email we sent about it');
    expect(page).not.toContain('Speckled mug');
    // B's link acts for B.
    await signIn((await linkIn(CANDLES.email, WOOD.id)).token);
    expect(where(await act({ action: 'accept', id: String(id) }))).toContain('credit=accepted');
  });

  it('signed in for shop A, the page B’s email opens offers a sign-in for B, and that one answers B', async () => {
    publishDb.exec(`UPDATE hosted_sites SET editor_email = '${CANDLES.email}' WHERE site_key = 'testwoodshop'`);
    expect(await credits.askCredit(pdb(), CARD.id, WOOD.id, cardPiece(), { send })).toBe('sent');
    const id = lastId();
    await signIn((await linkIn(CANDLES.email, CANDLES.id)).token);
    expect(await creditsPage({ for: String(WOOD.id) })).toContain(`href="/makers/new?for=${WOOD.id}"`);
    // Any id gets the same offer, so the page tells nobody which shops an address has; the shop it acts for gets none.
    expect(await creditsPage({ for: '999' })).toContain('href="/makers/new?for=999"');
    expect(await creditsPage({ for: String(CANDLES.id) })).not.toContain(`/makers/new?for=${CANDLES.id}`);
    // /makers/new keeps the shop even while signed in, and its link answers B.
    const { default: NewCardPage } = await import('@/app/makers/new/page');
    expect(await html(NewCardPage({ searchParams: Promise.resolve({ for: String(WOOD.id) }) }))).toContain(`name="for" value="${WOOD.id}"`);
    await signIn((await linkIn(CANDLES.email, WOOD.id)).token);
    expect(where(await act({ action: 'accept', id: String(id) }))).toContain('credit=accepted');
  });

  it('a card + shop address still works: the shop’s link acts for the shop and the card', async () => {
    publishDb.exec(`UPDATE hosted_sites SET editor_email = '${CARD.email}' WHERE site_key = 'testwoodshop'`);
    expect(await credits.askCredit(pdb(), CANDLES.id, WOOD.id, sitePiece(), { send })).toBe('sent');
    const toShop = lastId();
    expect(await credits.askCredit(pdb(), CANDLES.id, CARD.id, sitePiece(), { send })).toBe('sent');
    const toCard = lastId();
    expect(where(await signIn((await linkIn(CARD.email, WOOD.id)).token))).toBe(`${ORIGIN}/makers/credits`);
    expect(where(await act({ action: 'accept', id: String(toShop) }))).toContain('credit=accepted');
    expect(where(await act({ action: 'accept', id: String(toCard) }))).toContain('credit=accepted');
  });

  it('the answer and the email are the same whether or not the address owns the shop', async () => {
    const mine = await linkIn(CANDLES.email, CANDLES.id);
    const stranger = await linkIn('nobody@elsewhere.example', CANDLES.id);
    expect(where(stranger.res)).toBe(where(mine.res));
    const shape = (m: Record<string, unknown>) => ({ subject: m.subject, text: String(m.text).replace(/#t=[\w-]+/g, ''), html: String(m.html).replace(/#t=[\w-]+/g, '') });
    expect(shape(stranger.mail)).toEqual(shape(mine.mail));
    expect(rows(publishDb, `SELECT maker_id FROM card_logins WHERE email = 'nobody@elsewhere.example'`)).toEqual([{ maker_id: null }]);
    expect(rows(publishDb, `SELECT maker_id FROM card_logins WHERE email = '${CANDLES.email}'`)).toEqual([{ maker_id: CANDLES.id }]);
  });
});

describe('re-check 5: the pull’s pieces with photos, however many photo-less ones come first', () => {
  it('a shop with many photo-less pieces early in the list still sends its piece with a photo', async () => {
    seedShop(siteDb);
    setSiteKey(CANDLES.site);
    siteDb.exec(`INSERT OR REPLACE INTO market_listing (id, listed, craft) VALUES (1, 1, 'candles')`);
    for (let i = 0; i < 20; i++) siteDb.exec(`INSERT INTO products (slug, name, price, stock_qty, images, menu_id, visible, position) VALUES ('bare-${i}', 'Bare ${i}', 10, 1, '[]', 1, 1, ${i - 40})`);
    siteDb.exec(`INSERT INTO products (slug, name, price, stock_qty, images, menu_id, visible, position) VALUES ('broken', 'Broken', 10, 1, 'not json', 1, 1, -50)`);
    const { buildCard } = await import('@/lib/market-listing');
    const card = (await buildCard(d1(siteDb), CANDLES.shop)) as { listed: boolean; pieces: { slug: string }[] };
    expect(card.pieces.map((p) => p.slug)).toEqual(['cedar-jar']);
  });
});

describe('re-check 6: a kept credit photo carries no metadata', () => {
  const enc = (s: string) => [...new TextEncoder().encode(s)];
  const bytes = (...parts: (number[] | string | Uint8Array)[]) => new Uint8Array(parts.flatMap((p) => (typeof p === 'string' ? enc(p) : [...p])));
  const has = (b: Uint8Array, s: string) => Buffer.from(b).includes(Buffer.from(s));
  const be16 = (n: number) => [n >> 8, n & 255];
  const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const le32 = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
  // EXIF (big-endian TIFF): IFD0 with Orientation 6, then where-it-was-taken text.
  const tiff = bytes('MM', [0, 42], be32(8), be16(1), be16(0x0112), be16(3), be32(1), [0, 6, 0, 0], be32(0), 'GPS 39.7N 121.8W SECRET');
  const app1 = bytes([0xff, 0xe1], be16(2 + 6 + tiff.length), 'Exif', [0, 0], tiff);
  const xmp = bytes([0xff, 0xe1], be16(2 + 29 + 6), 'http://ns.adobe.com/xap/1.0/', [0], 'SECRET');
  const com = bytes([0xff, 0xfe], be16(2 + 13), 'camera SECRET');
  const jpegWithExif = bytes(JPEG.slice(0, 20), app1, xmp, com, JPEG.slice(20));

  it('JPEG: EXIF, XMP and comments go; the image stays (lib/strip-metadata.ts, shared with review photos)', async () => {
    vi.stubGlobal('fetch', net(toPublish(), jpegWithExif));
    seedShop(siteDb);
    await asCandleShop();
    expect(await site.askFromSite(await linkFor(), { partner: CARD.id, slug: 'cedar-jar', name: 'Cedar jar candle', photo: `${CANDLES.shop}/api/images/products/cedar.jpg` }, net())).toBe('sent');
    await settle();
    const [key] = bucket.keys('credits/');
    const kept = bucket.objects.get(key)!.body;
    expect(has(kept, 'SECRET')).toBe(false);
    expect(has(kept, 'http://ns.adobe.com')).toBe(false);
    expect([...kept.slice(0, 20)]).toEqual([...JPEG.slice(0, 20)]);
    expect([...kept.slice(kept.length - (JPEG.length - 20))]).toEqual([...JPEG.slice(20)]);
    expect(has(kept, 'Exif')).toBe(false);
  });

  it('PNG text chunks and WebP EXIF/XMP go; a file that doesn’t parse isn’t kept', async () => {
    const { stripMetadata: stripPhotoMetadata } = await import('@/lib/strip-metadata');
    const chunk = (type: string, data: number[]) => bytes(be32(data.length), type, data, [0, 0, 0, 0]);
    const png = bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], chunk('IHDR', Array(13).fill(1)), chunk('tEXt', enc('Comment\0SECRET')), chunk('iTXt', enc('XML\0\0\0\0\0SECRET')), chunk('eXIf', enc('SECRET')), chunk('IDAT', [1, 2, 3]), chunk('IEND', []));
    const p = stripPhotoMetadata(png, 'image/png')!;
    expect(has(p, 'SECRET')).toBe(false);
    expect(has(p, 'IDAT')).toBe(true);
    expect(has(p, 'IEND')).toBe(true);

    const wchunk = (fourcc: string, data: number[]) => bytes(fourcc, le32(data.length), data, data.length % 2 ? [0] : []);
    const body = bytes(wchunk('VP8X', [0x0c, 0, 0, 0, 0, 0, 0, 0, 0, 0]), wchunk('VP8 ', [0x30, 0x01, 0x00, 0x9d, 0x01, 0x2a, 0x01, 0x00, 0x01, 0x00]), wchunk('EXIF', enc('SECRET')), wchunk('XMP ', enc('SECRET!')));
    const webp = bytes('RIFF', le32(4 + body.length), 'WEBP', body);
    const w = stripPhotoMetadata(webp, 'image/webp')!;
    expect(has(w, 'SECRET')).toBe(false);
    expect(has(w, 'VP8 ')).toBe(true);
    expect(new DataView(w.buffer, w.byteOffset).getUint32(4, true)).toBe(w.length - 8);
    expect(w[20] & 0x0c).toBe(0);

    expect(stripPhotoMetadata(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 1, 2]), 'image/jpeg')).toBeNull();
    expect(stripPhotoMetadata(png.slice(0, 40), 'image/png')).toBeNull();
    // Through the real path: a truncated JPEG is fetched, nothing is kept.
    vi.stubGlobal('fetch', net(toPublish(), new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 1, 2])));
    seedShop(siteDb);
    await asCandleShop();
    expect(await site.askFromSite(await linkFor(), { partner: CARD.id, slug: 'cedar-jar', name: 'Cedar jar candle', photo: `${CANDLES.shop}/api/images/products/cedar.jpg` }, net())).toBe('sent');
    await settle();
    expect(bucket.keys('credits/')).toEqual([]);
  });
});

describe('re-check 7: smaller items', () => {
  it('two refreshes in the same second: the one started last wins, whichever lands first', async () => {
    expect(await credits.askCredit(pdb(), CANDLES.id, CARD.id, sitePiece(), { send })).toBe('sent');
    const link = await linkFor();
    let releaseA!: () => void;
    const heldA = new Promise<void>((r) => (releaseA = r));
    const fetchA = (async (i: RequestInfo | URL, init?: RequestInit) => {
      const res = await toPublish()(i, init);
      await heldA;
      return res;
    }) as typeof fetch;
    setSiteKey(CANDLES.site);
    const a = site.refreshCredits(d1(siteDb), link, fetchA);
    await new Promise((r) => setTimeout(r, 20));
    await credits.answerCredit(pdb(), await maker(CARD.id), lastId(), true);
    vi.setSystemTime(new Date(NOW.getTime() + 400));
    setSiteKey(CANDLES.site);
    expect(await site.refreshCredits(d1(siteDb), link, toPublish())).toBe(true);
    releaseA();
    await a;
    expect((await site.cachedCredits(d1(siteDb))).sold).toHaveLength(1);
  });

  it('the ask refuses a piece on a draft menu before asking publiSH', async () => {
    seedShop(siteDb);
    siteDb.exec(`INSERT INTO menus (id, slug, title, status) VALUES (2, 'spring', 'Spring', 'draft');
      INSERT INTO products (slug, name, price, stock_qty, images, menu_id, visible, position) VALUES ('tulip-jar', 'Tulip jar', 24, 5, '["/api/images/products/tulip.jpg"]', 2, 1, 0)`);
    await asCandleShop();
    const { calls, f } = counted(toPublish());
    vi.stubGlobal('fetch', f);
    const pieceId = Number(rows(siteDb, `SELECT id FROM products WHERE slug = 'tulip-jar'`)[0].id);
    const res = await adminCreditsRoute.POST(
      new Request('https://testcandles.lefthanddev.com/api/admin/credits', { method: 'POST', body: JSON.stringify({ action: 'ask', pieceId, partner: CARD.id }), headers: { 'content-type': 'application/json' } })
    );
    expect(res.status).toBe(400);
    expect(calls.filter((c) => c.action === 'ask')).toEqual([]);
  });

  it('an Etsy re-import that gives a piece its main photo queues the change for publiSH', async () => {
    seedShop(siteDb);
    siteDb.exec(`UPDATE products SET images = '[]', import_key = 'etsy-1', import_photos = '[]' WHERE slug = 'cedar-jar'`);
    const copy = JSON.stringify({ me: { listed: true }, sold: [{ id: 9, slug: 'cedar-jar', partner: { name: 'Kim Clay', href: `${ORIGIN}/makers/m/kim-clay` } }] });
    siteDb.exec(`INSERT INTO made_together_cache (id, body, fetched_at, tried_at) VALUES (1, '${copy}', ${nowSec()}, ${nowSec()})`);
    await asCandleShop();
    vi.stubGlobal('fetch', (async (i: RequestInfo | URL) => (String(i).startsWith('https://i.etsystatic.com/') ? new Response(JPEG) : nowhere(i))) as typeof fetch);
    const photosRoute = await import('@/app/api/admin/pieces/etsy/photos/route');
    const body = JSON.stringify({ id: cedarId(), urls: ['https://i.etsystatic.com/1/il_fullxfull.1.jpg'] });
    const res = await photosRoute.POST(
      new Request('https://testcandles.lefthanddev.com/api/admin/pieces/etsy/photos', { method: 'POST', body, headers: { 'content-type': 'application/json', 'content-length': String(body.length) } })
    );
    expect(res.status).toBe(200);
    await settle();
    expect(rows(siteDb, 'SELECT slug, gone, name FROM made_together_outbox')).toEqual([{ slug: 'cedar-jar', gone: 0, name: 'Cedar jar candle' }]);
  });

  it('accepting needs the seller listed too', async () => {
    expect(await credits.askCredit(pdb(), CANDLES.id, CARD.id, sitePiece(), { send })).toBe('sent');
    publishDb.exec(`UPDATE makers SET status = 'hidden' WHERE id = ${CANDLES.id}`);
    expect(await credits.answerCredit(pdb(), await maker(CARD.id), lastId(), true)).toBe('gone');
    expect(rows(publishDb, 'SELECT status FROM maker_credits')).toEqual([{ status: 'pending' }]);
    expect(await credits.answerCredit(pdb(), await maker(CARD.id), lastId(), false)).toBe('ok');
  });
});
