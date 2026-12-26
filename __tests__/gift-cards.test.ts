// Customer tools 6, PR A (migration 0113): gift cards bought on /gift-cards, issued once on payment, emailed now or on a
// chosen date, with a balance page. Redeeming at checkout is PR B, so the cards can't be sold until then
// (lib/gift-card-flag.ts): these tests turn the flag on, and one checks that off means nothing is offered.
// Made-up sites only (helpers/test-sites.ts).
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let sqlite: DatabaseSync;
let session: unknown = { user: { id: '1', role: 'admin' } };
const flag = vi.hoisted(() => ({ GIFT_CARDS_SELLABLE: true }));
vi.mock('@/lib/gift-card-flag', () => flag);
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('not found'); }, useRouter: () => ({ push: () => {}, refresh: () => {} }) }));
type Mail = { to: string; subject: string; text: string; html: string; kind: string };
const mails = vi.hoisted(() => [] as Mail[]);
const mailFails = vi.hoisted(() => ({ on: false }));
vi.mock('@/lib/email/transport', async (orig) => ({
  ...(await orig<typeof import('@/lib/email/transport')>()),
  sendEmail: async (m: Mail) => (mailFails.on ? { success: false, error: 'down' } : (mails.push(m), { success: true, error: null })),
}));
const stripe = vi.hoisted(() => ({
  intents: [] as { amountCents: number; metadata?: Record<string, string>; customerEmail?: string; description?: string }[],
  status: {} as Record<string, string>,
  cancelled: [] as string[],
  /** Every PaymentIntent looked up, in order. */
  looked: [] as string[],
  account: 'acct_gifts:test' as string | null,
}));
vi.mock('@/lib/stripe', async (orig) => ({
  ...(await orig<typeof import('@/lib/stripe')>()),
  hasStripeKeys: () => true,
  stripeAccount: async () => stripe.account,
  createPaymentIntent: async (p: { amountCents: number; metadata?: Record<string, string>; customerEmail?: string; description?: string }) => {
    stripe.intents.push(p);
    const id = `pi_g${p.metadata?.giftPurchaseId}`;
    stripe.status[id] = 'requires_payment_method';
    return { id, client_secret: `cs_${id}`, amount: p.amountCents, currency: 'usd', status: 'requires_payment_method', metadata: p.metadata ?? {} };
  },
  retrievePaymentIntent: async (id: string) => (stripe.status[id] ? { id, status: stripe.status[id], metadata: { giftPurchaseId: id.slice(4) } } : null),
  lookupPaymentIntent: async (id: string) => (stripe.looked.push(id), stripe.status[id] ? { id, status: stripe.status[id], metadata: { giftPurchaseId: id.slice(4) } } : 'missing'),
  cancelPaymentIntent: async (id: string) => {
    if (['succeeded', 'processing'].includes(stripe.status[id])) return false;
    stripe.cancelled.push(id);
    stripe.status[id] = 'canceled';
    return true;
  },
}));

const gc = await import('@/lib/gift-cards');
const { setSiteKey } = await import('@/lib/site');
const { sendGiftMail } = await import('@/lib/gift-card-send');
const buyRoute = await import('@/app/api/gift-cards/buy/route');
const balanceRoute = await import('@/app/api/gift-cards/balance/route');
const manageRoute = await import('@/app/api/gift-cards/manage/[token]/route');
const adminRoute = await import('@/app/api/admin/gift-cards/route');
const webhook = await import('@/app/api/stripe/webhook/route');
const { default: ThanksPage } = await import('@/app/gift-cards/thanks/[id]/page');
const { default: BuyPage } = await import('@/app/gift-cards/page');
const { deleteDataByEmail } = await import('@/lib/account-deletion');
const { purgeExpiredData } = await import('@/lib/retention');
const { showcaseAllows } = await import('@/lib/showcase');

const SECRET = 'test-auth-secret-'.padEnd(48, 'x');
const BASE = 'https://testcandles.example';
const db = () => d1(sqlite);
const exec = (sql: string) => sqlite.exec(sql);
const rows = <T = Record<string, unknown>>(sql: string) => sqlite.prepare(sql).all() as T[];

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  setSiteKey('testcandles');
  process.env.AUTH_SECRET = SECRET;
  process.env.NEXT_PUBLIC_SITE_URL = BASE;
  process.env.GIFT_CARDS_DAILY = '1';
  process.env.STRIPE_SECRET_KEY = 'sk_test_gifts';
  flag.GIFT_CARDS_SELLABLE = true;
  session = { user: { id: '1', role: 'admin' } };
  mails.length = 0;
  mailFails.on = false;
  stripe.intents.length = 0;
  stripe.status = {};
  stripe.cancelled.length = 0;
  stripe.looked.length = 0;
  stripe.account = 'acct_gifts:test';
  exec(`UPDATE shop_settings SET live = 1`);
  exec(`UPDATE gift_card_settings SET enabled = 1, amounts = '[2500,5000]', other_min_cents = 1000, other_max_cents = 30000 WHERE id = 1`);
});
afterEach(() => {
  vi.unstubAllEnvs();
  setSiteKey(undefined);
  for (const k of ['AUTH_SECRET', 'NEXT_PUBLIC_SITE_URL', 'GIFT_CARDS_DAILY', 'STRIPE_SECRET_KEY']) delete process.env[k];
  vi.restoreAllMocks();
});

const req = (url: string, method: string, body?: unknown, over: Record<string, string> = {}) => {
  const text = body === undefined ? undefined : JSON.stringify(body);
  return new Request(`http://localhost${url}`, {
    method,
    headers: { 'content-type': 'application/json', origin: 'http://localhost', 'cf-connecting-ip': `198.51.100.${Math.floor(Math.random() * 250)}`, ...(text !== undefined ? { 'content-length': String(new TextEncoder().encode(text).length) } : {}), ...over },
    body: text,
  });
};
const json = async (r: Response) => (await r.json()) as { success: boolean; data?: Record<string, unknown>; error?: string };
const GOOD = { amountCents: 5000, buyerName: 'Avery Reed', buyerEmail: 'Avery@Example.com', delivery: 'recipient', recipientName: 'Sam Lee', recipientEmail: 'sam@example.com', note: 'Happy birthday <3 & more' };
const buy = (body: object = GOOD, over: Record<string, string> = {}) => buyRoute.POST(req('/api/gift-cards/buy', 'POST', body, over));
const today = () => gc.siteToday();
const plusDays = (n: number) => {
  const d = new Date(`${today()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
/** The webhook as Stripe sends it (signature checked by the route: a test secret and a signed body). */
async function webhookEvent(type: string, metadata: Record<string, string>, over: Record<string, unknown> = {}) {
  const secret = 'whsec_test';
  process.env.STRIPE_WEBHOOK_SECRET = secret;
  // By default the purchase's own payment, for its amount (the route checks both).
  const p = metadata.giftPurchaseId ? (rows(`SELECT amount_cents FROM gift_card_purchases WHERE id = ${Number(metadata.giftPurchaseId)}`)[0] as { amount_cents: number } | undefined) : undefined;
  const object = { id: metadata.giftPurchaseId ? `pi_g${metadata.giftPurchaseId}` : 'pi_x', amount: p?.amount_cents, amount_received: p?.amount_cents, metadata, ...over };
  const body = JSON.stringify({ id: 'evt_1', type, data: { object } });
  const t = Math.floor(Date.now() / 1000);
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = Buffer.from(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${t}.${body}`))).toString('hex');
  const res = await webhook.POST(new Request('http://localhost/api/stripe/webhook', { method: 'POST', headers: { 'stripe-signature': `t=${t},v1=${sig}` }, body }));
  delete process.env.STRIPE_WEBHOOK_SECRET;
  return res;
}
/** Buys a card and pays it (the webhook), returning the purchase id. */
async function bought(body: object = GOOD) {
  const r = await json(await buy(body));
  expect(r.success, r.error).toBe(true);
  const id = r.data!.purchaseId as number;
  stripe.status[`pi_g${id}`] = 'succeeded';
  expect((await webhookEvent('payment_intent.succeeded', { giftPurchaseId: String(id) })).status).toBe(200);
  return id;
}
const codeIn = (m: Mail) => /([0-9A-Z]{5}-[0-9A-Z]{5}-[0-9A-Z]{5}-[0-9A-Z]{5})/.exec(m.text)![1];

describe('the code', () => {
  it('is 20 characters of Crockford base32 (100 bits), read back in any case, with spaces, dashes and look-alikes', () => {
    const codes = new Set(Array.from({ length: 200 }, () => gc.newCode()));
    expect(codes.size).toBe(200);
    for (const c of codes) expect(c).toMatch(/^[0-9A-HJKMNP-TV-Z]{20}$/);
    // All 32 characters in use (4,000 characters drawn: each would show up about 125 times).
    expect(new Set([...codes].join('')).size).toBe(32);
    const c = '0123456789ABCDEFGHJK';
    expect(gc.normalizeCode(gc.formatCode(c).toLowerCase())).toBe(c);
    expect(gc.normalizeCode(' o12345678 9abcdefghjk ')).toBe(c);
    expect(gc.normalizeCode('Ol23456789ABCDEFGHJK')).toBe(c);
    expect(gc.normalizeCode('i123456789ABCDEFGHJK')).toBe('1123456789ABCDEFGHJK');
    for (const bad of ['', 'U123456789ABCDEFGHJK', '0123456789ABCDEFGHJ', '0123456789ABCDEFGHJKM', 7, null, 'x'.repeat(65)]) expect(gc.normalizeCode(bad), String(bad)).toBeNull();
  });

  it('only its hash is stored, labelled by site and not keyed by AUTH_SECRET (a rotation never strands a card)', async () => {
    const h = await gc.codeHash('0123456789ABCDEFGHJK', 'testcandles');
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(await gc.codeHash('0123456789ABCDEFGHJK', 'testdiner')).not.toBe(h);
    process.env.AUTH_SECRET = 'another-secret-'.padEnd(48, 'y');
    expect(await gc.codeHash('0123456789ABCDEFGHJK', 'testcandles')).toBe(h);
  });

  it('kept until delivery only sealed: bound to its purchase and site, unreadable under another secret', async () => {
    const sealed = (await gc.sealCode('0123456789ABCDEFGHJK', 7))!;
    expect(sealed).not.toContain('0123456789ABCDEFGHJK');
    expect(await gc.unsealCode(sealed, 7)).toBe('0123456789ABCDEFGHJK');
    expect(await gc.unsealCode(sealed, 8)).toBeNull();
    expect(await gc.unsealCode(sealed, 7, SECRET, 'testdiner')).toBeNull();
    expect(await gc.unsealCode(sealed, 7, 'another-secret-'.padEnd(48, 'y'))).toBeNull();
    expect(await gc.unsealCode(sealed.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')), 7)).toBeNull();
    expect(await gc.sealCode('0123456789ABCDEFGHJK', 7, 'short')).toBeNull();
  });
});

describe('selling them at all', () => {
  it('nothing is offered until spending them ships (the flag), on a site without a shop, or while switched off', async () => {
    flag.GIFT_CARDS_SELLABLE = false;
    expect((await buy()).status).toBe(404);
    expect((await balanceRoute.POST(req('/api/gift-cards/balance', 'POST', { code: 'x' }))).status).toBe(404);
    await expect(BuyPage()).rejects.toThrow('not found');
    // The admin can't switch them on; switching off still saves.
    const put = (b: object) => adminRoute.PUT(req('/api/admin/gift-cards', 'PUT', b));
    const s = { enabled: true, amounts: [2500], other: null, dailyCapCents: 100000 };
    expect((await put(s)).status).toBe(409);
    expect((await put({ ...s, enabled: false })).status).toBe(200);
    flag.GIFT_CARDS_SELLABLE = true;
    expect((await buy()).status).toBe(404);
    exec(`UPDATE gift_card_settings SET enabled = 1`);
    setSiteKey('testclub');
    expect((await buy()).status).toBe(404);
    expect((await put(s)).status).toBe(404);
  });

  it('the admin sets the amounts, the “other amount” range and the daily limit, within bounds; only from the sign-in address', async () => {
    const put = (b: object, over: Record<string, string> = {}) => adminRoute.PUT(req('/api/admin/gift-cards', 'PUT', b, over));
    const s = { enabled: true, amounts: [10000, 2500], other: { min: 1000, max: 20000 }, dailyCapCents: 50000 };
    const r = await json(await put(s));
    expect(r.data).toEqual({ enabled: true, amounts: [2500, 10000], other: { min: 1000, max: 20000 }, dailyCapCents: 50000 });
    for (const bad of [{ amounts: [499] }, { amounts: [100001] }, { amounts: [1, 2, 3, 4, 5, 6, 7].map((n) => n * 1000) }, { other: { min: 2000, max: 1000 } }, { dailyCapCents: -1 }, { enabled: 'yes' }, { amounts: [], other: null }])
      expect((await put({ ...s, ...bad })).status, JSON.stringify(bad)).toBe(400);
    expect((await put(s, { origin: 'https://evil.example' })).status).toBe(403);
    // A Worker without the daily job: they can't be switched on (switching off still saves).
    delete process.env.GIFT_CARDS_DAILY;
    const noJob = await put(s);
    expect(noJob.status).toBe(409);
    expect((await json(noJob)).error).toMatch(/daily job/);
    expect((await put({ ...s, enabled: false })).status).toBe(200);
    process.env.GIFT_CARDS_DAILY = '1';
    session = null;
    expect((await put(s)).status).toBe(401);
  });
});

describe('buying', () => {
  it('checks the amount, names, emails and note; makes a payment for exactly the amount, with the buyer’s receipt', async () => {
    for (const bad of [{ amountCents: 999 }, { amountCents: 30001 }, { buyerName: '' }, { buyerEmail: 'nope' }, { delivery: 'post' }, { recipientEmail: '' }, { recipientName: 'see www.x.com' }, { note: 'visit https://x.example' }, { note: 'x'.repeat(301) }, { buyerName: 'shop.com deals' },
      { note: 'claim at prizes.example' }, { note: 'go to shop dot com' }, { note: 'shop[.]com' }, { note: 'shop(dot)store' }, { note: 'shop\uFF0Eexample' }, { note: 'xn--80ak6aa92e.xn--p1ai' }, { recipientName: 'Sam at bit.ly' }])
      expect((await buy({ ...GOOD, ...bad })).status, JSON.stringify(bad)).toBe(400);
    const named = await json(await buy({ ...GOOD, recipientName: 'Mr.Smith' }));
    expect(named.error).toMatch(/put a space after each full stop/);
    // A sentence's full stop, initials and a heart pass.
    expect((await buy({ ...GOOD, buyerName: 'J. R. Reed', note: 'Happy birthday. Love, Sam & Jo <3. See you soon!' })).status).toBe(200);
    exec('DELETE FROM gift_card_purchases');
    stripe.intents.length = 0;
    const r = await json(await buy({ ...GOOD, amountCents: 1234 }));
    expect(r.data).toMatchObject({ amountCents: 1234, clientSecret: expect.stringMatching(/^cs_/) });
    expect(stripe.intents).toEqual([expect.objectContaining({ amountCents: 1234, customerEmail: 'avery@example.com', description: 'Test Candle Co gift card', metadata: { giftPurchaseId: String(r.data!.purchaseId) } })]);
    expect(rows('SELECT status, amount_cents, buyer_email, recipient_email, note FROM gift_card_purchases')).toEqual([
      { status: 'pending_payment', amount_cents: 1234, buyer_email: 'avery@example.com', recipient_email: 'sam@example.com', note: 'Happy birthday <3 & more' },
    ]);
    expect((await buy(GOOD, { origin: 'https://evil.example' })).status).toBe(403);
    exec(`UPDATE shop_settings SET live = 0`);
    expect((await buy()).status).toBe(503);
  });

  it('a daily limit for the site, and at most 5 a day for one buyer: every unpaid one counts while it waits, paid ones for a day from paying', async () => {
    exec(`UPDATE gift_card_settings SET daily_cap_cents = 10000`);
    expect((await buy({ ...GOOD, amountCents: 5000 })).status).toBe(200);
    expect((await buy({ ...GOOD, amountCents: 5000, buyerEmail: 'b@example.com' })).status).toBe(200);
    const over = await buy({ ...GOOD, amountCents: 2500, buyerEmail: 'c@example.com' });
    expect(over.status).toBe(429);
    exec(`UPDATE gift_card_purchases SET status = 'cancelled' WHERE id = 1`);
    expect((await buy({ ...GOOD, amountCents: 2500, buyerEmail: 'c@example.com' })).status).toBe(200);
    // Unpaid forms count for as long as they can be paid, however old: filling, waiting and filling again never gets
    // past the cap to then pay them all (the review's probe got 2x). Ones still able to be paid (processing here) are
    // never cleared to make room.
    exec(`UPDATE gift_card_purchases SET created_at = datetime('now', '-23 hours')`);
    for (const id of [2, 3]) stripe.status[`pi_g${id}`] = 'processing';
    expect((await buy({ ...GOOD, amountCents: 5000, buyerEmail: 'c2@example.com' })).status).toBe(429); // $75 waiting + $50
    // Paid ones count for a day from when they were PAID, not from when the form was filled.
    exec(`UPDATE gift_card_purchases SET status = 'paid', paid_at = datetime('now', '-1 hours') WHERE status = 'pending_payment'`);
    exec(`UPDATE gift_card_purchases SET created_at = datetime('now', '-30 hours')`);
    expect((await buy({ ...GOOD, amountCents: 5000, buyerEmail: 'c3@example.com' })).status).toBe(429); // $75 paid + $50
    exec(`UPDATE gift_card_purchases SET paid_at = datetime('now', '-25 hours')`);
    expect((await buy({ ...GOOD, amountCents: 5000, buyerEmail: 'c3@example.com' })).status).toBe(200);
    // The buyer's 5: by mailbox, however it's written (lib/norm-email.ts mailboxKey).
    exec(`UPDATE gift_card_purchases SET status = 'cancelled' WHERE status = 'pending_payment'`);
    exec(`UPDATE gift_card_settings SET daily_cap_cents = 1000000`);
    for (let i = 0; i < gc.BUYER_DAILY_MAX; i++) expect((await buy({ ...GOOD, amountCents: 2500, buyerEmail: `r.obin+${i}@gmail.com` })).status, String(i)).toBe(200);
    expect((await buy({ ...GOOD, amountCents: 2500, buyerEmail: 'robin@googlemail.com' })).status).toBe(429);
    expect(rows(`SELECT DISTINCT mailbox_key FROM gift_card_purchases WHERE buyer_email LIKE 'r.obin%'`)).toEqual([{ mailbox_key: 'robin@gmail.com' }]);
    // Stopped (the daily job, or replaced by a newer form): no longer counted.
    exec(`UPDATE gift_card_purchases SET status = 'cancelled' WHERE buyer_email LIKE 'r.obin%'`);
    expect((await buy({ ...GOOD, amountCents: 2500, buyerEmail: 'robin@gmail.com' })).status).toBe(200);
  });

  it('forms nobody finished can’t lock the site out: each request hitting a limit settles the next few, never the same ones twice', async () => {
    exec(`UPDATE gift_card_settings SET daily_cap_cents = 10000`);
    for (let i = 0; i < 10; i++) expect((await buy({ ...GOOD, amountCents: 1000, buyerEmail: `f${i}@example.com` })).status, String(i)).toBe(200);
    // Ten unpaid forms, ten minutes old, fill the day: the next waits (their buyers may still be paying), and Stripe isn't asked.
    exec(`UPDATE gift_card_purchases SET created_at = datetime('now', '-10 minutes')`);
    expect((await buy({ ...GOOD, amountCents: 1000, buyerEmail: 'late@example.com' })).status).toBe(429);
    expect(stripe.looked).toEqual([]);
    // 20 minutes on: one went through, one is processing, one is in 3-D Secure, the rest were left.
    exec(`UPDATE gift_card_purchases SET created_at = datetime('now', '-20 minutes')`);
    stripe.status.pi_g1 = 'succeeded';
    stripe.status.pi_g2 = 'processing';
    stripe.status.pi_g3 = 'requires_action';
    // The first capped request asks about three (its budget): one is paid, two are still being paid: nothing frees up.
    expect((await buy({ ...GOOD, amountCents: 1000, buyerEmail: 'late@example.com' })).status).toBe(429);
    expect(stripe.looked).toEqual(['pi_g1', 'pi_g2', 'pi_g3']);
    // The next takes the next three (not the same ones again), which were left: room for the buyer.
    expect((await buy({ ...GOOD, amountCents: 1000, buyerEmail: 'late@example.com' })).status).toBe(200);
    expect(stripe.looked).toEqual(['pi_g1', 'pi_g2', 'pi_g3', 'pi_g4', 'pi_g5', 'pi_g6']);
    expect(stripe.cancelled).toEqual(['pi_g4', 'pi_g5', 'pi_g6']);
    expect(mails.filter((m) => m.kind === 'gift_card')).toHaveLength(1); // the one that went through is issued
    expect(rows(`SELECT status, COUNT(*) AS n FROM gift_card_purchases GROUP BY status ORDER BY status`)).toEqual([
      { status: 'cancelled', n: 3 },
      { status: 'paid', n: 1 },
      { status: 'pending_payment', n: 7 },
    ]);
  });

  it('one address starts at most 3 purchases an hour, so one or two addresses can’t keep the day’s cap full with unpaid ones', async () => {
    const from = { 'cf-connecting-ip': '203.0.113.77' };
    for (let i = 0; i < 3; i++) expect((await buy({ ...GOOD, amountCents: 1000, buyerEmail: `ip${i}@example.com` }, from)).status, String(i)).toBe(200);
    expect((await buy({ ...GOOD, amountCents: 1000, buyerEmail: 'ip3@example.com' }, from)).status).toBe(429);
    expect(rows(`SELECT COUNT(*) AS n FROM gift_card_purchases`)).toEqual([{ n: 3 }]);
    // A buyer whose card is declined twice and who presses Pay again each time (each retry replaces the earlier purchase)
    // never runs out: a retry that frees its own earlier one isn't counted.
    const buyer = { 'cf-connecting-ip': '203.0.113.79' };
    let last = (await json(await buy({ ...GOOD, amountCents: 1000, buyerEmail: 'retry@example.com' }, buyer))).data!;
    for (let k = 0; k < 5; k++) {
      const r = await buy({ ...GOOD, amountCents: 1000, buyerEmail: 'retry@example.com', replaces: { purchaseId: last.purchaseId, viewToken: last.viewToken } }, buyer);
      expect(r.status, `retry ${k}`).toBe(200);
      last = (await json(r)).data!;
    }
    expect(rows(`SELECT COUNT(*) AS n FROM gift_card_purchases WHERE buyer_email = 'retry@example.com' AND status = 'pending_payment'`)).toEqual([{ n: 1 }]);
    // Sending another page's purchase (not stopped: wrong token) still counts.
    for (let k = 0; k < 2; k++) await buy({ ...GOOD, amountCents: 1000, buyerEmail: `other${k}@example.com`, replaces: { purchaseId: last.purchaseId, viewToken: 'x'.repeat(64) } }, buyer);
    expect((await buy({ ...GOOD, amountCents: 1000, buyerEmail: 'other9@example.com', replaces: { purchaseId: last.purchaseId, viewToken: 'x'.repeat(64) } }, buyer)).status).toBe(429);
    // A form that fails its checks uses none of them.
    expect((await buy({ ...GOOD, amountCents: 999 }, { 'cf-connecting-ip': '203.0.113.78' })).status).toBe(400);
    for (let i = 0; i < 3; i++) expect((await buy({ ...GOOD, amountCents: 1000, buyerEmail: `jp${i}@example.com` }, { 'cf-connecting-ip': '203.0.113.78' })).status).toBe(200);
  });

  it('forms parked in 3-D Secure fill the day only for half an hour, and a purchase is asked about at most every 5 minutes', async () => {
    exec(`UPDATE gift_card_settings SET daily_cap_cents = 10000`);
    for (let i = 0; i < 10; i++) await buy({ ...GOOD, amountCents: 1000, buyerEmail: `p${i}@example.com` });
    for (let i = 1; i <= 10; i++) stripe.status[`pi_g${i}`] = 'requires_action';
    exec(`UPDATE gift_card_purchases SET created_at = datetime('now', '-20 minutes')`);
    // Under half an hour in 3-D Secure: left alone, however many ask (each asked once, then not again for 5 minutes).
    for (let k = 0; k < 5; k++) expect((await buy({ ...GOOD, amountCents: 1000, buyerEmail: 'late@example.com' })).status).toBe(429);
    expect(new Set(stripe.looked).size).toBe(stripe.looked.length);
    expect(stripe.looked).toHaveLength(10);
    expect(stripe.cancelled).toEqual([]);
    // Past half an hour (and the 5 minutes): stopped as requests come, a few at a time, until there is room.
    exec(`UPDATE gift_card_purchases SET created_at = datetime('now', '-31 minutes'), checked_at = datetime('now', '-6 minutes')`);
    expect((await buy({ ...GOOD, amountCents: 1000, buyerEmail: 'late@example.com' })).status).toBe(200);
    expect(stripe.cancelled).toEqual(['pi_g1', 'pi_g2', 'pi_g3']);
  });

  it('the payment for a purchase stopped while it was being set up is stopped too, and no form gets it', async () => {
    exec(`CREATE TRIGGER stop_it AFTER INSERT ON gift_card_purchases BEGIN UPDATE gift_card_purchases SET status = 'cancelled' WHERE id = NEW.id; END`);
    const r = await buy();
    exec('DROP TRIGGER stop_it');
    expect(r.status).toBe(410);
    expect((await json(r)).data).toBeUndefined();
    expect(stripe.cancelled).toEqual(['pi_g1']);
  });

  it('keeps the earlier gift purchase when Connect cannot start its replacement', async () => {
    const first = (await json(await buy())).data!;
    const replaces = { purchaseId: first.purchaseId, viewToken: first.viewToken };
    vi.stubEnv('STRIPE_CONNECT_SECRET_KEY', 'rk_test_FAKE');
    vi.stubEnv('STRIPE_CONNECT_THIN_SECRET', '');
    expect((await buy({ ...GOOD, amountCents: 2500, replaces })).status).toBe(503);
    expect(rows('SELECT amount_cents, status FROM gift_card_purchases')).toEqual([{ amount_cents: 5000, status: 'pending_payment' }]);
    expect(stripe.cancelled).toEqual([]);
    expect(stripe.intents).toHaveLength(1);
  });

  it('a changed form replaces its earlier purchase, stopped only where Stripe confirms nothing was paid', async () => {
    const a = (await json(await buy())).data!;
    const replaces = { purchaseId: a.purchaseId, viewToken: a.viewToken };
    await buy({ ...GOOD, amountCents: 2500, replaces });
    expect(rows('SELECT id, status FROM gift_card_purchases ORDER BY id')).toEqual([{ id: 1, status: 'cancelled' }, { id: 2, status: 'pending_payment' }]);
    expect(stripe.cancelled).toEqual(['pi_g1']);
    // Another page's token: left alone, though its payment is still waiting.
    await buy({ ...GOOD, amountCents: 5000, replaces: { purchaseId: 2, viewToken: 'x'.repeat(64) } });
    expect(rows(`SELECT status FROM gift_card_purchases WHERE id = 2`)).toEqual([{ status: 'pending_payment' }]);
    expect(stripe.cancelled).toEqual(['pi_g1']);
    // A payment already going through: left alone, even from its own page.
    stripe.status.pi_g2 = 'processing';
    await buy({ ...GOOD, amountCents: 5000, buyerEmail: 'z@example.com', replaces: { purchaseId: 2, viewToken: rows<{ v: string }>('SELECT view_token AS v FROM gift_card_purchases WHERE id = 2')[0].v } });
    expect(rows(`SELECT status FROM gift_card_purchases WHERE id = 2`)).toEqual([{ status: 'pending_payment' }]);
    // Stripe doesn't know the payment: stopped only under the account and mode it was made in (another account, or live
    // instead of test, 404s too).
    expect(rows(`SELECT stripe_account FROM gift_card_purchases WHERE id = 2`)).toEqual([{ stripe_account: 'acct_gifts:test' }]);
    const tokenOf = (id: number) => rows<{ v: string }>(`SELECT view_token AS v FROM gift_card_purchases WHERE id = ${id}`)[0].v;
    delete stripe.status.pi_g2;
    stripe.account = 'acct_gifts:live';
    await buy({ ...GOOD, amountCents: 5000, buyerEmail: 'y@example.com', replaces: { purchaseId: 2, viewToken: tokenOf(2) } });
    expect(rows(`SELECT status FROM gift_card_purchases WHERE id = 2`)).toEqual([{ status: 'pending_payment' }]);
    stripe.account = 'acct_gifts:test';
    await buy({ ...GOOD, amountCents: 5000, buyerEmail: 'x@example.com', replaces: { purchaseId: 2, viewToken: tokenOf(2) } });
    expect(rows(`SELECT status FROM gift_card_purchases WHERE id = 2`)).toEqual([{ status: 'cancelled' }]);
  });
});

describe('paid: issued once and sent', () => {
  it('the webhook issues one card (code hashed, the issue in the ledger), emails it with the terms, and the buyer a receipt', async () => {
    const id = await bought();
    const card = rows<Record<string, unknown>>('SELECT * FROM gift_cards')[0];
    expect(card).toMatchObject({ purchase_id: id, kind: 'purchased', status: 'active', recipient_email: 'sam@example.com', code_sealed: null });
    expect(card.delivered_at).toBeTruthy();
    expect(rows('SELECT kind, cents, purchase_id FROM gift_card_moves')).toEqual([{ kind: 'issue', cents: 5000, purchase_id: id }]);
    const toSam = mails.find((m) => m.kind === 'gift_card')!;
    expect(toSam.to).toBe('sam@example.com');
    expect(toSam.subject).toBe('Avery Reed sent you a Test Candle Co gift card');
    const code = codeIn(toSam);
    expect(card.code_hash).toBe(await gc.codeHash(gc.normalizeCode(code)!));
    expect(card.last4).toBe(code.replace(/-/g, '').slice(-4));
    expect(JSON.stringify(rows('SELECT * FROM gift_cards'))).not.toContain(code.replace(/-/g, ''));
    expect(toSam.text).toContain('No expiry. No fees. A balance under $15 can be paid out on request.');
    expect(toSam.text).toContain('Happy birthday <3 & more');
    expect(toSam.html).toContain('Happy birthday &lt;3 &amp; more');
    expect(toSam.html).not.toContain('<3');
    expect(toSam.text).toContain(`${BASE}/gift-cards/balance`);
    const receipt = mails.find((m) => m.kind === 'gift_card_receipt')!;
    expect(receipt.to).toBe('avery@example.com');
    expect(receipt.text).not.toContain(code);
    expect(receipt.text).not.toMatch(/gift-cards\/manage/);
    // Again (a retried webhook): nothing new.
    expect(await json(await webhookEvent('payment_intent.succeeded', { giftPurchaseId: String(id) }))).toMatchObject({ idempotent: true });
    expect(rows('SELECT COUNT(*) AS n FROM gift_cards')).toEqual([{ n: 1 }]);
    expect(rows('SELECT COUNT(*) AS n FROM gift_card_moves')).toEqual([{ n: 1 }]);
    expect(mails).toHaveLength(2);
  });

  it('for themselves: the card goes to the buyer, with no note and no “from”', async () => {
    await bought({ ...GOOD, delivery: 'self' });
    const card = mails.find((m) => m.kind === 'gift_card')!;
    expect(card.to).toBe('avery@example.com');
    expect(card.subject).toBe('Your Test Candle Co gift card');
    expect(card.text).not.toContain('Happy birthday');
  });

  it('the thank-you page asks Stripe if the webhook is late, needs its own token, and never shows the code', async () => {
    const r = (await json(await buy())).data!;
    stripe.status[`pi_g${r.purchaseId}`] = 'succeeded';
    const page = async (view: string) => renderToStaticMarkup((await ThanksPage({ params: Promise.resolve({ id: String(r.purchaseId) }), searchParams: Promise.resolve({ view }) })) as ReactElement);
    await expect(page('x'.repeat(64))).rejects.toThrow('not found');
    const html = await page(r.viewToken as string);
    expect(html).toContain('Thank you.');
    expect(html).toContain('Sam Lee');
    expect(rows('SELECT status FROM gift_card_purchases')).toEqual([{ status: 'paid' }]);
    const code = codeIn(mails.find((m) => m.kind === 'gift_card')!);
    expect(html).not.toContain(code);
  });

  it('two calls issuing at once (the webhook and the thank-you page) make one card and one issue', async () => {
    const r = (await json(await buy())).data!;
    exec(`UPDATE gift_card_purchases SET status = 'paid' WHERE id = ${r.purchaseId}`);
    const ids = await Promise.all([gc.ensureIssued(db(), r.purchaseId as number), gc.ensureIssued(db(), r.purchaseId as number), gc.ensureIssued(db(), r.purchaseId as number)]);
    expect(new Set(ids).size).toBe(1);
    expect(rows('SELECT COUNT(*) AS n FROM gift_cards')).toEqual([{ n: 1 }]);
    expect(rows('SELECT kind, cents FROM gift_card_moves')).toEqual([{ kind: 'issue', cents: 5000 }]);
  });

  it('a paid purchase without its card (a crash between) gets exactly one from the daily job', async () => {
    const r = (await json(await buy())).data!;
    exec(`UPDATE gift_card_purchases SET status = 'paid' WHERE id = ${r.purchaseId}`);
    const daily = () => gc.giftCardsDaily(db(), sendGiftMail, { base: BASE, lookup: async () => null, cancel: async () => false });
    expect(await daily()).toMatchObject({ issued: 1, sent: 1 });
    expect(await daily()).toMatchObject({ issued: 0, sent: 0 });
    expect(rows('SELECT COUNT(*) AS n FROM gift_card_moves')).toEqual([{ n: 1 }]);
  });

  it('a send that fails gives its turn back; the daily job sends it later; two sends at once send once', async () => {
    mailFails.on = true;
    const id = await bought();
    const card = rows<{ id: number; delivered_at: string | null; code_sealed: string | null; sending_at: string | null }>('SELECT id, delivered_at, code_sealed, sending_at FROM gift_cards')[0];
    expect(card).toMatchObject({ delivered_at: null, sending_at: null });
    expect(card.code_sealed).toBeTruthy();
    mailFails.on = false;
    const [a, b] = await Promise.all([gc.deliverCard(db(), card.id, sendGiftMail, { base: BASE }), gc.deliverCard(db(), card.id, sendGiftMail, { base: BASE })]);
    expect([a, b].sort()).toEqual(['busy', 'sent']);
    expect(mails.filter((m) => m.kind === 'gift_card')).toHaveLength(1);
    expect(rows(`SELECT code_sealed FROM gift_cards WHERE purchase_id = ${id}`)).toEqual([{ code_sealed: null }]);
  });

  it('after an AUTH_SECRET rotation an unsent card can’t be read: it is left (not lost) for a replacement', async () => {
    mailFails.on = true;
    await bought();
    mailFails.on = false;
    process.env.AUTH_SECRET = 'rotated-secret-'.padEnd(48, 'z');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await gc.giftCardsDaily(db(), sendGiftMail, { base: BASE, lookup: async () => null, cancel: async () => false })).toMatchObject({ sent: 0, failed: 1 });
    expect(rows('SELECT status, delivered_at, sending_at FROM gift_cards')).toEqual([{ status: 'active', delivered_at: null, sending_at: null }]);
    expect(await gc.cardBalance(db(), 1)).toBe(5000);
  });
});

describe('send on a date', () => {
  it('waits for its day (site time), with the buyer’s link to change it; the daily job sends it that day', async () => {
    const on = plusDays(3);
    const id = await bought({ ...GOOD, sendOn: on });
    expect(mails.map((m) => m.kind)).toEqual(['gift_card_receipt']);
    const receipt = mails[0];
    const link = /\/gift-cards\/manage\/([0-9]+\.[0-9a-f]{32})/.exec(receipt.text)![1];
    expect(await gc.readManageToken(link)).toBe(id);
    const daily = (now: Date) => gc.giftCardsDaily(db(), sendGiftMail, { base: BASE, now, lookup: async () => null, cancel: async () => false });
    expect(await daily(new Date())).toMatchObject({ sent: 0 });
    // Its day in UTC but still the evening before at the shop (Pacific time): not yet.
    expect(await daily(new Date(`${on}T06:30:00Z`))).toMatchObject({ sent: 0 });
    expect(await daily(new Date(`${on}T20:00:00Z`))).toMatchObject({ sent: 1 });
    expect(mails.find((m) => m.kind === 'gift_card')!.to).toBe('sam@example.com');
  });

  it('only where this Worker runs the daily job; only from today to a year ahead', async () => {
    expect((await buy({ ...GOOD, sendOn: plusDays(-1) })).status).toBe(400);
    expect((await buy({ ...GOOD, sendOn: plusDays(366) })).status).toBe(400);
    expect((await buy({ ...GOOD, sendOn: 'tomorrow' })).status).toBe(400);
    expect((await buy({ ...GOOD, sendOn: plusDays(365) })).status).toBe(200);
    // Today is "now".
    await buy({ ...GOOD, amountCents: 2500, sendOn: today() });
    expect(rows('SELECT send_on FROM gift_card_purchases ORDER BY id')).toEqual([{ send_on: plusDays(365) }, { send_on: null }]);
    // A Worker without the daily job doesn't sell at all (spending needs no job: holds settle where a card is used).
    delete process.env.GIFT_CARDS_DAILY;
    expect((await buy({ ...GOOD, sendOn: plusDays(2) })).status).toBe(404);
    expect((await buy(GOOD)).status).toBe(404);
  });

  it('the buyer’s link changes who it’s for or the date, or sends it now, until it goes; then it can’t', async () => {
    const id = await bought({ ...GOOD, sendOn: plusDays(5) });
    const token = (await gc.manageToken(id))!;
    const post = (b: object, t = token) => manageRoute.POST(req(`/api/gift-cards/manage/${t}`, 'POST', b), { params: Promise.resolve({ token: t }) });
    expect((await post({ sendNow: true }, `${id}.${'0'.repeat(32)}`)).status).toBe(404);
    expect((await post({ recipientName: 'Kai', recipientEmail: 'kai@example.com', note: 'For you', sendOn: plusDays(9) })).status).toBe(200);
    expect(rows('SELECT recipient_email, send_on FROM gift_cards')).toEqual([{ recipient_email: 'kai@example.com', send_on: plusDays(9) }]);
    expect((await post({ recipientName: 'Kai', recipientEmail: 'nope' })).status).toBe(400);
    expect((await post({ sendNow: true })).status).toBe(200);
    expect(mails.find((m) => m.kind === 'gift_card')!.to).toBe('kai@example.com');
    // The buyer heard of each change (a link that reached someone else can't quietly send it elsewhere).
    const told = mails.filter((m) => m.kind === 'gift_card_changed');
    expect(told.map((m) => m.to)).toEqual(['avery@example.com', 'avery@example.com']);
    expect(told[0].text).toContain('Kai (kai@example.com)');
    expect(told[0].text).toMatch(/If you didn't make this change/);
    expect(told[1].text).toContain('It has been emailed to Kai (kai@example.com).');
    // Sent: the link no longer works, and its page says only that.
    expect((await post({ sendNow: true })).status).toBe(410);
    expect((await post({ recipientName: 'Lee', recipientEmail: 'lee@example.com' })).status).toBe(410);
    const { default: ManagePage } = await import('@/app/gift-cards/manage/[token]/page');
    const page = JSON.stringify(await ManagePage({ params: Promise.resolve({ token }) }));
    expect(page).toContain('no longer works');
    expect(page).not.toContain('Kai');
  });
});

describe('the daily job settles purchases left unpaid', () => {
  it('a day on: paid if Stripe took it (lost webhook), stopped if not (only where Stripe confirms), gone if Stripe has none', async () => {
    for (const email of ['a@example.com', 'b@example.com', 'c@example.com', 'd@example.com']) await buy({ ...GOOD, buyerEmail: email });
    exec(`UPDATE gift_card_purchases SET created_at = datetime('now', '-25 hours')`);
    stripe.status.pi_g1 = 'succeeded';
    stripe.status.pi_g3 = 'processing';
    delete stripe.status.pi_g4;
    const { lookupPaymentIntent, cancelPaymentIntent } = await import('@/lib/stripe');
    // A payment Stripe says it doesn't know is gone only under a key known to be this account's (a wrong key 404s too).
    const r = await gc.giftCardsDaily(db(), sendGiftMail, { base: BASE, lookup: lookupPaymentIntent, cancel: cancelPaymentIntent, account: async () => 'acct_elsewhere:test' });
    expect(rows('SELECT id, status FROM gift_card_purchases ORDER BY id')).toEqual([
      { id: 1, status: 'paid' },
      { id: 2, status: 'cancelled' },
      { id: 3, status: 'pending_payment' },
      { id: 4, status: 'pending_payment' },
    ]);
    expect(stripe.cancelled).toEqual(['pi_g2']);
    expect(r).toMatchObject({ stopped: 1, paid: 1 });
    exec(`UPDATE gift_card_purchases SET checked_at = NULL`); // the next day
    expect(await gc.giftCardsDaily(db(), sendGiftMail, { base: BASE, lookup: lookupPaymentIntent, cancel: cancelPaymentIntent, account: async () => 'acct_gifts:test' })).toMatchObject({ stopped: 1 });
    expect(rows('SELECT status FROM gift_card_purchases WHERE id = 4')).toEqual([{ status: 'cancelled' }]);
    expect(mails.filter((m) => m.kind === 'gift_card')).toHaveLength(1);
  });

  it('the webhook’s cancel stops a purchase; a gift card event never touches an order', async () => {
    const r = (await json(await buy())).data!;
    exec(`INSERT INTO customers (name, email) VALUES ('X', 'x@example.com'); INSERT INTO orders (id, customer_id, status, total_amount) VALUES (${r.purchaseId}, 1, 'pending_payment', 10)`);
    await webhookEvent('payment_intent.canceled', { giftPurchaseId: String(r.purchaseId) });
    expect(rows('SELECT status FROM gift_card_purchases')).toEqual([{ status: 'cancelled' }]);
    expect(rows('SELECT status FROM orders')).toEqual([{ status: 'pending_payment' }]);
  });

  it('the webhook issues nothing for a payment that isn’t the purchase’s own, or not for its amount; paid after cancelled is logged', async () => {
    const id = (await json(await buy())).data!.purchaseId as number;
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const over of [{ id: 'pi_someone_else' }, { amount: 100, amount_received: 100 }]) {
      const r = await webhookEvent('payment_intent.succeeded', { giftPurchaseId: String(id) }, over);
      expect(r.status).toBe(200);
      expect(((await r.json()) as { ignored?: string }).ignored).toMatch(/does not match/);
    }
    expect(rows('SELECT COUNT(*) AS n FROM gift_cards')).toEqual([{ n: 0 }]);
    expect(err.mock.calls.some((c) => String(c[0]).includes('WEBHOOK MISMATCH'))).toBe(true);
    await webhookEvent('payment_intent.canceled', { giftPurchaseId: String(id) });
    await webhookEvent('payment_intent.succeeded', { giftPurchaseId: String(id) });
    expect(rows('SELECT COUNT(*) AS n FROM gift_cards')).toEqual([{ n: 0 }]);
    expect(err.mock.calls.some((c) => String(c[0]).includes('PAID AFTER CANCELLED'))).toBe(true);
  });
});

describe('the balance page', () => {
  it('shows a card’s balance and nothing else, for its code in any form; every miss reads the same', async () => {
    await bought();
    const code = codeIn(mails.find((m) => m.kind === 'gift_card')!);
    const check = (c: unknown, ip = '203.0.113.5') => balanceRoute.POST(req('/api/gift-cards/balance', 'POST', { code: c }, { 'cf-connecting-ip': ip }));
    const hit = await json(await check(code.toLowerCase().replace(/-/g, ' ')));
    expect(hit).toEqual({ success: true, data: { balanceCents: 5000 } });
    const misses = await Promise.all(['0000000000000000000A', 'nonsense', ''].map(async (c) => (await json(await check(c, '203.0.113.6'))).error));
    expect(new Set(misses).size).toBe(1);
    exec(`UPDATE gift_cards SET status = 'replaced'`);
    expect((await json(await check(code, '203.0.113.7'))).error).toBe(misses[0]);
  });

  it('guessing is slowed per address; only misses count; others are never locked out by one guesser', async () => {
    const { RATE_POLICIES } = await import('@/lib/rate-policies');
    await bought();
    const code = codeIn(mails.find((m) => m.kind === 'gift_card')!);
    const check = (c: string, ip: string) => balanceRoute.POST(req('/api/gift-cards/balance', 'POST', { code: c }, { 'cf-connecting-ip': ip }));
    for (let i = 0; i < 30; i++) expect((await check(code, '203.0.113.9')).status).toBe(200);
    for (let i = 0; i < RATE_POLICIES.giftMiss.limit; i++) expect((await check('0000000000000000000A', '203.0.113.10')).status).toBe(404);
    expect((await check(code, '203.0.113.10')).status).toBe(429);
    // Misses from many addresses never shut the page for everyone (no site-wide budget).
    for (let ip = 11; ip < 40; ip++) for (let i = 0; i < 5; i++) await check('0000000000000000000A', `203.0.113.${ip}`);
    expect((await check(code, '198.51.100.200')).status).toBe(200);
  });
});

describe('keeping and deleting', () => {
  it('the daily cleanup drops a sent card’s note and recipient after 90 days, and unpaid purchases after 30; the card stays', async () => {
    await bought();
    await buy({ ...GOOD, buyerEmail: 'x@example.com' });
    exec(`UPDATE gift_cards SET delivered_at = datetime('now', '-91 days')`);
    exec(`UPDATE gift_card_purchases SET created_at = datetime('now', '-31 days') WHERE status = 'pending_payment'`);
    await purgeExpiredData(db());
    expect(rows('SELECT status, note, recipient_email, buyer_email FROM gift_card_purchases')).toEqual([{ status: 'paid', note: null, recipient_email: null, buyer_email: 'avery@example.com' }]);
    expect(rows('SELECT status, recipient_email FROM gift_cards')).toEqual([{ status: 'active', recipient_email: null }]);
    expect(await gc.cardBalance(db(), 1)).toBe(5000);
  });

  it('deleting someone’s data scrubs their names and emails, keeps the card and its balance', async () => {
    await bought();
    await buy({ ...GOOD, amountCents: 2500 });
    await deleteDataByEmail(db(), 'avery@example.com');
    expect(rows('SELECT buyer_name, buyer_email, note FROM gift_card_purchases')).toEqual([{ buyer_name: 'Deleted customer', buyer_email: 'deleted@deleted.invalid', note: null }]);
    await deleteDataByEmail(db(), 'sam@example.com');
    expect(rows('SELECT recipient_name, recipient_email FROM gift_card_purchases')).toEqual([{ recipient_name: null, recipient_email: null }]);
    expect(rows('SELECT status, recipient_email FROM gift_cards')).toEqual([{ status: 'active', recipient_email: null }]);
    expect(await gc.cardBalance(db(), 1)).toBe(5000);
    expect(rows(`SELECT COUNT(*) AS n FROM gift_card_purchases WHERE mailbox_key IS NOT NULL`)).toEqual([{ n: 0 }]);
  });

  it('a purchase with a bank dispute (paid after it was cancelled, then disputed) is kept by both cleanups, scrubbed, and they still run', async () => {
    await buy({ ...GOOD, buyerEmail: 'disputed@example.com' }); // 1: stays cancelled, and disputed
    await buy({ ...GOOD, buyerEmail: 'other@example.com' }); // 2: an ordinary unpaid one
    exec(`UPDATE gift_card_purchases SET status = 'cancelled' WHERE id = 1`);
    exec(`INSERT INTO gift_card_disputes (dispute_id, purchase_id, state) VALUES ('dp_kept', 1, 'open')`);
    exec(`UPDATE gift_card_purchases SET created_at = datetime('now', '-31 days')`);
    await purgeExpiredData(db());
    expect(rows('SELECT id FROM gift_card_purchases ORDER BY id')).toEqual([{ id: 1 }]); // the ordinary one went; the disputed one stays
    // Kept, but who it was for and the note are gone at the same 30 days (the buyer stays, for the dispute).
    expect(rows('SELECT buyer_email, recipient_name, recipient_email, note FROM gift_card_purchases')).toEqual([
      { buyer_email: 'disputed@example.com', recipient_name: null, recipient_email: null, note: null },
    ]);
    await deleteDataByEmail(db(), 'disputed@example.com');
    expect(rows('SELECT id, buyer_name, buyer_email, mailbox_key FROM gift_card_purchases')).toEqual([
      { id: 1, buyer_name: 'Deleted customer', buyer_email: 'deleted@deleted.invalid', mailbox_key: null },
    ]);
    expect(rows('SELECT dispute_id, purchase_id FROM gift_card_disputes')).toEqual([{ dispute_id: 'dp_kept', purchase_id: 1 }]);
  });
});

describe('the rest of the site', () => {
  it('the privacy policy describes gift cards while they’re sold or held', async () => {
    const { loadPrivacyData } = await import('@/components/policies/PrivacyBody');
    const { getSitePolicy } = await import('@/lib/privacy-policy');
    const real = await getSitePolicy(db());
    expect((await loadPrivacyData(db(), real, null)).giftCards).toBe(true);
    exec(`UPDATE gift_card_settings SET enabled = 0`);
    expect((await loadPrivacyData(db(), real, null)).giftCards).toBe(false);
    exec(`INSERT INTO gift_card_purchases (buyer_email, amount_cents) VALUES ('a@example.com', 2500)`);
    expect((await loadPrivacyData(db(), real, null)).giftCards).toBe(true);
  });

  it('publiSH’s showcase serves none of it; the signed pages stay out of page stats', async () => {
    for (const p of ['/gift-cards', '/gift-cards/balance', '/gift-cards/manage/1.x', '/api/gift-cards/buy', '/api/gift-cards/balance']) expect(showcaseAllows(p), p).toBe(false);
    const { countableRequest } = await import('@/lib/page-views');
    const get = (p: string) => countableRequest(new Request(`https://testcandles.example${p}`, { headers: { 'user-agent': 'Mozilla/5.0', accept: 'text/html' } }));
    expect(get(`/gift-cards/manage/1.${'a'.repeat(32)}`)).toBeNull();
    expect(get('/gift-cards/thanks/1')).toBeNull();
    expect(get('/gift-cards')).toBe('/gift-cards');
  });
});
