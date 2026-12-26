// "Email me when it's back" (lib/stock-notifications.ts): drop stores only, double opt-in, one email once the piece can
// really be bought, however the owner put it back. Made-up shop and made-up people.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
/** The default site is not a drop store; the drop cases switch this on. */
let drop = false;
let jobs: Promise<unknown>[] = [];
let canSend = true;
type Mail = { to: string; subject: string; text: string; kind: string; requireBinding?: boolean };
const sendEmail = vi.fn<(m: Mail) => Promise<{ success: boolean; error: string | null; attempted?: boolean }>>();

vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/storefront', async (orig) => {
  const real = await orig<typeof import('@/lib/storefront')>();
  return { isDropStore: (s: object) => drop || real.isDropStore(s) };
});
vi.mock('@/lib/email/transport', () => ({ sendEmail: (m: Mail) => sendEmail(m), ordersFrom: () => ({ email: 'o@shop.test', name: 'Shop' }), canSendEmail: () => canSend }));
vi.mock('@/lib/later', () => ({ later: (job: Promise<unknown>) => { jobs.push(job); return job; } }));
vi.mock('@/lib/auth/guards', () => ({ requireAdmin: async () => ({ ok: true }), requirePlatformOwner: async () => ({ ok: true }) }));
vi.mock('@/lib/payment-setup', async (orig) => ({ ...(await orig<typeof import('@/lib/payment-setup')>()), launchPaymentProblems: async () => [] }));
vi.mock('@/lib/tax', async (orig) => ({ ...(await orig<typeof import('@/lib/tax')>()), reverseTaxForRefund: async () => {} }));
vi.mock('@/lib/admin-orders', () => ({
  // The refund itself is covered elsewhere; here it only has to put the stock back.
  refundOrder: async () => {
    sqlite.exec('UPDATE products SET stock_qty = 1 WHERE id = 900');
    return { ok: true, orderId: 1, refundedAmount: 20, refundedNow: 20, fullyRefunded: true, restockedUnits: 1 };
  },
  emailStatusUpdate: async () => ({ sent: true }),
}));
const stripe = vi.hoisted(() => ({
  createOrderPaymentIntent: vi.fn(async (p: { orderId: number; amountCents: number }) => ({ id: `pi_${p.orderId}`, client_secret: 's', amount: p.amountCents, currency: 'usd', status: 'requires_payment_method', metadata: {} })),
  retrievePaymentIntent: vi.fn(async () => null),
  cancelPaymentIntent: vi.fn(async () => true),
  lookupPaymentIntent: vi.fn(async () => ({ status: 'canceled' })),
  canStartShopPayment: async () => true,
  hasStripeKeys: () => true,
  stripeAccount: async () => null,
}));
vi.mock('@/lib/stripe', async (orig) => ({ ...(await orig<typeof import('@/lib/stripe')>()), ...stripe }));
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('NOT_FOUND'); }, usePathname: () => '/admin', useSearchParams: () => new URLSearchParams(), useRouter: () => ({}), redirect: () => {} }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { id: '1', role: 'admin', email: 'owner@shop.test' } }) }));
// The menu is closed until tapped, so print what it was given.
vi.mock('@/components/AdminMobileMenu', () => ({ default: ({ nav }: { nav: unknown }) => <pre>{JSON.stringify(nav)}</pre> }));

const lib = await import('@/lib/stock-notifications');
const { POST: notify } = await import('@/app/api/pieces/[id]/notify/route');
const confirm = await import('@/app/api/notify/confirm/route');
const pieces = await import('@/app/api/admin/pieces/[id]/route');
const menus = await import('@/app/api/admin/menus/[id]/route');
const live = await import('@/app/api/admin/live/route');
const refund = await import('@/app/api/admin/orders/[id]/refund/route');
const { POST: checkout } = await import('@/app/api/checkout/session/route');
const { handleShopStripeEvent } = await import('@/lib/stripe-shop-events');
const { default: worker } = await import('../custom-worker.js');
const { codeHash, newCode } = await import('@/lib/gift-cards');
const { CART_CRON, DAILY_CRON } = await import('@/lib/crons');
const { default: RestockPage } = await import('@/app/(admin)/admin/restock/page');
const { PrivacyBody, loadPrivacyData } = await import('@/components/policies/PrivacyBody');
const { getSitePolicy } = await import('@/lib/privacy-policy');
const { suppress } = await import('@/lib/email-suppression');
const { default: AdminLayout } = await import('@/app/(admin)/admin/layout');

const ORIGIN = 'http://localhost:3400';
const db = () => d1(sqlite);
const rows = (sql = 'SELECT email, confirmed_at, notified_at FROM stock_notifications ORDER BY id') => sqlite.prepare(sql).all();
const mails = (kind: string) => sendEmail.mock.calls.map(([m]) => m).filter((m) => m.kind === kind);
const settle = async () => {
  const running = jobs;
  jobs = [];
  await Promise.all(running);
};
const req = (p: string, method: string, body?: unknown) =>
  new Request(`${ORIGIN}${p}`, { method, headers: { origin: ORIGIN, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const ctx = (id: number) => ({ params: Promise.resolve({ id: String(id) }) });
/** The form's answer alone; what it starts is still running (settle()). */
const submit = (email: string, id = 900, extra: Record<string, unknown> = {}) => notify(req(`/api/pieces/${id}/notify`, 'POST', { email, ...extra }), ctx(id));
const ask = async (...a: Parameters<typeof submit>) => {
  const res = await submit(...a);
  await settle();
  return res;
};
const press = (token: string) => confirm.POST(new Request(`${ORIGIN}/api/notify/confirm`, { method: 'POST', body: new URLSearchParams({ token }) }));
const tokenIn = (m: Mail) => /token=([A-Za-z0-9-]+)/.exec(m.text)![1];
/** A confirmed alert, as the two emails leave it. */
const waiting = (email: string, piece = 900) =>
  sqlite.exec(`INSERT INTO stock_notifications (product_id, email, confirmed_at, confirm_sent_at) VALUES (${piece}, '${email}', datetime('now'), datetime('now'))`);
const restock = (qty = 1) => sqlite.exec(`UPDATE products SET stock_qty = ${qty} WHERE id = 900`);
const piece = (over: Record<string, unknown> = {}) => ({
  name: 'Patch Tee', menuId: 90, course: '', short: '', story: '', material: '', care: '', price: 20, images: [], finishes: [], sizes: [],
  personalization: null, stock: { kind: 'limited', total: 1, remaining: 1 }, visible: true, ...over,
});

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  sqlite.exec(`DELETE FROM products; DELETE FROM menus;
    INSERT INTO menus (id, slug, title, status) VALUES (90, 'now', 'Now', 'current'), (91, 'next', 'Next', 'draft');
    INSERT INTO products (id, slug, name, price, menu_id, stock_kind, stock_qty, stock_total, visible)
      VALUES (900, 'patch-tee', 'Patch Tee', 20, 90, 'limited', 0, 1, 1), (901, 'mug', 'Mug', 12, 90, 'made-to-order', 0, NULL, 1);
    UPDATE shop_settings SET live = 1 WHERE id = 1;`);
  process.env.AUTH_SECRET = 's'.repeat(40);
  drop = true;
  jobs = [];
  sendEmail.mockReset();
  sendEmail.mockResolvedValue({ success: true, error: null });
});

describe('a site that is not a drop store', () => {
  beforeEach(() => {
    drop = false;
  });

  it('answers 404, keeps nothing and sends nothing', async () => {
    expect((await ask('ann@example.com')).status).toBe(404);
    expect((await confirm.GET(new Request(`${ORIGIN}/api/notify/confirm?token=abc`))).status).toBe(404);
    expect((await press('a'.repeat(40))).status).toBe(404);
    expect(rows()).toEqual([]);
    // Even a row that is somehow there is left alone by every way of restocking.
    waiting('ann@example.com');
    restock();
    expect(await lib.sendRestockAlerts(db())).toBe(0);
    expect((await pieces.PUT(req('/api/admin/pieces/900', 'PUT', piece()), ctx(900))).status).toBe(200);
    await live.PUT(req('/api/admin/live', 'PUT', { live: true }));
    await settle();
    expect(sendEmail).not.toHaveBeenCalled();
    expect(rows()[0]).toMatchObject({ notified_at: null });
  });

  it('shows no admin list and says nothing about alerts in the privacy policy', async () => {
    await expect(RestockPage()).rejects.toThrow('NOT_FOUND');
    expect(renderToStaticMarkup(await AdminLayout({ children: null }))).not.toContain('/admin/restock');
    const html = renderToStaticMarkup(PrivacyBody(await loadPrivacyData(db(), await getSitePolicy(db()), null)));
    expect(html).not.toContain('Back-in-stock');
    expect(html).not.toContain('back-in-stock');
    expect(html).toContain('(sign-in attempts also per email');
  });
});

describe('asking and confirming', () => {
  it('stores a pending row with only the token’s hash, and one press of the link confirms it', async () => {
    const res = await ask('  Ann@Example.com ');
    expect(res.status).toBe(201);
    const [mail] = mails('back_in_stock_confirm');
    expect(mail.to).toBe('ann@example.com');
    const token = tokenIn(mail);
    expect(rows('SELECT confirm_token FROM stock_notifications')[0].confirm_token).not.toBe(token);

    const get = await confirm.GET(new Request(`${ORIGIN}/api/notify/confirm?token=${token}`));
    expect(await get.text()).toContain('<form method="post"');
    expect(rows()[0]).toMatchObject({ confirmed_at: null });

    const done = await press(token);
    expect(done.status).toBe(200);
    expect(await done.text()).toContain('/piece/patch-tee');
    expect(rows()[0].confirmed_at).not.toBeNull();
    expect((await press(token)).status).toBe(400);
  });

  it('answers the same for a new, a waiting and a bounced address', async () => {
    const answers: unknown[] = [];
    answers.push(await (await ask('ann@example.com')).json());
    answers.push(await (await ask('ann@example.com')).json()); // within the hour: no second email
    waiting('bo@example.com');
    answers.push(await (await ask('bo@example.com')).json());
    await suppress(db(), 'gone@example.com', 'bounced');
    answers.push(await (await ask('gone@example.com')).json());
    answers.push(await (await ask('bot@example.com', 900, { website: 'x' })).json());
    for (const a of answers) expect(a).toEqual({ success: true, data: { sent: true } });
    expect(mails('back_in_stock_confirm').map((m) => m.to)).toEqual(['ann@example.com']);
    expect(rows().map((r) => r.email)).toEqual(['ann@example.com', 'bo@example.com']);
  });

  it('refuses a piece that is in stock, made to order, hidden or unknown, a bad address and another site’s page', async () => {
    expect((await ask('ann@example.com', 901)).status).toBe(400);
    expect((await ask('ann@example.com', 999)).status).toBe(404);
    expect((await ask('not-an-address')).status).toBe(400);
    const other = new Request(`${ORIGIN}/api/pieces/900/notify`, { method: 'POST', headers: { origin: 'https://elsewhere.test' }, body: '{}' });
    expect((await notify(other, ctx(900))).status).toBe(403);
    restock();
    expect((await ask('ann@example.com')).status).toBe(400);
    sqlite.exec('UPDATE products SET stock_qty = 0, visible = 0 WHERE id = 900');
    expect((await ask('ann@example.com')).status).toBe(404);
    expect(rows()).toEqual([]);
  });

  it('keeps no address when the confirmation email cannot be sent, and answers as it always does', async () => {
    sendEmail.mockResolvedValueOnce({ success: false, error: 'no', attempted: false });
    expect((await ask('ann@example.com')).status).toBe(201);
    expect(rows()).toEqual([]);
    // Nothing is left behind to stop another try.
    expect((await ask('ann@example.com')).status).toBe(201);
    expect(rows()).toHaveLength(1);
  });

  it('answers before the address is looked at, so a new one takes no longer than one already waiting', async () => {
    let arrive = () => {};
    sendEmail.mockReturnValue(new Promise((done) => { arrive = () => done({ success: true, error: null }); }));
    await suppress(db(), 'gone@example.com', 'bounced');
    waiting('bo@example.com');
    for (const email of ['ann@example.com', 'bo@example.com', 'gone@example.com']) {
      const res = await submit(email);
      expect(res.status).toBe(201);
      expect(await res.json()).toEqual({ success: true, data: { sent: true } });
    }
    // All three answered while the one email was still on its way.
    expect(jobs).toHaveLength(3);
    arrive();
    await settle();
    expect(mails('back_in_stock_confirm').map((m) => m.to)).toEqual(['ann@example.com']);
  });

  it('writes to one mailbox at most five times a day, whatever the piece or the spelling, and says nothing of it', async () => {
    for (let i = 0; i < 8; i++) {
      sqlite.exec(`INSERT INTO products (id, slug, name, price, menu_id, stock_kind, stock_qty, stock_total, visible) VALUES (${910 + i}, 'p${i}', 'P${i}', 9, 90, 'limited', 0, 1, 1)`);
      const res = await ask(i % 2 ? `vic.tim+${i}@gmail.com` : 'Victim@googlemail.com', 910 + i);
      expect(res.status).toBe(201);
      expect(await res.json()).toEqual({ success: true, data: { sent: true } });
    }
    expect(mails('back_in_stock_confirm')).toHaveLength(5);
    // No row waits for a link that was never sent.
    expect(rows()).toHaveLength(5);
    const [counter] = rows(`SELECT key, count FROM rate_limits WHERE key LIKE 'notifyMailbox:%'`);
    expect(counter.count).toBe(8);
    expect(counter.key).toMatch(/^notifyMailbox:[0-9a-f]{64}$/);
    // Someone else is not held up.
    await ask('ann@example.com');
    expect(mails('back_in_stock_confirm')).toHaveLength(6);
  });

  it('does not confirm an old link', async () => {
    await ask('ann@example.com');
    sqlite.exec(`UPDATE stock_notifications SET confirm_sent_at = datetime('now', '-8 days')`);
    expect((await press(tokenIn(mails('back_in_stock_confirm')[0]))).status).toBe(400);
  });

  it('says so, and sends nothing later, when the piece came back before the link was pressed', async () => {
    await ask('ann@example.com');
    restock();
    const res = await press(tokenIn(mails('back_in_stock_confirm')[0]));
    expect(await res.text()).toContain('back already');
    expect(await lib.sendRestockAlerts(db())).toBe(0);
    expect(mails('back_in_stock')).toEqual([]);
  });
});

describe('the one email', () => {
  it('goes to confirmed people only, once', async () => {
    waiting('ann@example.com');
    await ask('unconfirmed@example.com');
    restock();
    await lib.sendRestockAlerts(db());
    await lib.sendRestockAlerts(db());
    expect(mails('back_in_stock').map((m) => m.to)).toEqual(['ann@example.com']);
    expect(mails('back_in_stock')[0].text).toContain('/piece/patch-tee');
  });

  it('goes when the owner saves the piece form', async () => {
    waiting('ann@example.com');
    const res = await pieces.PUT(req('/api/admin/pieces/900', 'PUT', piece()), ctx(900));
    expect(res.status).toBe(200);
    await settle();
    expect(mails('back_in_stock')).toHaveLength(1);
  });

  it('goes when the owner raises the count in the quick edit', async () => {
    waiting('ann@example.com');
    const previous = { price: 20, visible: true, stock: { kind: 'limited', total: 1, remaining: 0 } };
    const res = await pieces.PATCH(req('/api/admin/pieces/900', 'PATCH', { price: 20, stock: { kind: 'limited', total: 1, remaining: 1 }, previous }), ctx(900));
    expect(res.status).toBe(200);
    await settle();
    expect(mails('back_in_stock')).toHaveLength(1);
  });

  it('goes when a refund puts the piece back', async () => {
    waiting('ann@example.com');
    const res = await refund.POST(req('/api/admin/orders/1/refund', 'POST', { restock: true }), ctx(1));
    expect(res.status).toBe(200);
    await settle();
    expect(mails('back_in_stock')).toHaveLength(1);
  });

  it('waits while the shop is offline and goes when it opens', async () => {
    waiting('ann@example.com');
    restock();
    sqlite.exec('UPDATE shop_settings SET live = 0 WHERE id = 1');
    expect(await lib.sendRestockAlerts(db())).toBe(0);
    await live.PUT(req('/api/admin/live', 'PUT', { live: true }));
    await settle();
    expect(mails('back_in_stock')).toHaveLength(1);
  });

  it('waits until the restocked piece’s menu is the current one', async () => {
    waiting('ann@example.com');
    sqlite.exec('UPDATE products SET menu_id = 91, stock_qty = 1 WHERE id = 900');
    expect(await lib.sendRestockAlerts(db())).toBe(0);
    const res = await menus.PUT(req('/api/admin/menus/91', 'PUT', { title: 'Next', slug: 'next', served: '', status: 'current', accent: '#6F9180', note: '', cover: null, courses: [] }), ctx(91));
    expect(res.status).toBe(200);
    await settle();
    expect(mails('back_in_stock')).toHaveLength(1);
  });

  it('is retried after a send that never left, but not after one that may have', async () => {
    waiting('ann@example.com');
    waiting('bo@example.com');
    restock();
    sendEmail.mockImplementation(async (m) => ({ success: false, error: 'no', attempted: m.to === 'bo@example.com' }));
    expect(await lib.sendRestockAlerts(db())).toBe(0);
    sendEmail.mockReset();
    sendEmail.mockResolvedValue({ success: true, error: null });
    expect(await lib.sendRestockAlerts(db())).toBe(1);
    expect(mails('back_in_stock').map((m) => m.to)).toEqual(['ann@example.com']);
  });

  it('reaches a list longer than one claim', async () => {
    for (let i = 0; i < 25; i++) waiting(`p${i}@example.com`);
    restock();
    expect(await lib.sendRestockAlerts(db())).toBe(25);
  });

  it('is never sent to a bounced address, which is dropped from the list', async () => {
    waiting('gone@example.com');
    await suppress(db(), 'gone@example.com', 'complained');
    restock();
    await lib.sendRestockAlerts(db());
    expect(sendEmail).not.toHaveBeenCalled();
    expect(rows()).toEqual([]);
  });
});

describe('stock an unpaid order gives back', () => {
  const pay = (body: Record<string, unknown>) =>
    checkout(req('/api/checkout/session', 'POST', { fulfillment: 'pickup', customer: { name: 'Buyer', email: 'buyer@example.com' }, ...body }));
  /** A shopper takes the only one and has not paid yet. */
  const hold = async () => {
    restock();
    sqlite.exec('UPDATE shop_settings SET pickup_enabled = 1 WHERE id = 1');
    const res = (await (await pay({ items: [{ productId: 900, qty: 1 }] })).json()) as { data: { orderId: number; viewToken: string } };
    expect(rows('SELECT stock_qty FROM products WHERE id = 900')).toEqual([{ stock_qty: 0 }]);
    await settle();
    waiting('ann@example.com');
    return res.data;
  };
  const cancelled = (orderId: number) => handleShopStripeEvent({ id: 'evt_1', type: 'payment_intent.canceled', data: { object: { id: `pi_${orderId}`, metadata: { orderId: String(orderId) } } } }, db());

  it('is announced when Stripe cancels the payment, once', async () => {
    const { orderId } = await hold();
    expect((await cancelled(orderId)).status).toBe(200);
    await cancelled(orderId);
    await settle();
    expect(mails('back_in_stock').map((m) => m.to)).toEqual(['ann@example.com']);
  });

  it('is not announced when the same shopper takes it again with their next order', async () => {
    const { orderId, viewToken } = await hold();
    const res = await pay({ items: [{ productId: 900, qty: 1 }], replaces: { orderId, viewToken } });
    expect(res.status).toBe(200);
    await settle();
    expect(rows(`SELECT status FROM orders WHERE id = ${orderId}`)).toEqual([{ status: 'cancelled' }]);
    expect(mails('back_in_stock')).toEqual([]);
    expect(rows()[0]).toMatchObject({ notified_at: null });
  });

  it('is not announced either when the same checkout also ends someone else’s stale order', async () => {
    sqlite.exec(`INSERT INTO products (id, slug, name, price, menu_id, stock_kind, stock_qty, stock_total, visible) VALUES (902, 'cap', 'Cap', 9, 90, 'limited', 0, 1, 1)`);
    const mine = await hold();
    waiting('cap@example.com', 902);
    // The gift card this shopper pays with is still held by an order for the cap, left unpaid for days.
    const code = newCode();
    sqlite.prepare(`INSERT INTO gift_cards (id, code_hash, last4) VALUES (5, ?, 'ABCD')`).run(await codeHash(code));
    sqlite.exec(`INSERT INTO customers (id, name, email, password_hash, salt) VALUES (70, 'Else', 'else@example.com', 'h', 's');
      INSERT INTO orders (id, customer_id, status, shipping_address, total_amount, stripe_payment_intent_id) VALUES (500, 70, 'pending_payment', 'a', 9, 'pi_500');
      INSERT INTO stock_movements (product_id, delta, reason, order_id) VALUES (902, -1, 'order:500', 500);
      INSERT INTO gift_card_moves (card_id, kind, cents, order_id, created_at) VALUES
        (5, 'issue', 1500, NULL, datetime('now', '-9 days')), (5, 'hold', -500, 500, datetime('now', '-3 days'));`);
    // By the time the payment is made, this order has the shirt: until then nothing may have started to send.
    let started = -1;
    stripe.createOrderPaymentIntent.mockImplementationOnce(async (p) => {
      started = jobs.length;
      return { id: `pi_${p.orderId}`, client_secret: 's', amount: p.amountCents, currency: 'usd', status: 'requires_payment_method', metadata: {} };
    });
    const res = await pay({ items: [{ productId: 900, qty: 1 }], replaces: mine, giftCode: code });
    expect(res.status).toBe(200);
    expect(rows('SELECT status FROM orders WHERE id = 500')).toEqual([{ status: 'cancelled' }]);
    expect(started).toBe(0);
    await settle();
    expect(mails('back_in_stock').map((m) => m.to)).toEqual(['cap@example.com']);
  });

  it('is announced when their next order leaves it out, or fails', async () => {
    const first = await hold();
    expect((await pay({ items: [{ productId: 901, qty: 1 }], replaces: first })).status).toBe(200);
    await settle();
    expect(mails('back_in_stock')).toHaveLength(1);

    sqlite.exec('DELETE FROM stock_notifications');
    const second = await hold();
    expect((await pay({ items: [{ productId: 12345, qty: 1 }], replaces: second })).status).toBe(410);
    await settle();
    expect(mails('back_in_stock')).toHaveLength(2);
  });

  it('announces nothing on a site that is not a drop store', async () => {
    const { orderId } = await hold();
    drop = false;
    await cancelled(orderId);
    await settle();
    expect(rows('SELECT stock_qty FROM products WHERE id = 900')).toEqual([{ stock_qty: 1 }]);
    expect(sendEmail).toHaveBeenCalledTimes(0);
  });

  it('claims nobody where the Worker cannot send (a scheduled run), so the daily run still finds them', async () => {
    waiting('ann@example.com');
    restock();
    canSend = false;
    vi.stubEnv('NODE_ENV', 'production');
    try {
      expect(await lib.sendRestockAlerts(db())).toBe(0);
    } finally {
      vi.unstubAllEnvs();
      canSend = true;
    }
    expect(sendEmail).not.toHaveBeenCalled();
    expect(rows()[0]).toMatchObject({ notified_at: null });
  });
});

describe('the scheduled runs', () => {
  type Sent = { to: string; from: { email: string }; subject: string; text: string };
  const run = async (cron: string, over: Record<string, unknown> = {}) => {
    const sent: Sent[] = [];
    const waits: Promise<unknown>[] = [];
    const env = { DB: db(), NEXT_PUBLIC_SITE_URL: 'https://shop.example', AUTH_SECRET: 's'.repeat(40), EMAIL: { send: async (m: Sent) => void sent.push(m) }, ...over };
    await worker.scheduled({ cron, scheduledTime: Date.now() }, env, { waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.all(waits);
    return sent.filter((m) => m.subject.startsWith('Back in stock'));
  };

  it('the daily one sends what is still waiting, through the Worker’s own binding, once', async () => {
    waiting('ann@example.com');
    waiting('gone@example.com');
    await suppress(db(), 'gone@example.com', 'bounced');
    restock();
    const sent = await run(DAILY_CRON);
    expect(sent.map((m) => m.to)).toEqual(['ann@example.com']);
    expect(sent[0].text).toContain('https://shop.example/piece/patch-tee');
    expect(sendEmail).not.toHaveBeenCalled();
    expect(rows(`SELECT to_email, success FROM email_log WHERE kind = 'back_in_stock'`)).toEqual([{ to_email: 'ann@example.com', success: 1 }]);
    expect(await run(DAILY_CRON)).toEqual([]);
  });

  it('a list longer than one run is finished by the next', async () => {
    for (let i = 0; i < 205; i++) waiting(`p${i}@example.com`);
    restock();
    expect(await run(DAILY_CRON)).toHaveLength(200);
    expect(await run(DAILY_CRON)).toHaveLength(5);
  });

  it('the hourly one sends too, with cart reminders off', async () => {
    waiting('ann@example.com');
    restock();
    expect(await run(CART_CRON)).toHaveLength(1);
  });

  it('keep everyone waiting without a way to send or to tell bounced addresses', async () => {
    waiting('ann@example.com');
    restock();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await run(DAILY_CRON, { EMAIL: undefined })).toEqual([]);
    expect(await run(DAILY_CRON, { AUTH_SECRET: '' })).toEqual([]);
    vi.restoreAllMocks();
    expect(rows()[0]).toMatchObject({ notified_at: null });
  });

  it('send nothing on a site that is not a drop store', async () => {
    drop = false;
    waiting('ann@example.com');
    restock();
    expect(await run(DAILY_CRON)).toEqual([]);
    expect(await run(CART_CRON)).toEqual([]);
    expect(rows()[0]).toMatchObject({ notified_at: null });
  });
});

describe('what the owner and the privacy policy say', () => {
  it('links the list from the admin nav', async () => {
    expect(renderToStaticMarkup(await AdminLayout({ children: null }))).toContain('/admin/restock');
  });

  it('lists who is waiting, by piece', async () => {
    waiting('ann@example.com');
    await ask('unconfirmed@example.com');
    const html = renderToStaticMarkup(await RestockPage());
    expect(html).toContain('Patch Tee');
    expect(html).toContain('ann@example.com');
    expect(html).not.toContain('unconfirmed@example.com');
  });

  it('describes the alerts on a drop store', async () => {
    const html = renderToStaticMarkup(PrivacyBody(await loadPrivacyData(db(), await getSitePolicy(db()), null)));
    expect(html).toContain('Back-in-stock alerts:');
    expect(html).toContain('A back-in-stock request that is never confirmed');
    expect(html).toContain('sign-in attempts, back-in-stock requests and contact messages also per email');
    // Both ways of deleting say the requests go too.
    expect(html.split('your back-in-stock requests, ')).toHaveLength(3);
  });
});
