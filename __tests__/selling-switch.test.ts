// A site with nothing for sale switching selling on (lib/site-features.ts): the price words are accepted, publiSH
// records it and moves the plan before the site changes, and switching off leaves no buyer stranded. Made-up sites,
// people and secrets only.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { role: 'admin', email: 'Owner@testclub.example' } }) }));
const mail = vi.fn<(m: { to: string; subject: string; text: string }) => Promise<{ success: boolean; error: null }>>(async () => ({ success: true, error: null }));
vi.mock('@/lib/email/transport', async (orig) => ({ ...(await orig<typeof import('@/lib/email/transport')>()), sendEmail: mail }));
let board: { key: string; name: string; staging?: boolean; provisioned?: boolean }[] = [];
vi.mock('@/lib/publish-owner-sites', async (orig) => ({ ...(await orig<typeof import('@/lib/publish-owner-sites')>()), boardRows: async () => board }));

await import('./helpers/test-sites');
const features = await import('@/lib/site-features');
const { clearFeatures } = await import('@/lib/site-features-store');
const { site, setSiteKey, publicSite, sellsOrSold } = await import('@/lib/site');
const { SITES } = await import('@/lib/sites');
const { SELLING_TERMS_VERSION, sellingTerms } = await import('@/lib/selling-terms');
const { tellPublishSelling } = await import('@/lib/selling-client');
const { signSellingRequest } = await import('@/lib/selling-auth');
const { siteHandoffSecret } = await import('@/lib/handoff-secret');
const platform = await import('@/app/api/publish/selling/route');
const { showcaseGate } = await import('@/lib/showcase');
const checkout = await import('@/app/api/checkout/session/route');

const db = () => d1(sqlite);
const NOW = new Date('2027-01-05T18:00:00Z');
const BY = 'owner@testclub.example';
const change = (on: boolean) => ({ on, by: BY, version: SELLING_TERMS_VERSION });
const told = vi.fn(async () => ({ ok: true }) as const);
const rows = (table: string) => sqlite.prepare(`SELECT * FROM ${table}`).all() as Record<string, unknown>[];

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  clearFeatures();
  setSiteKey('testclub');
  told.mockClear();
  mail.mockClear();
});
afterEach(() => {
  clearFeatures();
  setSiteKey(undefined);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('the price words', () => {
  it('name the Shop price and the share, and no one-time charge', () => {
    const words = sellingTerms().join(' ');
    expect(words).toContain('$19');
    expect(words).toContain('4% of the first');
    expect(words).toContain('no extra one-time charge');
    expect(words).toContain('Quotes, classes and class passes carry no share');
  });
});

describe('switching selling on', () => {
  it('only on a site with nothing for sale, and not where another app writes the terms', () => {
    expect(features.sellingUnavailable()).toBeNull();
    setSiteKey('testcandles');
    expect(features.sellingUnavailable()).toContain('no selling switch');
    setSiteKey('testclub');
    const club = (SITES as Record<string, { otherPaths?: string[] }>).testclub;
    club.otherPaths = ['/terms'];
    expect(features.sellingUnavailable()).toContain('Another app');
    delete club.otherPaths;
  });

  it('tells publiSH first, then sells, and keeps who agreed to what', async () => {
    expect(site().noShop).toBe(true);
    expect(sellsOrSold()).toBe(false);
    expect(await features.setSelling(db(), change(true), told, NOW)).toEqual({ ok: true, selling: true });
    expect(told).toHaveBeenCalledWith(change(true));
    expect(site().noShop).toBeUndefined();
    expect(publicSite().noShop).toBeUndefined();
    expect(sellsOrSold()).toBe(true);
    expect(rows('plan_acceptances')).toMatchObject([{ site_key: 'testclub', plan: 'shop', accepted_by: BY, terms: sellingTerms().join('\n'), terms_version: SELLING_TERMS_VERSION }]);
  });

  it('changes nothing when publiSH says no, the words are old, or the database isn’t ready', async () => {
    expect(await features.setSelling(db(), change(true), async () => ({ ok: false, error: 'Ask Left Hand Dev.' }))).toEqual({ ok: false, error: 'Ask Left Hand Dev.' });
    expect(await features.setSelling(db(), { ...change(true), version: '2000-01-01' }, told)).toMatchObject({ ok: false });
    sqlite.exec('DROP TABLE plan_acceptances');
    expect(await features.setSelling(db(), change(true), told)).toMatchObject({ ok: false });
    expect(told).not.toHaveBeenCalled();
    expect(site().noShop).toBe(true);
    expect(rows('site_features')).toEqual([]);
  });

  it('keeps the classes switch as it is', async () => {
    await features.setClasses(db(), true);
    await features.setSelling(db(), change(true), told);
    clearFeatures();
    await features.loadSiteFeatures(db(), true);
    expect(site().classes).toBe(true);
    expect(site().noShop).toBeUndefined();
  });
});

describe('what else follows the switch', () => {
  it('publiSH’s gate lets a site’s request through to the route', () => {
    const post = (p: string) => showcaseGate(new Request(`https://publish.lefthanddev.com${p}`, { method: 'POST' }));
    expect(post('/api/publish/selling')).toBeNull();
    expect(post('/api/publish/nothing-here')).not.toBeNull();
  });

  it('refuses a checkout while the site isn’t selling', async () => {
    const res = await checkout.POST(new Request('http://localhost/api/checkout/session', { method: 'POST', headers: { origin: 'http://localhost' }, body: '{}' }));
    expect(res.status).toBe(404);
  });

  it('waits while the owner’s own terms still say nothing is sold', async () => {
    sqlite.exec(`INSERT INTO policy_docs (page, blocks, based_on_kind, based_on_date, features, edited_at) VALUES ('terms', '[]', 'events', '2027-01-01', '[]', '2027-01-01')`);
    const result = await features.setSelling(db(), change(true), told);
    expect((result as { error: string }).error).toContain('your own wording');
    expect(told).not.toHaveBeenCalled();
  });

  it('waits for a recent delivery and a discount still owed', async () => {
    await features.setSelling(db(), change(true), told);
    sqlite.exec(`INSERT INTO orders (status, total_amount) VALUES ('delivered', 10)`);
    sqlite.exec(`INSERT INTO first_order_claims (email, order_id, state) VALUES ('c@example.com', 1, 'pending')`);
    expect(await features.sellingStillInUse(db())).toMatch(/1 refund is still to be made.*1 order delivered in the last 30 days/);
    sqlite.exec(`UPDATE first_order_claims SET state = 'done'; UPDATE orders SET delivered_at = datetime('now', '-31 days')`);
    expect(await features.sellingStillInUse(db())).toBeNull();
  });
});

describe('what still counts as open', () => {
  beforeEach(async () => {
    await features.setSelling(db(), change(true), told);
  });

  it('dates an old order from when it was delivered', async () => {
    sqlite.exec(`INSERT INTO orders (status, total_amount, created_at, delivered_at) VALUES ('delivered', 10, datetime('now', '-40 days'), datetime('now', '-1 day'))`);
    expect(await features.sellingStillInUse(db())).toContain('1 order delivered in the last 30 days');
    sqlite.exec(`UPDATE orders SET delivered_at = datetime('now', '-31 days')`);
    expect(await features.sellingStillInUse(db())).toBeNull();
  });

  it('waits for an open card dispute, on an order or a gift card', async () => {
    sqlite.exec(`INSERT INTO orders (status, total_amount, delivered_at) VALUES ('delivered', 10, datetime('now', '-90 days'))`);
    sqlite.exec(`INSERT INTO stripe_connect_disputes (dispute_id, order_id, status, closed) VALUES ('dp_1', 1, 'needs_response', 0)`);
    sqlite.exec(`INSERT INTO gift_card_disputes (dispute_id, purchase_id, state) VALUES ('dp_2', 1, 'open')`);
    expect(await features.sellingStillInUse(db())).toContain('2 card disputes are still open');
    sqlite.exec(`UPDATE stripe_connect_disputes SET closed = 1; UPDATE gift_card_disputes SET state = 'closed'`);
    expect(await features.sellingStillInUse(db())).toBeNull();
  });
});

describe('switching selling off', () => {
  beforeEach(async () => {
    await features.setSelling(db(), change(true), told, NOW);
    told.mockClear();
  });

  it('is refused while an order is open, a quote is waiting or a gift card has money left', async () => {
    sqlite.exec(`INSERT INTO orders (status, total_amount) VALUES ('processing', 10)`);
    sqlite.exec(`INSERT INTO quotes (email, name, description, amount_cents, fulfillment, expires_at) VALUES ('b@example.com', 'Buyer', 'A sign', 500, 'pickup', '2027-02-01 00:00:00')`);
    sqlite.exec(`INSERT INTO gift_cards (status, code_hash, last4) VALUES ('active', 'x', '1234')`);
    sqlite.exec(`INSERT INTO gift_card_moves (card_id, kind, cents) VALUES (1, 'issue', 500)`);
    const result = await features.setSelling(db(), change(false), told, NOW);
    expect(result).toMatchObject({ ok: false });
    expect((result as { error: string }).error).toMatch(/1 order is still open.*1 quote is.*1 gift card has money left/);
    expect(told).not.toHaveBeenCalled();
    expect(site().noShop).toBeUndefined();
  });

  it('goes back to nothing for sale, with buyers’ own pages still reachable', async () => {
    sqlite.exec(`INSERT INTO orders (status, total_amount, delivered_at) VALUES ('delivered', 10, datetime('now', '-60 days'))`);
    expect(await features.setSelling(db(), change(false), told, NOW)).toEqual({ ok: true, selling: false });
    expect(site().noShop).toBe(true);
    expect(sellsOrSold()).toBe(true);
    expect(rows('plan_acceptances').map((r) => r.plan)).toEqual(['shop', 'site']);
  });
});

describe('the site’s request to publiSH', () => {
  const key = 'a'.repeat(64);
  it('is signed, and believes only a clear yes', async () => {
    const sent: RequestInit[] = [];
    const answer = (status: number, body: unknown) => (async (_u: unknown, init?: RequestInit) => (sent.push(init!), Response.json(body as object, { status }))) as unknown as typeof fetch;
    expect(await tellPublishSelling(change(true), key, answer(200, { ok: true }))).toEqual({ ok: true });
    expect(sent[0].headers).toMatchObject({ 'x-publish-site': 'testclub' });
    expect(sent[0].redirect).toBe('manual');
    expect(await tellPublishSelling(change(true), key, answer(200, {}))).toMatchObject({ ok: false });
    expect(await tellPublishSelling(change(true), key, answer(403, { error: 'Not this site.' }))).toEqual({ ok: false, error: 'Not this site.' });
    expect(await tellPublishSelling(change(true), 'short', answer(200, { ok: true }))).toMatchObject({ ok: false });
    expect(await tellPublishSelling(change(true), key, (async () => { throw new Error('down'); }) as unknown as typeof fetch)).toMatchObject({ ok: false });
  });
});

describe('publiSH’s end', () => {
  const master = 'm'.repeat(40);
  beforeEach(() => {
    setSiteKey('showcase');
    vi.stubEnv('PUBLISH_HANDOFF_SECRET', master);
    board = [{ key: 'testclub', name: 'Test Valley Ag Boosters' }, { key: 'testcandles', name: 'Test Candle Co' }];
  });

  async function ask(siteKey: string, body: object, secret?: string) {
    const text = JSON.stringify(body);
    const headers = await signSellingRequest(secret ?? (await siteHandoffSecret(master, siteKey)), siteKey, text);
    return platform.POST(new Request('https://publish.lefthanddev.com/api/publish/selling', { method: 'POST', headers, body: text }));
  }

  it('records the yes, moves the plan to Shop and emails Left Hand Dev; off moves it back', async () => {
    expect((await ask('testclub', change(true))).status).toBe(200);
    expect(rows('hosted_sites').find((r) => r.site_key === 'testclub')).toMatchObject({ plan: 'shop' });
    expect(rows('plan_acceptances')).toMatchObject([{ site_key: 'testclub', plan: 'shop', accepted_by: BY }]);
    expect(mail.mock.calls[0][0]).toMatchObject({ to: 'support@lefthanddev.com' });
    expect((await ask('testclub', change(false))).status).toBe(200);
    expect(rows('hosted_sites').find((r) => r.site_key === 'testclub')).toMatchObject({ plan: 'site' });
  });

  it('refuses another site’s secret, a site that already sells, old words and a repeat', async () => {
    expect((await ask('testclub', change(true), await siteHandoffSecret(master, 'testdiner'))).status).toBe(401);
    expect((await ask('testcandles', change(true))).status).toBe(403);
    expect((await ask('testclub', { ...change(true), version: 'old' })).status).toBe(409);
    const text = JSON.stringify(change(true));
    const headers = await signSellingRequest(await siteHandoffSecret(master, 'testclub'), 'testclub', text);
    const again = () => platform.POST(new Request('https://publish.lefthanddev.com/api/publish/selling', { method: 'POST', headers, body: text }));
    expect((await again()).status).toBe(200);
    expect((await again()).status).toBe(409);
    expect(rows('plan_acceptances')).toHaveLength(1);
  });

  it('is nowhere but on publiSH', async () => {
    setSiteKey('testclub');
    expect((await ask('testclub', change(true))).status).toBe(404);
  });
});
