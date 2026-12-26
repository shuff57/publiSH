// The makers directory, steps 1-3 (docs: makers directory design): publiSH pulls a signed card from each hosted site
// once a day, keeps it in its own D1, and lists a maker on /makers only after the owner approves it. A site's opt-in
// turns Ask AI off on that site. Made-up sites only (__tests__/helpers/test-sites.ts).
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import { TEST_LEDGER_SQL, TEST_SITES } from './helpers/test-sites';

let current: DatabaseSync;
let cookieHeader = '';
let adminSignedIn = false;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(current) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => adminSignedIn ? { user: { role: 'admin' } } : null }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(cookieHeader ? { cookie: cookieHeader } : {}) }));
vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));

const sr = await import('@/lib/signed-report');
const sm = await import('@/lib/signed-market');
const market = await import('@/lib/market');
const listing = await import('@/lib/market-listing');
const credits = await import('@/lib/ai/credits');
const owner = await import('@/lib/publish-owner');
const { setSiteKey } = await import('@/lib/site');
const { showcaseAllows, showcaseGate, showcaseSitemap, withMakersImages } = await import('@/lib/showcase');
const { buildCsp } = await import('@/lib/security-headers');
const cardRoute = await import('@/app/api/publish/market-card/route');
const settingsRoute = await import('@/app/api/admin/market/route');
const refreshRoute = await import('@/app/api/publish/market-refresh/route');
const ownerRoute = await import('@/app/api/publish/owner/makers/route');
const { default: MakersPage } = await import('@/app/makers/page');
const { default: OwnerMakersPage } = await import('@/app/(admin)/admin/makers/page');
const { default: CraftPage } = await import('@/app/makers/[craft]/page');
const { default: MakerPage } = await import('@/app/makers/m/[slug]/page');

const MASTER = 'm'.repeat(48);
const SESSION = 's'.repeat(48);
const SITE = 'testcandles';
const SHOP = 'https://testcandles.lefthanddev.com';
const ORIGIN = 'https://publish.lefthanddev.com';

let siteDb: DatabaseSync;
let publishDb: DatabaseSync;

function migrated(): DatabaseSync {
  const db = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) db.exec(readFileSync(path.join(dir, f), 'utf8'));
  return db;
}

/** The made-up candle shop: live, one current menu with three pieces (one hidden), and its owner's opt-in. */
function seedShop(db: DatabaseSync, listed = true) {
  db.exec(`
    UPDATE shop_settings SET live = 1;
    INSERT INTO menus (id, slug, title, status) VALUES (1, 'winter', 'Winter', 'current');
    INSERT INTO products (slug, name, price, stock_qty, images, menu_id, visible, position) VALUES
      ('cedar-jar', 'Cedar jar candle', 24, 5, '["/api/images/products/cedar.jpg"]', 1, 1, 0),
      ('pine-tin', 'Pine tin', 12.5, 5, '["https://cdn.testcandles.example/pine.jpg"]', 1, 1, 1),
      ('secret', 'Hidden draft', 9, 5, '["/api/images/products/x.jpg"]', 1, 0, 2);
  `);
  if (listed) db.exec(`INSERT INTO market_listing (id, listed, craft, town, tools_note) VALUES (1, 1, 'candles', 'Testville', 'Poured by hand. No AI images.')`);
}

/** publiSH's fetch, answered by the test shop's own route (its D1 and site key for the length of the call). */
const shopFetch = (opts: { mutate?: (r: Request) => Request } = {}): typeof fetch =>
  (async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(String(input), init);
    if (new URL(req.url).origin !== SHOP) throw new TypeError('fetch failed');
    const was = current;
    current = siteDb;
    setSiteKey(SITE);
    try {
      return await cardRoute.GET(opts.mutate ? opts.mutate(req) : req);
    } finally {
      current = was;
      setSiteKey('showcase');
    }
  }) as typeof fetch;

const target = { key: SITE, origins: [SHOP], off: false };
/** A host that doesn't answer, without touching the network. */
const nowhere = (async () => {
  throw new TypeError('fetch failed');
}) as typeof fetch;
const rows = (db: DatabaseSync, sql: string) => db.prepare(sql).all();
/** When pull() reads the site: its card's refreshed_at. Missed days are counted from here, not from the real clock. */
const PULL_AT = new Date('2026-12-11T05:00:00Z');
const pull = (fetcher = shopFetch()) => market.pullSite(d1(publishDb), target, MASTER, PULL_AT, fetcher);
const makerRow = () => rows(publishDb, `SELECT status, hidden_by, approved_at IS NOT NULL AS approved FROM makers WHERE site_key = '${SITE}'`)[0];

beforeEach(async () => {
  siteDb = migrated();
  publishDb = migrated();
  publishDb.exec(TEST_LEDGER_SQL);
  current = publishDb;
  setSiteKey('showcase');
  vi.stubEnv('REPORT_KEY', await sr.siteReportKey(MASTER, SITE));
  vi.stubEnv('PUBLISH_REPORT_SECRET', '');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  setSiteKey(undefined);
  cookieHeader = '';
  adminSignedIn = false;
});

describe('hosted listing setup', () => {
  beforeEach(() => {
    current = siteDb;
    setSiteKey(SITE);
    adminSignedIn = true;
    vi.stubEnv('AUTH_URL', SHOP);
  });

  const save = (listed: boolean) => settingsRoute.PUT(new Request(`${SHOP}/api/admin/market`, {
    method: 'PUT',
    headers: { origin: SHOP, 'content-type': 'application/json' },
    body: JSON.stringify({ listed, craft: 'candles', toolsNote: 'Hand poured.' }),
  }));

  it('requires a real site connection before opting in and disabling Ask AI', async () => {
    vi.stubEnv('REPORT_KEY', '');
    expect((await save(true)).status).toBe(503);
    expect(await listing.marketAiBlock(d1(siteDb))).toBeNull();

    vi.stubEnv('REPORT_KEY', await sr.siteReportKey(MASTER, SITE));
    expect((await save(true)).status).toBe(200);
    expect(await listing.marketAiBlock(d1(siteDb))).toBe('listed');
  });

  it('allows a site to opt out if its connection goes away', async () => {
    seedShop(siteDb);
    await listing.noteCardAnswer(d1(siteDb), true);
    vi.stubEnv('REPORT_KEY', '');
    const response = await save(false);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { listed: false, leaving: true } });
    expect(await listing.marketAiBlock(d1(siteDb))).toBe('leaving');
  });
});

describe('the signed pull', () => {
  const ask = async (headers: Record<string, string>, query = '') => {
    current = siteDb;
    setSiteKey(SITE);
    return cardRoute.GET(new Request(`${SHOP}/api/publish/market-card${query}`, { headers }));
  };
  const key = () => sr.siteReportKey(MASTER, SITE);

  it('answers a correctly signed request with its card, signed for that request', async () => {
    seedShop(siteDb);
    const headers = await sm.signMarketRequest(await key(), SITE);
    const res = await ask(headers);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = await res.text();
    expect(await sm.checkMarketResponse(await key(), headers[sr.H.nonce], body, res.headers.get(sr.H.sig)!)).toBe(true);
    // The answer is bound to this request's nonce: it never passes for another one.
    expect(await sm.checkMarketResponse(await key(), 'f'.repeat(32), body, res.headers.get(sr.H.sig)!)).toBe(false);
    const card = JSON.parse(body);
    expect(card).toMatchObject({ listed: true, name: 'Test Candle Co', craft: 'candles', town: 'Testville', toolsNote: 'Poured by hand. No AI images.', shopUrl: SHOP });
    // The maker row still holds the platform's sample words and placeholder photo: never sent as this shop's.
    expect(card.blurb).toBe(TEST_SITES.testcandles.description);
    expect(card.portrait).toBe('');
    // Visible pieces only, first photo each, full addresses, cents.
    expect(card.pieces).toEqual([
      { name: 'Cedar jar candle', priceCents: 2400, currency: 'USD', photo: `${SHOP}/api/images/products/cedar.jpg?w=768`, slug: 'cedar-jar' },
      { name: 'Pine tin', priceCents: 1250, currency: 'USD', photo: 'https://cdn.testcandles.example/pine.jpg', slug: 'pine-tin' },
    ]);
  });

  it('sends the maker’s own words and photo once the owner has written them', async () => {
    seedShop(siteDb);
    siteDb.exec(`UPDATE maker_page SET teaser = 'I pour every candle myself.', portrait = '/api/images/products/me.jpg' WHERE id = 1`);
    const card = await (await ask(await sm.signMarketRequest(await key(), SITE))).json();
    expect(card).toMatchObject({ blurb: 'I pour every candle myself.', portrait: `${SHOP}/api/images/products/me.jpg?w=768` });
  });

  it('refuses a bad signature, another site’s key, and a signature made for the report', async () => {
    seedShop(siteDb);
    const good = await sm.signMarketRequest(await key(), SITE);
    expect((await ask({ ...good, [sr.H.sig]: '0'.repeat(64) })).status).toBe(401);
    expect((await ask(await sm.signMarketRequest(await sr.siteReportKey(MASTER, 'testdiner'), SITE))).status).toBe(401);
    // The report's words can't open the market card, even with the right key, time and nonce.
    const ts = String(Math.floor(Date.now() / 1000));
    const nonce = 'a'.repeat(32);
    const reportSig = await sr.hmac(await key(), sr.requestMessage('GET', sm.MARKET_PATH, SITE, '', ts, nonce));
    expect((await ask({ [sr.H.ts]: ts, [sr.H.nonce]: nonce, [sr.H.sig]: reportSig })).status).toBe(401);
    expect((await ask({})).status).toBe(401);
    expect((await ask(good, '?extra=1')).status).toBe(400);
    expect(rows(siteDb, 'SELECT * FROM market_requests')).toEqual([]);
  });

  it('refuses a stale time', async () => {
    seedShop(siteDb);
    const old = await sm.signMarketRequest(await key(), SITE, Math.floor(Date.now() / 1000) - 120);
    const res = await ask(old);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'stale' });
  });

  it('refuses a replayed nonce, and more than its hourly number', async () => {
    seedShop(siteDb);
    const headers = await sm.signMarketRequest(await key(), SITE);
    expect((await ask(headers)).status).toBe(200);
    expect((await ask(headers)).status).toBe(409);
    for (let i = 1; i < sm.PER_HOUR; i++) expect((await ask(await sm.signMarketRequest(await key(), SITE))).status).toBe(200);
    expect((await ask(await sm.signMarketRequest(await key(), SITE))).status).toBe(429);
  });

  it('answers “not listed” until the owner opts in; never on publiSH, never without a key', async () => {
    seedShop(siteDb, false);
    const res = await ask(await sm.signMarketRequest(await key(), SITE));
    expect(await res.json()).toEqual({ listed: false });
    vi.stubEnv('REPORT_KEY', '');
    expect((await ask(await sm.signMarketRequest(await key(), SITE))).status).toBe(404);
    setSiteKey('showcase');
    expect((await cardRoute.GET(new Request(`${ORIGIN}/api/publish/market-card`))).status).toBe(404);
  });
});

describe('what publiSH keeps from a pull', () => {
  it('stores a first card as pending, with piece links built on the shop’s own address', async () => {
    seedShop(siteDb);
    expect(await pull()).toBe('listed');
    expect(makerRow()).toEqual({ status: 'pending', hidden_by: null, approved: 0 });
    expect(rows(publishDb, 'SELECT name, price_cents, url FROM maker_pieces ORDER BY position')).toEqual([
      { name: 'Cedar jar candle', price_cents: 2400, url: `${SHOP}/piece/cedar-jar` },
      { name: 'Pine tin', price_cents: 1250, url: `${SHOP}/piece/pine-tin` },
    ]);
  });

  it('a site that has not opted in, has no key or does not answer never gets a row', async () => {
    seedShop(siteDb, false);
    expect(await pull()).toBe('not_listed');
    vi.stubEnv('REPORT_KEY', '');
    expect(await pull()).toBe('refused');
    expect(await market.pullSite(d1(publishDb), { ...target, origins: ['https://elsewhere.example'] }, MASTER, new Date(), nowhere)).toBe('unreachable');
    expect(rows(publishDb, 'SELECT * FROM makers')).toEqual([]);
  });

  it('an answer the site did not sign for this request is not believed', async () => {
    seedShop(siteDb);
    const forged: typeof fetch = async () => new Response(JSON.stringify({ listed: true, name: 'Forged', craft: 'candles', shopUrl: SHOP, pieces: [] }), { headers: { [sr.H.sig]: 'a'.repeat(64) } });
    expect(await pull(forged)).toBe('unsigned');
    expect(rows(publishDb, 'SELECT * FROM makers')).toEqual([]);
  });

  it('stops reading an answer once it passes MAX_BODY, even with no length given', async () => {
    const CHUNK = 16 * 1024;
    let pulls = 0;
    const flood: typeof fetch = async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          pull(c) {
            pulls++;
            if (pulls > 1000) c.close();
            else c.enqueue(new Uint8Array(CHUNK).fill(32));
          },
        }),
        { status: 200 }
      );
    expect(await market.fetchCard([SHOP], SITE, MASTER, flood)).toEqual({ ok: false, why: 'too_big' });
    expect(pulls).toBeLessThanOrEqual(sm.MAX_BODY / CHUNK + 3);
  });

  it('writes a card and its pieces together: a failure leaves the maker as it was', async () => {
    const db = d1(publishDb);
    const card = { name: 'Test Candle Co', craft: 'candles' as const, town: '', blurb: '', portrait: '', toolsNote: '', shopUrl: SHOP, pieces: [{ name: 'Cedar jar candle', priceCents: 2400, currency: 'USD', photo: 'https://img.example/a.jpg', url: `${SHOP}/piece/cedar-jar` }] };
    publishDb.exec(`CREATE TRIGGER no_pieces BEFORE INSERT ON maker_pieces BEGIN SELECT RAISE(ABORT, 'no pieces'); END;`);
    await expect(market.storeCard(db, SITE, card)).rejects.toThrow();
    expect(rows(publishDb, 'SELECT * FROM makers')).toEqual([]);
    publishDb.exec('DROP TRIGGER no_pieces');
    await market.storeCard(db, SITE, card);
    publishDb.exec(`CREATE TRIGGER no_pieces BEFORE INSERT ON maker_pieces BEGIN SELECT RAISE(ABORT, 'no pieces'); END;`);
    await expect(market.storeCard(db, SITE, { ...card, name: 'Renamed' })).rejects.toThrow();
    expect(rows(publishDb, 'SELECT name FROM makers')).toEqual([{ name: 'Test Candle Co' }]);
    expect(rows(publishDb, 'SELECT name FROM maker_pieces')).toEqual([{ name: 'Cedar jar candle' }]);
  });

  it('reads a card’s links strictly: the shop’s own address, https photos, at most 8 pieces, a craft from the list', () => {
    const piece = (i: number) => ({ name: `P${i}`, priceCents: 100, currency: 'USD', photo: `https://img.example/p${i}.jpg`, slug: `p-${i}` });
    const card = sm.readCard(
      { listed: true, name: ' Shop‮ name ', craft: 'wood', shopUrl: 'https://evil.example', portrait: 'http://insecure.example/a.jpg', pieces: [...Array.from({ length: 10 }, (_, i) => piece(i)), { ...piece(99), slug: '../admin' }] },
      [SHOP, 'https://candles.example']
    )!;
    expect(card.shopUrl).toBe(SHOP);
    expect(card.name).toBe('Shop name');
    expect(card.portrait).toBe('');
    expect(card.pieces).toHaveLength(sm.MAX_PIECES);
    expect(card.pieces.every((p) => p.url.startsWith(`${SHOP}/piece/p-`))).toBe(true);
    expect(sm.readCard({ listed: true, name: 'x', craft: 'wood', shopUrl: 'https://candles.example/shop' }, [SHOP, 'https://candles.example'])!.shopUrl).toBe('https://candles.example');
    expect(sm.readCard({ listed: true, name: 'x', craft: 'spaceships', shopUrl: SHOP }, [SHOP])).toBeNull();
    expect(sm.readCard({ listed: true, name: 'x', craft: 'wood', pieces: [{ ...piece(1), photo: 'https://user:pw@img.example/a.jpg' }, { ...piece(2), photo: 'https://img.example:8443/a.jpg' }] }, [SHOP])!.pieces).toEqual([]);
  });
});

describe('who decides what shows', () => {
  const post = async (body: Record<string, string>, origin = ORIGIN) =>
    ownerRoute.POST(
      new Request(`${ORIGIN}/api/publish/owner/makers`, { method: 'POST', headers: { origin, 'content-type': 'application/x-www-form-urlencoded', cookie: cookieHeader }, body: new URLSearchParams(body) })
    );
  const id = () => String((rows(publishDb, `SELECT id FROM makers WHERE site_key = '${SITE}'`)[0] as { id: number }).id);
  const html = async (el: Promise<React.ReactElement>) => renderToStaticMarkup(await el);
  const is404 = (e: unknown) => String((e as { digest?: string })?.digest ?? '').includes('404');
  const makerPage = () => MakerPage({ params: Promise.resolve({ slug: SITE }) });

  beforeEach(async () => {
    vi.stubEnv('PUBLISH_OWNER_SESSION_SECRET', SESSION);
    cookieHeader = (await owner.ownerSessionCookie({ email: 'owner@example.com' }, SESSION)).split(';')[0];
    seedShop(siteDb);
  });

  it('a pending maker is not shown anywhere public', async () => {
    await pull();
    expect(await market.listedMakers(d1(publishDb))).toEqual([]);
    expect(await html(MakersPage())).not.toContain('Test Candle Co');
    expect(await html(CraftPage({ params: Promise.resolve({ craft: 'candles' }) }))).not.toContain('Test Candle Co');
    expect(is404(await makerPage().then(() => null, (e) => e))).toBe(true);
    expect(await market.listedSlugs(d1(publishDb))).toEqual([]);
  });

  it('the owner approves it: it shows on /makers, its craft page and its own page, with links to the shop', async () => {
    await pull();
    expect((await post({ id: id(), action: 'approve' })).headers.get('location')).toContain('did=approve');
    const list = await html(MakersPage());
    expect(list).toContain('Test Candle Co');
    expect(list).toContain('href="/makers/m/testcandles"');
    expect(await html(CraftPage({ params: Promise.resolve({ craft: 'candles' }) }))).toContain('Test Candle Co');
    expect(await html(CraftPage({ params: Promise.resolve({ craft: 'wood' }) }))).not.toContain('Test Candle Co');
    const page = await html(makerPage());
    expect(page).toContain(`href="${SHOP}"`);
    expect(page).toContain(`href="${SHOP}/piece/cedar-jar"`);
    expect(page).toContain('Poured by hand. No AI images.');
    expect(page).toContain('$24');
    expect(page).not.toContain('Hidden draft');
    expect(await market.listedSlugs(d1(publishDb))).toEqual([SITE]);
  });

  it('the owner’s Hide takes it off at once and holds through every later pull', async () => {
    await pull();
    await post({ id: id(), action: 'approve' });
    expect((await post({ id: id(), action: 'hide' })).headers.get('location')).toContain('did=hide');
    expect(await html(MakersPage())).not.toContain('Test Candle Co');
    expect(await pull()).toBe('listed');
    expect(makerRow()).toEqual({ status: 'hidden', hidden_by: 'owner', approved: 1 });
    siteDb.exec('UPDATE market_listing SET listed = 0');
    await pull();
    siteDb.exec('UPDATE market_listing SET listed = 1');
    await pull();
    expect(makerRow()).toEqual({ status: 'hidden', hidden_by: 'owner', approved: 1 });
    // Only the owner's Approve brings it back.
    await post({ id: id(), action: 'approve' });
    expect(makerRow()).toEqual({ status: 'listed', hidden_by: null, approved: 1 });
  });

  it('opting out hides it at the next pull; opting back in lists it again only if the owner had approved it', async () => {
    await pull();
    siteDb.exec('UPDATE market_listing SET listed = 0');
    expect(await pull()).toBe('not_listed');
    expect(makerRow()).toEqual({ status: 'hidden', hidden_by: 'site', approved: 0 });
    siteDb.exec('UPDATE market_listing SET listed = 1');
    await pull();
    expect(makerRow()).toEqual({ status: 'pending', hidden_by: null, approved: 0 });
    await post({ id: id(), action: 'approve' });
    siteDb.exec('UPDATE market_listing SET listed = 0');
    await pull();
    expect(makerRow()).toEqual({ status: 'hidden', hidden_by: 'site', approved: 1 });
    expect(await html(MakersPage())).not.toContain('Test Candle Co');
    siteDb.exec('UPDATE market_listing SET listed = 1');
    await pull();
    expect(makerRow()).toEqual({ status: 'listed', hidden_by: null, approved: 1 });
  });

  it('a site that stops answering for MISSED_DAYS, or is paused on the board, is hidden', async () => {
    await pull();
    await post({ id: id(), action: 'approve' });
    const gone = { ...target, origins: ['https://gone.example'] };
    // One bad day keeps the card.
    expect(await market.pullSite(d1(publishDb), gone, MASTER, new Date(PULL_AT.getTime() + 86_400_000), nowhere)).toBe('unreachable');
    expect(makerRow()).toMatchObject({ status: 'listed', hidden_by: null });
    // Past MISSED_DAYS since the last good pull, it is hidden.
    const later = new Date(PULL_AT.getTime() + (market.MISSED_DAYS + 1) * 86_400_000);
    expect(await market.pullSite(d1(publishDb), gone, MASTER, later, nowhere)).toBe('unreachable');
    expect(makerRow()).toMatchObject({ status: 'hidden', hidden_by: 'site' });
    await pull();
    expect(makerRow()).toMatchObject({ status: 'listed' });
    expect(await market.pullSite(d1(publishDb), { ...target, off: true }, MASTER, new Date(), shopFetch())).toBe('not_listed');
    expect(makerRow()).toMatchObject({ status: 'hidden', hidden_by: 'site' });
  });

  it('Approve never lists a shop whose site opted out, paused or went quiet while the owner was hiding it', async () => {
    const db = d1(publishDb);
    await pull();
    await post({ id: id(), action: 'approve' });
    await post({ id: id(), action: 'hide' });
    await market.hideFromSite(db, SITE);
    expect(makerRow()).toEqual({ status: 'hidden', hidden_by: 'owner', approved: 1 });
    await post({ id: id(), action: 'approve' });
    expect(makerRow()).toEqual({ status: 'hidden', hidden_by: 'site', approved: 1 });
    expect(await html(MakersPage())).not.toContain('Test Candle Co');
    // Its card again: back on, since the owner approved it.
    await pull();
    expect(makerRow()).toEqual({ status: 'listed', hidden_by: null, approved: 1 });
    // The same through the site's own "not listed", and through days without an answer.
    await post({ id: id(), action: 'hide' });
    siteDb.exec('UPDATE market_listing SET listed = 0');
    expect(await pull()).toBe('not_listed');
    await post({ id: id(), action: 'approve' });
    expect(makerRow()).toMatchObject({ status: 'hidden', hidden_by: 'site' });
    siteDb.exec('UPDATE market_listing SET listed = 1');
    await pull();
    await post({ id: id(), action: 'hide' });
    const later = new Date(PULL_AT.getTime() + (market.MISSED_DAYS + 1) * 86_400_000);
    await market.pullSite(db, { ...target, origins: ['https://gone.example'] }, MASTER, later, nowhere);
    await post({ id: id(), action: 'approve' });
    expect(makerRow()).toMatchObject({ status: 'hidden', hidden_by: 'site' });
  });

  it('a maker whose site has left the board goes like one that stopped answering', async () => {
    const add = (key: string, at: string) =>
      publishDb.exec(
        `INSERT INTO makers (slug, kind, site_key, name, craft, shop_url, status, approved_at, refreshed_at) VALUES ('${key}', 'hosted', '${key}', 'Gone shop', 'wood', 'https://${key}.example', 'listed', '${at}', '${at}')`
      );
    add('testgone', '2026-12-01T05:00:00.000Z');
    add('testrecent', '2026-12-10T05:00:00.000Z');
    const counts = await market.pullMarket(d1(publishDb), { PUBLISH_REPORT_SECRET: MASTER }, new Date('2026-12-11T05:00:00Z'), nowhere);
    expect(counts.gone).toBe(2);
    expect(rows(publishDb, `SELECT site_key, status, hidden_by FROM makers ORDER BY site_key`)).toEqual([
      { site_key: 'testgone', status: 'hidden', hidden_by: 'site' },
      { site_key: 'testrecent', status: 'listed', hidden_by: null },
    ]);
  });

  it('a trial whose last day has passed counts as paused: not asked, and hidden', async () => {
    const now = new Date('2026-12-11T05:00:00Z');
    publishDb.exec(`UPDATE hosted_sites SET status = 'trial', trial_ends_at = '2026-12-20T00:00:00.000Z' WHERE site_key = '${SITE}'`);
    expect((await market.pullTargets(d1(publishDb), now)).find((t) => t.key === SITE)).toMatchObject({ off: false });
    publishDb.exec(`UPDATE hosted_sites SET trial_ends_at = '2026-12-01T00:00:00.000Z' WHERE site_key = '${SITE}'`);
    expect((await market.pullTargets(d1(publishDb), now)).find((t) => t.key === SITE)).toMatchObject({ off: true });
  });

  it('Approve and Hide are for the signed-in owner, from publiSH’s own page, on publiSH only', async () => {
    await pull();
    expect((await post({ id: id(), action: 'approve' }, 'https://evil.example')).status).toBe(403);
    expect((await post({ id: id(), action: 'list-everything' })).headers.get('location')).toContain('error=failed');
    expect((await post({ id: '99999', action: 'approve' })).headers.get('location')).toContain('error=failed');
    cookieHeader = '';
    expect((await post({ id: id(), action: 'approve' })).headers.get('location')).toContain('error=signed_out');
    expect(makerRow()).toMatchObject({ status: 'pending' });
    setSiteKey(SITE);
    expect((await post({ id: id(), action: 'approve' })).status).toBe(404);
  });
});

describe('Refresh now', () => {
  const ask = async (headers: Record<string, string>, site = SITE) =>
    refreshRoute.POST(new Request(`${ORIGIN}/api/publish/market-refresh?site=${site}`, { method: 'POST', headers }));

  it('sends refreshes and daily pulls only to the scoped staging address', async () => {
    vi.stubEnv('PUBLISH_REPORT_SECRET', MASTER);
    vi.stubEnv('PUBLISH_STAGING_REPORT_SECRET', MASTER);
    const scope = JSON.stringify({ '4u3d': 'https://4u3d-staging.your-account.workers.dev' });
    vi.stubEnv('PUBLISH_LOGIN_SITES', scope);
    const fetcher = vi.fn(async () => new Response(null, { status: 404 }));
    vi.stubGlobal('fetch', fetcher);
    const key = await sr.siteReportKey(MASTER, '4u3d');
    expect((await ask(await sm.signRefreshRequest(key, '4u3d'), '4u3d')).status).toBe(202);
    expect(fetcher).toHaveBeenCalledExactlyOnceWith('https://4u3d-staging.your-account.workers.dev/api/publish/market-card', expect.anything());
    fetcher.mockClear();
    await market.pullMarket(d1(publishDb), { PUBLISH_STAGING_REPORT_SECRET: MASTER, PUBLISH_LOGIN_SITES: scope }, new Date('2026-12-11T05:00:00Z'), fetcher as unknown as typeof fetch);
    expect(fetcher).toHaveBeenCalledExactlyOnceWith('https://4u3d-staging.your-account.workers.dev/api/publish/market-card', expect.anything());
    fetcher.mockClear();
    const otherKey = await sr.siteReportKey(MASTER, SITE);
    expect((await ask(await sm.signRefreshRequest(otherKey, SITE), SITE)).status).toBe(401);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('pulls a board site that signed its ask, at most once in 10 minutes, and refuses replays and strangers', async () => {
    vi.stubEnv('PUBLISH_REPORT_SECRET', MASTER);
    seedShop(siteDb);
    // The pull that follows goes to the test shop's own route, never the network.
    vi.stubGlobal('fetch', shopFetch());
    const key = await sr.siteReportKey(MASTER, SITE);
    const headers = await sm.signRefreshRequest(key, SITE);
    const res = await ask(headers);
    expect(res.status).toBe(202);
    expect(await res.text()).toBe('');
    expect(makerRow()).toMatchObject({ status: 'pending' });
    expect((await ask(headers)).status).toBe(409);
    expect((await ask(await sm.signRefreshRequest(key, SITE))).status).toBe(429);
    // A pull's signature is not a refresh's.
    const pullSig = await sm.signMarketRequest(key, SITE);
    expect((await ask(pullSig)).status).toBe(401);
    expect((await ask(await sm.signRefreshRequest(await sr.siteReportKey(MASTER, 'nope'), 'nope'), 'nope')).status).toBe(401);
    expect((await ask(await sm.signRefreshRequest(key, SITE, Math.floor(Date.now() / 1000) - 600))).status).toBe(401);
  });

  it('an opt-out ask skips the 10-minute gap while publiSH still shows the shop, and is still signed and one-time', async () => {
    vi.stubEnv('PUBLISH_REPORT_SECRET', MASTER);
    seedShop(siteDb);
    vi.stubGlobal('fetch', shopFetch());
    const key = await sr.siteReportKey(MASTER, SITE);
    const optout = async (headers: Record<string, string>) =>
      refreshRoute.POST(new Request(`${ORIGIN}/api/publish/market-refresh?site=${SITE}&why=optout`, { method: 'POST', headers }));
    expect((await ask(await sm.signRefreshRequest(key, SITE))).status).toBe(202);
    expect(makerRow()).toMatchObject({ status: 'pending' });
    // A plain refresh's signature can't be passed off as an opt-out, nor the other way round.
    expect((await optout(await sm.signRefreshRequest(key, SITE))).status).toBe(401);
    const signed = await sm.signRefreshRequest(key, SITE, undefined, 'optout');
    expect((await ask(signed)).status).toBe(401);
    siteDb.exec('UPDATE market_listing SET listed = 0');
    expect((await optout(signed)).status).toBe(202);
    expect(makerRow()).toMatchObject({ status: 'hidden', hidden_by: 'site' });
    expect((await optout(signed)).status).toBe(409);
    // Once publiSH has taken it down, the gap applies again.
    expect((await optout(await sm.signRefreshRequest(key, SITE, undefined, 'optout'))).status).toBe(429);
  });

  it('the site’s ask carries no data and waits only for publiSH’s yes', async () => {
    const seen: Request[] = [];
    const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push(new Request(String(input), init));
      return new Response(null, { status: 202 });
    }) as typeof fetch;
    expect(await listing.askRefresh({ key: 'k'.repeat(40), siteKey: SITE }, fetcher)).toEqual({ ok: true });
    expect(seen[0].method).toBe('POST');
    expect(seen[0].url).toBe(`${ORIGIN}/api/publish/market-refresh?site=${SITE}`);
    expect(await seen[0].text()).toBe('');
    expect(await listing.askRefresh({ key: 'k'.repeat(40), siteKey: SITE, why: 'optout' }, fetcher)).toEqual({ ok: true });
    expect(seen[1].url).toBe(`${ORIGIN}/api/publish/market-refresh?site=${SITE}&why=optout`);
    expect(await listing.askRefresh({ key: null, siteKey: SITE }, fetcher)).toEqual({ ok: false, why: 'no_key' });
    expect(await listing.askRefresh({ key: 'k'.repeat(40), siteKey: SITE }, async () => new Response(null, { status: 429 }))).toEqual({ ok: false, why: 'too_soon' });
  });
});

it('hides copied maker cards and their live links on a scoped owner board', async () => {
  vi.stubEnv('PUBLISH_OWNER_SESSION_SECRET', SESSION);
  vi.stubEnv('PUBLISH_LOGIN_SITES', '{}');
  cookieHeader = (await owner.ownerSessionCookie({ email: 'owner@example.com' }, SESSION)).split(';')[0];
  publishDb.exec("INSERT INTO makers (slug, kind, site_key, name, craft, shop_url, status) VALUES ('testshop', 'hosted', 'testcandles', 'Test Shop', 'wood', 'https://live.example', 'listed')");
  const html = renderToStaticMarkup(await OwnerMakersPage({ searchParams: Promise.resolve({}) }) as React.ReactElement);
  expect(html).toContain('Copied maker cards are hidden');
  expect(html).not.toContain('https://live.example');
  expect(html).not.toContain('href="/makers"');
});

describe('Ask AI while listed', () => {
  const cfg = TEST_SITES.testcandles as { aiCredits?: number };
  beforeEach(() => {
    cfg.aiCredits = 500;
    setSiteKey(SITE);
    current = siteDb;
  });
  afterEach(() => {
    delete cfg.aiCredits;
  });

  it('is off while the shop is listed, and says why', async () => {
    expect((await credits.getCredits(d1(siteDb))).limit).toBe(500);
    await listing.saveMarketListing(d1(siteDb), { listed: true, craft: 'candles', town: '', toolsNote: '' });
    const c = await credits.getCredits(d1(siteDb));
    expect(c).toMatchObject({ limit: 0, left: 0, off: 'market' });
    expect(credits.aiOffMessage(c)).toMatch(/off while your shop is listed in the makers market/);
    await listing.saveMarketListing(d1(siteDb), { listed: false, craft: 'candles', town: '', toolsNote: '' });
    expect((await credits.getCredits(d1(siteDb))).limit).toBe(500);
  });

  it('after unticking, stays off until publiSH has pulled the “not listed” answer', async () => {
    seedShop(siteDb);
    // publiSH pulls the card: it may show the shop from now on.
    expect(await pull()).toBe('listed');
    current = siteDb;
    setSiteKey(SITE);
    await listing.saveMarketListing(d1(siteDb), { listed: false, craft: 'candles', town: '', toolsNote: '' });
    const c = await credits.getCredits(d1(siteDb));
    expect(c).toMatchObject({ limit: 0, off: 'market_leaving' });
    expect(credits.aiOffMessage(c)).toBe('Ask AI comes back once the directory has taken your shop down (usually within a minute).');
    // A re-tick racing the answer keeps it off.
    await listing.saveMarketListing(d1(siteDb), { listed: true, craft: 'candles', town: '', toolsNote: '' });
    await listing.noteCardAnswer(d1(siteDb), false);
    await listing.saveMarketListing(d1(siteDb), { listed: false, craft: 'candles', town: '', toolsNote: '' });
    expect((await credits.getCredits(d1(siteDb))).off).toBe('market_leaving');
    // The next pull reads "not listed": the shop is off the directory, so Ask AI comes back.
    expect(await pull()).toBe('not_listed');
    current = siteDb;
    setSiteKey(SITE);
    expect(makerRow()).toMatchObject({ status: 'hidden' });
    expect(await credits.getCredits(d1(siteDb))).toMatchObject({ limit: 500 });
  });

  it('stays off if the opt-in can’t be read', async () => {
    siteDb.exec('DROP TABLE market_listing');
    expect(await credits.getCredits(d1(siteDb))).toMatchObject({ limit: 0, off: 'market' });
  });

  it('the Settings form needs a craft from the list to list a shop', () => {
    expect(listing.validateListing({ listed: true, craft: '' })).toEqual({ ok: false, error: 'Pick the craft your shop is listed under.' });
    expect(listing.validateListing({ listed: true, craft: 'paper', town: ' Testville ', toolsNote: 'By hand\nonly' })).toEqual({ ok: true, value: { listed: true, craft: 'paper', town: 'Testville', toolsNote: 'By hand only' } });
    expect(listing.validateListing({ listed: false, toolsNote: 'x'.repeat(301) }).ok).toBe(false);
  });
});

describe('publiSH’s routes and headers', () => {
  it('opens the directory’s pages and the refresh POST, and nothing else under /makers', () => {
    for (const p of ['/makers', '/makers/', '/makers/about', '/makers/candles', '/makers/3d-printing', '/makers/m/testcandles']) expect(showcaseAllows(p), p).toBe(true);
    for (const p of ['/makers/spaceships', '/makers/m/Bad_Slug', '/makers/m/a/b', '/admin/makers/x']) expect(showcaseAllows(p), p).toBe(false);
    expect(showcaseGate(new Request(`${ORIGIN}/admin/makers`))).toBeNull();
    expect(showcaseGate(new Request(`${ORIGIN}/api/publish/market-refresh?site=x`, { method: 'POST' }))).toBeNull();
    expect(showcaseGate(new Request(`${ORIGIN}/api/publish/owner/makers`, { method: 'POST' }))).toBeNull();
  });

  it('the sitemap lists the directory’s pages and each listed maker', () => {
    const map = showcaseSitemap(['testcandles', 'testwood', 'testclay', 'Bad Slug']);
    for (const p of ['/makers', '/makers/about', '/makers/candles', '/makers/other', '/makers/m/testcandles']) expect(map).toContain(`<loc>${ORIGIN}${p}</loc>`);
    expect(map).not.toContain('Bad Slug');
    expect(map).toContain(`<loc>${ORIGIN}/pricing</loc>`);
  });

  it('widens img-src on the directory’s pages only; every other page and every hosted site keeps its policy', () => {
    const csp = buildCsp(false);
    expect(csp).not.toMatch(/img-src[^;]* https:(\s|;|$)/);
    const on = (p: string) => withMakersImages(new Request(`${ORIGIN}${p}`), new Response('x', { headers: { 'content-security-policy': csp } })).headers.get('content-security-policy')!;
    expect(on('/makers')).toMatch(/img-src 'self' data: [^;]* https:;/);
    expect(on('/makers/m/testcandles')).toMatch(/img-src [^;]* https:;/);
    expect(on('/pricing')).toBe(csp);
    expect(on('/admin/makers')).toBe(csp);
    // The worker applies it in publiSH's branch only.
    const worker = readFileSync('custom-worker.js', 'utf8');
    expect(worker.split('withMakersImages(').length - 1).toBe(1);
    expect(worker.indexOf('withMakersImages(')).toBeGreaterThan(worker.indexOf('if (site().showcase) {\n      const res'));
    expect(worker.indexOf('withMakersImages(')).toBeLessThan(worker.indexOf('await loadSiteDetails(env.DB)'));
  });

  it('on a hosted site /makers stays the owner’s own address', async () => {
    const { ROUTE_SLUGS, slugProblem } = await import('@/lib/page-slugs');
    const { validatePageSettings } = await import('@/lib/page-settings');
    expect(ROUTE_SLUGS.has('makers')).toBe(true);
    // A hosted site's page at /makers can still be made and saved; on publiSH it is the directory's.
    expect(slugProblem('makers')).toBeNull();
    expect(validatePageSettings({ title: 'Makers', slug: 'makers' })).toMatchObject({ ok: true, value: { slug: 'makers' } });
    expect(slugProblem('makers', { showcase: true })).toMatch(/already used/);
    expect(validatePageSettings({ title: 'Makers' }, { showcase: true }).ok).toBe(false);
    expect(slugProblem('cart')).toMatch(/already used/);
    setSiteKey(SITE);
    current = siteDb;
    const err = await MakersPage().then(() => null, (e) => e);
    expect(String((err as { digest?: string })?.digest ?? '')).toContain('404');
  });
});
