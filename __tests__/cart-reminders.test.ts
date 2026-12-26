// Customer tools 3 (migration 0105): the abandoned-cart reminder. Off until the client switches it on. The tick is kept
// from the moment it is ticked (owner): the address typed and the cart's pieces and options (never personalised wording
// or a private listing), or the class, date and seats. One email about 3 hours later, built to the commercial rules
// (postal address, honest subject, no offer, a stop link); never if they paid since, if nothing can still be bought or the
// class is gone; one per mailbox a week under site caps; nothing the browser sent is echoed; fails closed.
// Made-up sites only (helpers/test-sites.ts).
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let sqlite: DatabaseSync;
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
let session: unknown = null;
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));
const mails = vi.hoisted(() => [] as { to: string; subject: string; text: string }[]);
vi.mock('@/lib/email/transport', async (orig) => ({
  ...(await orig<typeof import('@/lib/email/transport')>()),
  sendEmail: async (m: { to: string; subject: string; text: string }) => (mails.push(m), { success: true, error: null }),
}));
// Booking a paid class starts a Stripe payment: here it just says yes.
vi.mock('@/lib/class-payments', async (orig) => ({
  ...(await orig<typeof import('@/lib/class-payments')>()),
  startBookingPayment: async () => ({ ok: true, clientSecret: 'cs_test', taxCents: 0, totalCents: 2500 }),
}));

const cr = await import('@/lib/cart-reminders');
const se = await import('@/lib/service-emails');
const { setSiteKey } = await import('@/lib/site');
const sd = await import('@/lib/site-details');
const { suppress } = await import('@/lib/email-suppression');
const { markOrderPaid, cancelPendingOrder } = await import('@/lib/payments');
const { markBookingPaid } = await vi.importActual<typeof import('@/lib/class-payments')>('@/lib/class-payments');
const { deleteDataByEmail } = await import('@/lib/account-deletion');
const { purgeExpiredData, CART_KEEP_HOURS } = await import('@/lib/retention');
const { showcaseAllows } = await import('@/lib/showcase');
const { priceLine } = await import('@/lib/checkout/pricing');
const { getPiecesForCheckout } = await import('@/lib/catalog');
const remindRoute = await import('@/app/api/checkout/remind/route');
const resumeRoute = await import('@/app/api/cart/resume/route');
const { POST: stopRoute } = await import('@/app/api/cart/stop/[sig]/route');
const { default: StopPage } = await import('@/app/cart/stop/[sig]/page');
const { POST: bookRoute } = await import('@/app/api/classes/book/route');
const { TickSync } = await import('@/lib/cart-tick-sync');
type TickSent = import('@/lib/cart-tick-sync').Sent;

const SECRET = 'test-auth-secret-'.padEnd(48, 'x');
const ORIGIN = 'https://testcandles.example';
const db = () => d1(sqlite);
const exec = (sql: string) => sqlite.exec(sql);
const rows = <T = Record<string, unknown>>(sql: string) => sqlite.prepare(sql).all() as T[];
const NOW = new Date('2027-03-01T15:00:00Z');
const sql = (d: Date) => d.toISOString().slice(0, 19).replace('T', ' ');
const hoursAgo = (h: number) => sql(new Date(NOW.getTime() - h * 3_600_000));

type Sent = { to: string; subject: string; text: string; html: string };
let sent: Sent[];
const env = (over: Record<string, unknown> = {}) => ({ EMAIL: { send: async (m: Sent) => void sent.push(m) }, NEXT_PUBLIC_SITE_URL: ORIGIN, AUTH_SECRET: SECRET, ...over });

function migrate(upTo = Infinity) {
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) if (Number(f.slice(0, 4)) <= upTo) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
}
const switchOn = async (on = true) => expect(await se.saveServiceEmail(db(), { kind: 'cart_reminder', enabled: on })).toEqual({ ok: true });

beforeEach(async () => {
  sqlite = openMemoryDb();
  migrate();
  setSiteKey('testcandles');
  process.env.AUTH_SECRET = SECRET;
  // This Worker runs the hourly reminder trigger (wrangler.toml CART_REMINDERS_CRON).
  process.env.CART_REMINDERS_CRON = '1';
  sent = [];
  mails.length = 0;
  await sd.saveSiteDetails(db(), { mailingAddress: '12 Main St, Chico, CA 95926' });
  await sd.loadSiteDetails(db(), true);
  exec(`UPDATE shop_settings SET live = 1`);
  // A current menu: a plain piece, one with finishes and sizes, one needing wording, a private listing, an archived one.
  exec(`INSERT INTO menus (id, slug, title, status) VALUES (1, 'spring', 'Spring', 'current')`);
  exec(`INSERT INTO products (id, slug, name, price, images, menu_id, stock_kind, stock_qty) VALUES
    (1, 'lantern', 'Lantern', 40, '["/api/images/products/lantern.jpg"]', 1, 'in-stock', 5),
    (2, 'vase', 'Vase', 30, '[]', 1, 'made-to-order', 0),
    (3, 'mug', 'Name mug', 20, '[]', 1, 'made-to-order', 0),
    (4, 'secret', 'Private piece', 90, '[]', NULL, 'made-to-order', 0),
    (5, 'gone', 'Gone piece', 10, '[]', 1, 'in-stock', 0)`);
  exec(`UPDATE products SET finishes = '[{"name":"Evergreen","priceDelta":0},{"name":"Rust","priceDelta":2}]', size_options = '[{"label":"Large","priceDelta":5}]' WHERE id = 2`);
  exec(`UPDATE products SET personalization = '{"label":"Name","maxLength":20,"price":3,"required":true}' WHERE id = 3`);
  exec(`UPDATE products SET private_token = 'privtok-aaaaaaaaaaaaaaaa' WHERE id = 4`);
});
afterEach(() => {
  setSiteKey(undefined);
  delete process.env.AUTH_SECRET;
  delete process.env.CART_REMINDERS_CRON;
});

const post = (body: unknown, origin = 'http://localhost', method = 'POST') => {
  const text = JSON.stringify(body);
  return remindRoute[method as 'POST' | 'DELETE'](new Request('http://localhost/api/checkout/remind', { method, headers: { 'content-type': 'application/json', origin, 'content-length': String(text.length), 'cf-connecting-ip': `198.51.100.${Math.floor(Math.random() * 250)}` }, body: text }));
};
const json = async (r: Response) => (await r.json()) as { success: boolean; data?: Record<string, unknown> & { handle?: string | null }; error?: string };
const CART = [
  { productId: 1, qty: 2, name: 'BROWSER SAYS FREE STUFF', price: 0 },
  { productId: 2, qty: 1, choice: { finish: 'Rust', size: 'Large' } },
  { productId: 3, qty: 1, choice: { text: 'Avery Secretname' } },
  { productId: 4, qty: 1, choice: { token: 'privtok-aaaaaaaaaaaaaaaa' } },
];
/** A cart tick saved `ago` hours before NOW, due DELAY_HOURS after. */
function tick(email: string, ago = 4, lines: unknown[] = [{ productId: 1, qty: 2 }, { productId: 2, qty: 1, finish: 'Rust', size: 'Large' }]) {
  const at = new Date(NOW.getTime() - ago * 3_600_000);
  exec(`INSERT INTO checkout_reminders (kind, email, lines, created_at, due_at) VALUES ('cart', '${email}', '${JSON.stringify(lines)}', '${sql(at)}', '${sql(new Date(at.getTime() + cr.DELAY_HOURS * 3_600_000))}')`);
}

describe('the tick at checkout', () => {
  it('switched off: nothing is kept, and the answer is the same', async () => {
    const r = await post({ email: 'robin@example.com', items: CART });
    expect(r.status).toBe(200);
    expect((await json(r)).data).toEqual({ handle: null });
    expect(rows('SELECT * FROM checkout_reminders')).toEqual([]);
  });

  it('switched on: keeps the address and the pieces and options only: no wording, no private listing, nothing else the browser sent', async () => {
    await switchOn();
    const r = await json(await post({ email: ' Robin@Example.com ', items: CART }));
    expect(r.data!.handle).toMatch(/^[0-9a-f]{64}$/);
    const [row] = rows<{ email: string; lines: string; handle_hash: string }>('SELECT email, lines, handle_hash FROM checkout_reminders');
    expect(row.email).toBe('robin@example.com');
    expect(JSON.parse(row.lines)).toEqual([{ productId: 1, qty: 2 }, { productId: 2, qty: 1, finish: 'Rust', size: 'Large' }]);
    expect(row.lines).not.toMatch(/Avery|Secretname|privtok|BROWSER|FREE/);
    // The handle itself is never stored.
    expect(row.handle_hash).not.toBe(r.data!.handle);
  });

  it('the same browser updates its one row (email or cart changed) and unticking deletes it', async () => {
    await switchOn();
    const handle = (await json(await post({ email: 'robin@example.com', items: CART }))).data!.handle;
    await post({ handle, email: 'robin.vale@example.com', items: [{ productId: 1, qty: 1 }] });
    expect(rows('SELECT email, lines FROM checkout_reminders')).toEqual([{ email: 'robin.vale@example.com', lines: '[{"productId":1,"qty":1}]' }]);
    await post({ handle }, 'http://localhost', 'DELETE');
    expect(rows('SELECT * FROM checkout_reminders')).toEqual([]);
  });

  it('refuses quietly: not a plain address, an empty or all-personal cart, a shop that is offline; and another site’s pages can’t post', async () => {
    await switchOn();
    for (const body of [{ email: 'a@b', items: CART }, { email: 'Name <a@example.com>', items: CART }, { email: 'a@example.com', items: [] }, { email: 'a@example.com', items: [CART[2], CART[3]] }]) {
      const r = await post(body);
      expect(r.status, JSON.stringify(body)).toBe(200);
      expect((await json(r)).data).toEqual({ handle: null });
    }
    expect((await post({ email: 'a@example.com', items: CART }, 'https://evil.example')).status).toBe(403);
    exec(`UPDATE shop_settings SET live = 0`);
    expect((await json(await post({ email: 'a@example.com', items: CART }))).data).toEqual({ handle: null });
    expect(rows('SELECT * FROM checkout_reminders')).toEqual([]);
  });
});

describe('a class booking’s tick', () => {
  beforeEach(() => {
    exec(`INSERT INTO classes (id, slug, name, kind, seats, pay, price_cents, visible) VALUES (1, 'wheel', 'Wheel throwing', 'class', 10, 'online', 2500, 1)`);
    exec(`INSERT INTO class_dates (id, class_id, starts_at, ends_at) VALUES (1, 1, datetime('now', '+5 days'), datetime('now', '+5 days', '+2 hours'))`);
  });
  const book = (remind: boolean) =>
    bookRoute(new Request('http://localhost/api/classes/book', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost', 'cf-connecting-ip': `203.0.113.${Math.floor(Math.random() * 250)}` }, body: JSON.stringify({ classId: 1, dateId: 1, seats: 2, name: 'Pat Lee', email: 'Pat@Example.com', remind }) }));

  it('kept with the pending booking only when ticked and switched on', async () => {
    expect((await book(true)).status).toBe(201);
    expect(rows('SELECT * FROM checkout_reminders')).toEqual([]);
    await switchOn();
    await book(false);
    expect(rows('SELECT * FROM checkout_reminders')).toEqual([]);
    expect((await book(true)).status).toBe(201);
    expect(rows('SELECT kind, email, class_id, date_id, seats, lines FROM checkout_reminders')).toEqual([{ kind: 'class', email: 'pat@example.com', class_id: 1, date_id: 1, seats: 2, lines: null }]);
  });
});

describe('what deletes a kept tick', () => {
  beforeEach(async () => {
    await switchOn();
  });
  function order(email: string, status = 'pending_payment') {
    exec(`INSERT INTO customers (name, email) SELECT 'X', '${email}' WHERE NOT EXISTS (SELECT 1 FROM customers WHERE email = '${email}')`);
    exec(`INSERT INTO orders (customer_id, status, total_amount, created_at) VALUES ((SELECT id FROM customers WHERE email = '${email}'), '${status}', 20, datetime('now'))`);
    return Number(rows<{ id: number }>('SELECT max(id) AS id FROM orders')[0].id);
  }

  it('the same address paying deletes it; another buyer paying never does; a cancelled payment keeps it', async () => {
    exec(`INSERT INTO checkout_reminders (kind, email, lines, created_at, due_at) VALUES ('cart', 'robin@example.com', '[{"productId":1,"qty":1}]', datetime('now', '-1 minute'), datetime('now', '+3 hours')), ('cart', 'kai@example.com', '[{"productId":1,"qty":1}]', datetime('now', '-1 minute'), datetime('now', '+3 hours'))`);
    const robins = order('Robin@Example.com');
    expect(await cancelPendingOrder(db(), robins)).toBe(true);
    expect(rows('SELECT email FROM checkout_reminders ORDER BY email')).toEqual([{ email: 'kai@example.com' }, { email: 'robin@example.com' }]);
    await markOrderPaid(db(), order('sam@example.com'));
    expect(rows('SELECT COUNT(*) AS n FROM checkout_reminders')).toEqual([{ n: 2 }]);
    await markOrderPaid(db(), order('robin@example.com'));
    expect(rows('SELECT email FROM checkout_reminders')).toEqual([{ email: 'kai@example.com' }]);
  });

  it('a class booking paid deletes its tick', async () => {
    exec(`INSERT INTO classes (id, slug, name, kind, seats, pay, price_cents, visible) VALUES (1, 'wheel', 'Wheel', 'class', 4, 'online', 2500, 1)`);
    exec(`INSERT INTO bookings (id, class_id, name, email, seats, status, pay, token_hash) VALUES (7, 1, 'Pat', 'pat@example.com', 1, 'pending_payment', 'online', 'h7')`);
    exec(`INSERT INTO checkout_reminders (kind, email, booking_id, class_id, seats, created_at, due_at) VALUES ('class', 'pat@example.com', 7, 1, 1, datetime('now', '-1 minute'), datetime('now', '+3 hours'))`);
    await markBookingPaid(db(), 7);
    expect(rows('SELECT * FROM checkout_reminders')).toEqual([]);
  });

  it('deleting someone’s data deletes it (and still works on a database without 0105)', async () => {
    tick('robin@example.com');
    tick('kai@example.com');
    exec(`INSERT INTO contact_messages (name, email, message) VALUES ('R', 'robin@example.com', 'hi')`);
    await deleteDataByEmail(db(), 'Robin@Example.com');
    expect(rows('SELECT email FROM checkout_reminders')).toEqual([{ email: 'kai@example.com' }]);
    exec('DROP TABLE checkout_reminders');
    exec(`INSERT INTO contact_messages (name, email, message) VALUES ('K', 'kai@example.com', 'hi')`);
    await deleteDataByEmail(db(), 'kai@example.com');
    expect(rows(`SELECT COUNT(*) AS n FROM contact_messages`)).toEqual([{ n: 0 }]);
  });

  it('the daily cleanup deletes a tick 48 hours after it was saved, and send fingerprints after 8 days', async () => {
    expect(CART_KEEP_HOURS).toBe(cr.KEEP_HOURS);
    exec(`INSERT INTO checkout_reminders (kind, email, lines, created_at, due_at) VALUES ('cart', 'old@example.com', '[]', datetime('now', '-49 hours'), datetime('now', '-46 hours')), ('cart', 'new@example.com', '[]', datetime('now', '-47 hours'), datetime('now', '-44 hours'))`);
    exec(`INSERT INTO cart_reminder_sends (email_hash, at) VALUES ('a', datetime('now', '-9 days')), ('b', datetime('now', '-7 days'))`);
    const r = await purgeExpiredData(db());
    expect(r).toMatchObject({ checkoutReminders: 1, cartReminderSends: 1 });
    expect(rows('SELECT email FROM checkout_reminders')).toEqual([{ email: 'new@example.com' }]);
  });
});

describe('the hourly run', () => {
  it('switched off, it reads the switch and nothing else', async () => {
    tick('robin@example.com');
    let statements = 0;
    const counted = { ...db(), prepare: (s: string) => (statements++, db().prepare(s)) } as unknown as D1Database;
    expect(await cr.sendCartReminders(counted, env(), NOW)).toMatchObject({ sent: 0, reason: 'off' });
    expect(statements).toBe(1);
    expect(rows('SELECT COUNT(*) AS n FROM checkout_reminders')).toEqual([{ n: 1 }]);
  });

  it('sends one email when due, with names from the shop, the link back, why it came, the stop link and the postal address; never twice', async () => {
    await switchOn();
    tick('Robin@Example.com', 4, [{ productId: 1, qty: 2 }, { productId: 2, qty: 1, finish: 'Rust', size: 'Large' }]);
    tick('later@example.com', 1);
    expect(await cr.sendCartReminders(db(), env(), NOW)).toEqual({ sent: 1, failed: 0, skipped: 0 });
    expect(sent.map((m) => m.to)).toEqual(['robin@example.com']);
    const m = sent[0];
    expect(m.subject).toBe('You left these in your cart at Test Candle Co');
    expect(m.text).toContain('2 × Lantern');
    expect(m.text).toContain('1 × Vase (Rust, Large)');
    expect(m.text).toMatch(/Back to your cart: https:\/\/testcandles\.example\/cart\/resume\/[A-Za-z0-9_-]+\.[0-9a-f]{32}/);
    expect(m.text).toContain('someone ticked “Email me a reminder if I don’t finish” at checkout on Test Candle Co with this address');
    expect(m.text).toMatch(/One click stops all of these: Don't send me these: https:\/\/testcandles\.example\/cart\/stop\/[0-9a-f]{96}/);
    expect(m.text).toContain('12 Main St, Chico, CA 95926');
    expect(`${m.subject}${m.text}${m.html}`).not.toMatch(/discount|coupon|% off|free/i);
    // Logged under a fingerprint; the tick is gone; a second run sends nothing.
    expect(rows(`SELECT to_email FROM email_log WHERE kind = 'cart_reminder'`)).toEqual([{ to_email: expect.stringMatching(/^fp:[0-9a-f]{64}$/) }]);
    expect(rows(`SELECT email FROM checkout_reminders`)).toEqual([{ email: 'later@example.com' }]);
    sent = [];
    expect(await cr.sendCartReminders(db(), env(), NOW)).toEqual({ sent: 0, failed: 0, skipped: 0 });
  });

  it('nothing personal or private in the email or its link, even if a stored row carried it', async () => {
    await switchOn();
    tick('robin@example.com', 4, [{ productId: 1, qty: 1 }, { productId: 3, qty: 1, text: 'Avery Secretname' }, { productId: 4, qty: 1, token: 'privtok-aaaaaaaaaaaaaaaa' }]);
    await cr.sendCartReminders(db(), env(), NOW);
    expect(sent).toHaveLength(1);
    const link = sent[0].text.match(/cart\/resume\/(\S+)/)![1];
    expect(`${sent[0].text}${sent[0].html}`).not.toMatch(/Avery|Secretname|privtok|Private piece|Name mug/);
    const lines = await cr.readResumeToken(link, NOW);
    expect(lines).toEqual([{ productId: 1, qty: 1, finish: undefined, size: undefined }]);
    expect(Buffer.from(link.split('.')[0], 'base64url').toString()).not.toMatch(/Avery|privtok|"4"|,4,/);
  });

  it('not sent when the same address paid since, or nothing can still be bought; another buyer paying changes nothing', async () => {
    await switchOn();
    exec(`INSERT INTO customers (name, email) VALUES ('R', 'robin@example.com'), ('S', 'sam@example.com')`);
    tick('robin@example.com');
    tick('kai@example.com');
    tick('nothing@example.com', 4, [{ productId: 5, qty: 1 }]);
    exec(`INSERT INTO orders (customer_id, status, total_amount, created_at) VALUES (1, 'pending', 20, '${hoursAgo(2)}'), (2, 'pending', 20, '${hoursAgo(2)}')`);
    expect(await cr.sendCartReminders(db(), env(), NOW)).toEqual({ sent: 1, failed: 0, skipped: 2 });
    expect(sent.map((m) => m.to)).toEqual(['kai@example.com']);
  });

  it('never to a bounced or complained address, nor a mailbox that pressed “Don’t send me these”; those use up no caps', async () => {
    await switchOn();
    await suppress(db(), 'robin@example.com', 'bounced');
    tick('robin@example.com');
    tick('kai@example.com');
    await cr.sendCartReminders(db(), env(), NOW);
    expect(sent.map((m) => m.to)).toEqual(['kai@example.com']);
    // Kai stops them: a later tick from a variant of the same mailbox gets nothing.
    const sig = sent[0].text.match(/cart\/stop\/([0-9a-f]{96})/)![1];
    await StopPage({ params: Promise.resolve({ sig }) });
    expect(rows('SELECT * FROM cart_reminder_optout')).toEqual([]);
    expect((await stopRoute(new Request(`http://localhost/api/cart/stop/${sig}`, { method: 'POST', headers: { origin: 'https://evil.example' } }), { params: Promise.resolve({ sig }) })).status).toBe(403);
    expect((await stopRoute(new Request(`http://localhost/api/cart/stop/${sig}`, { method: 'POST', headers: { origin: 'http://localhost', 'cf-connecting-ip': '203.0.113.9' } }), { params: Promise.resolve({ sig }) })).status).toBe(200);
    sent = [];
    exec(`DELETE FROM cart_reminder_sends`);
    tick('Kai+shop@example.com');
    expect(await cr.sendCartReminders(db(), env(), NOW)).toEqual({ sent: 0, failed: 0, skipped: 1 });
    expect(rows('SELECT COUNT(*) AS n FROM cart_reminder_sends')).toEqual([{ n: 0 }]);
    const flipped = sig.slice(0, -1) + (sig.endsWith('0') ? '1' : '0');
    expect((await stopRoute(new Request(`http://localhost/api/cart/stop/${flipped}`, { method: 'POST', headers: { origin: 'http://localhost', 'cf-connecting-ip': '203.0.113.10' } }), { params: Promise.resolve({ sig: flipped }) })).status).toBe(404);
  });

  it(`one per mailbox a week (variants included), and at most ${cr.HOURLY_CAP} an hour for the site`, async () => {
    await switchOn();
    tick('robin@gmail.com', 5);
    tick('r.obin+x@googlemail.com', 4);
    expect(await cr.sendCartReminders(db(), env(), NOW)).toEqual({ sent: 1, failed: 0, skipped: 1 });
    for (let i = 0; i < cr.HOURLY_CAP; i++) exec(`INSERT INTO cart_reminder_sends (email_hash, at) VALUES ('h${i}', '${hoursAgo(0.5)}')`);
    tick('kai@example.com');
    // No room this hour: nothing is claimed; Kai's tick waits for the next hour.
    expect(await cr.sendCartReminders(db(), env(), NOW)).toMatchObject({ sent: 0, reason: 'caps reached' });
    expect(rows(`SELECT email FROM checkout_reminders`)).toEqual([{ email: 'kai@example.com' }]);
    exec(`DELETE FROM cart_reminder_sends WHERE email_hash LIKE 'h%'`);
    for (let i = 0; i < cr.DAILY_CAP; i++) exec(`INSERT INTO cart_reminder_sends (email_hash, at) VALUES ('d${i}', '${hoursAgo(2 + (i % 20))}')`);
    tick('sam@example.com');
    expect(await cr.sendCartReminders(db(), env(), NOW)).toMatchObject({ sent: 0, reason: 'caps reached' });
  });

  it('fails closed: no postal address, no AUTH_SECRET, no https address: nothing sent and nothing claimed', async () => {
    await switchOn();
    tick('robin@example.com');
    expect(await cr.sendCartReminders(db(), env({ AUTH_SECRET: 'short' }), NOW)).toMatchObject({ sent: 0, reason: expect.stringMatching(/AUTH_SECRET/) });
    expect(await cr.sendCartReminders(db(), env({ NEXT_PUBLIC_SITE_URL: 'http://x.example' }), NOW)).toMatchObject({ sent: 0 });
    await sd.saveSiteDetails(db(), { mailingAddress: '' });
    await sd.loadSiteDetails(db(), true);
    expect(await cr.sendCartReminders(db(), env(), NOW)).toMatchObject({ sent: 0, reason: 'no postal address' });
    expect(sent).toEqual([]);
    expect(rows('SELECT COUNT(*) AS n FROM checkout_reminders')).toEqual([{ n: 1 }]);
  });

  it('the 2-day limit holds even while nothing can be sent: the hourly run purges before its other checks', async () => {
    await switchOn();
    tick('old@example.com', cr.KEEP_HOURS + 1);
    tick('robin@example.com');
    await sd.saveSiteDetails(db(), { mailingAddress: '' });
    await sd.loadSiteDetails(db(), true);
    expect(await cr.sendCartReminders(db(), env({ EMAIL: undefined, AUTH_SECRET: '' }), NOW)).toMatchObject({ sent: 0 });
    expect(rows('SELECT email FROM checkout_reminders')).toEqual([{ email: 'robin@example.com' }]);
  });

  describe('a class', () => {
    // A class's seats are counted against the real clock (lib/classes.ts HOLDING), so these use it too.
    const now = new Date();
    const at = (h: number) => sql(new Date(now.getTime() + h * 3_600_000));
    beforeEach(async () => {
      await switchOn();
      exec(`INSERT INTO classes (id, slug, name, kind, seats, pay, price_cents, visible) VALUES (1, 'wheel', 'Wheel throwing', 'class', 3, 'online', 2500, 1)`);
      exec(`INSERT INTO class_dates (id, class_id, starts_at, ends_at) VALUES (1, 1, '${at(48)}', '${at(50)}'), (2, 1, '${at(-1)}', '${at(1)}'), (3, 1, '${at(72)}', '${at(74)}')`);
      // Pat's booking: pending, its 30-minute hold long gone.
      exec(`INSERT INTO bookings (id, class_id, date_id, name, email, seats, status, pay, token_hash, created_at) VALUES (7, 1, 1, 'Pat', 'pat@example.com', 2, 'pending_payment', 'online', 'h7', '${at(-4)}')`);
    });
    const classTick = (dateId = 1, seats = 2, bookingId = 7) =>
      exec(`INSERT INTO checkout_reminders (kind, email, booking_id, class_id, date_id, seats, created_at, due_at) VALUES ('class', 'pat@example.com', ${bookingId}, 1, ${dateId}, ${seats}, '${at(-4)}', '${at(-1)}')`);

    it('goes at 3 hours if the seats are still free, linking to the class page with the date and seats chosen (it books nothing)', async () => {
      classTick();
      expect(await cr.sendCartReminders(db(), env(), now)).toEqual({ sent: 1, failed: 0, skipped: 0 });
      expect(sent[0].subject).toBe('You didn’t finish booking Wheel throwing');
      expect(sent[0].text).toContain('Finish booking: https://testcandles.example/classes/wheel?date=1&seats=2#book');
      expect(rows(`SELECT status FROM bookings WHERE id = 7`)).toEqual([{ status: 'pending_payment' }]);
    });

    it('not sent when the seats are gone, the date has begun, or the booking was paid', async () => {
      exec(`INSERT INTO bookings (class_id, date_id, name, email, seats, status, pay, token_hash) VALUES (1, 1, 'Other', 'o@example.com', 2, 'booked', 'online', 'h8')`);
      classTick();
      expect(await cr.sendCartReminders(db(), env(), now)).toMatchObject({ sent: 0, skipped: 1 });
      exec(`DELETE FROM bookings WHERE token_hash = 'h8'`);
      classTick(2, 1);
      expect(await cr.sendCartReminders(db(), env(), now)).toMatchObject({ sent: 0, skipped: 1 });
      // Paid: not sent, even with seats to spare (Pat's 2 seats are on date 1; the tick is for date 3, which has 3).
      exec(`UPDATE bookings SET status = 'booked' WHERE id = 7`);
      classTick(3);
      expect(await cr.sendCartReminders(db(), env(), now)).toMatchObject({ sent: 0, skipped: 1 });
      // Another booker paying for the class changes nothing for Pat's tick.
      exec(`UPDATE bookings SET status = 'pending_payment' WHERE id = 7`);
      exec(`INSERT INTO bookings (class_id, date_id, name, email, seats, status, pay, token_hash) VALUES (1, 1, 'Other', 'o2@example.com', 1, 'booked', 'online', 'h9')`);
      classTick(3);
      expect(await cr.sendCartReminders(db(), env(), now)).toMatchObject({ sent: 1 });
    });
  });
});

describe('the link back', () => {
  const key = async () => (await (await import('@/lib/email-suppression')).labelledKey('cart-resume:v1:', SECRET, 'testcandles'))!;
  const resume = (token: unknown, origin = 'http://localhost') =>
    resumeRoute.POST(new Request('http://localhost/api/cart/resume', { method: 'POST', headers: { 'content-type': 'application/json', origin, 'cf-connecting-ip': `198.51.100.${Math.floor(Math.random() * 250)}` }, body: JSON.stringify({ token }) }));

  it('refills the cart priced from the shop now; pieces no longer for sale are left out quietly', async () => {
    const token = await cr.resumeToken(await key(), [{ productId: 1, qty: 2 }, { productId: 2, qty: 1, finish: 'Rust', size: 'Large' }, { productId: 5, qty: 1 }, { productId: 999, qty: 1 }], new Date(Date.now() + 86_400_000));
    const r = await json(await resume(token));
    expect(r.data).toMatchObject({ left: 2, items: [{ productId: 1, slug: 'lantern', name: 'Lantern', price: 40, qty: 2 }, { productId: 2, name: 'Vase', price: 37, qty: 1, optionsLabel: 'Rust, Large', choice: { finish: 'Rust', size: 'Large' } }] });
    expect(r.data!.items).toHaveLength(2);
  });

  it('refuses a link edited in any part, past its expiry, from another site, or too long', async () => {
    const good = await cr.resumeToken(await key(), [{ productId: 1, qty: 1 }], new Date(Date.now() + 86_400_000));
    expect(await cr.readResumeToken(good)).toEqual([{ productId: 1, qty: 1, finish: undefined, size: undefined }]);
    const [p, mac] = good.split('.');
    const edited = Buffer.from(Buffer.from(p, 'base64url').toString().replace('"l":[[1,1', '"l":[[1,9'), 'utf8').toString('base64url');
    const expired = await cr.resumeToken(await key(), [{ productId: 1, qty: 1 }], new Date(Date.now() - 1000));
    const otherSite = await cr.resumeToken((await (await import('@/lib/email-suppression')).labelledKey('cart-resume:v1:', SECRET, 'testdiner'))!, [{ productId: 1, qty: 1 }], new Date(Date.now() + 86_400_000));
    const otherPurpose = await cr.resumeToken((await (await import('@/lib/email-suppression')).labelledKey('cart-stop-link:v1:', SECRET, 'testcandles'))!, [{ productId: 1, qty: 1 }], new Date(Date.now() + 86_400_000));
    for (const bad of [`${edited}.${mac}`, `${p}.${mac.slice(0, -1)}${mac.endsWith('0') ? '1' : '0'}`, expired, otherSite, otherPurpose, `${p}.${mac}x`, 'x'.repeat(cr.MAX_TOKEN + 1), 7, null]) {
      expect(await cr.readResumeToken(bad), String(bad).slice(0, 40)).toBeNull();
      expect((await resume(bad)).status).toBe(404);
    }
    expect((await resume(good, 'https://evil.example')).status).toBe(403);
  });

  it('the options check matches checkout’s priceLine', async () => {
    const pieces = await getPiecesForCheckout(db(), [1, 2, 3]);
    for (const [id, l] of [[1, {}], [2, { finish: 'Rust', size: 'Large' }], [2, { finish: 'Blue', size: 'Large' }], [2, { finish: 'Rust' }], [3, {}]] as const) {
      const piece = pieces.get(id)!.piece;
      const p = priceLine(piece, { finish: (l as { finish?: string }).finish ?? '', size: (l as { size?: string }).size ?? '', text: '' });
      expect(cr.optionsLabel(piece, { productId: id, qty: 1, ...l }), `${id} ${JSON.stringify(l)}`).toBe(p.ok ? p.label : null);
    }
  });
});

describe('migration 0105', () => {
  it('rebuilds service_emails keeping every row and column, and adds the cart_reminder kind', () => {
    sqlite = openMemoryDb();
    migrate(104);
    exec(`INSERT INTO service_emails (kind, enabled, enabled_at, days, subject, heading, body, updated_at) VALUES
      ('review_request', 1, '2000-01-01 00:00:00', 7, 'How was it?', 'Hi', 'Tell us.', '2026-12-12 10:00:00'),
      ('form_autoreply', 0, NULL, 7, NULL, NULL, NULL, '2026-12-12 11:00:00')`);
    const before = rows('SELECT * FROM service_emails ORDER BY kind');
    exec(readFileSync(path.join(process.cwd(), 'migrations', '0105_cart_reminders.sql'), 'utf8'));
    expect(rows('SELECT * FROM service_emails ORDER BY kind')).toEqual(before);
    exec(`INSERT INTO service_emails (kind, enabled) VALUES ('cart_reminder', 1)`);
    expect(() => exec(`INSERT INTO service_emails (kind) VALUES ('nope')`)).toThrow();
  });
});

describe('the privacy policy and the showcase', () => {
  async function policyText() {
    const { loadPrivacyData, PrivacyBody } = await import('@/components/policies/PrivacyBody');
    const { getSitePolicy } = await import('@/lib/privacy-policy');
    const { renderToStaticMarkup } = await import('react-dom/server');
    return renderToStaticMarkup(PrivacyBody(await loadPrivacyData(db(), await getSitePolicy(db()), null))).replace(/<[^>]+>/g, '');
  }
  it('says what is kept from the tick, and for how long, only while it is on', async () => {
    expect(await policyText()).not.toMatch(/Email me a reminder/);
    await switchOn();
    const t = await policyText();
    expect(t.replace(/\s+/g, ' ')).toContain('from the moment you tick it, your email and the pieces and options in your cart, never your name, address, card or any wording you typed for a piece');
    expect(t.replace(/\s+/g, ' ')).toContain('deleted when that email goes, when you pay, when you untick the box, or after 2 days');
    expect(t.replace(/\s+/g, ' ')).toContain('never leaves your device until you check out or tick “Email me a reminder if I don’t finish”');
  });
  it('serves none of the new pages or routes', () => {
    for (const p of ['/api/checkout/remind', '/api/cart/resume', `/cart/resume/x.${'a'.repeat(32)}`, `/cart/stop/${'a'.repeat(96)}`, `/api/cart/stop/${'a'.repeat(96)}`]) expect(showcaseAllows(p)).toBe(false);
  });
});

describe('review round 1', () => {
  it('a Worker without the hourly trigger can’t switch it on, offers no box and keeps no tick', async () => {
    delete process.env.CART_REMINDERS_CRON;
    const adminRoute = await import('@/app/api/admin/service-emails/route');
    const text = JSON.stringify({ kind: 'cart_reminder', enabled: true });
    const put = () => adminRoute.PUT(new Request('http://localhost/api/admin/service-emails', { method: 'PUT', headers: { 'content-type': 'application/json', origin: 'http://localhost', 'content-length': String(text.length) }, body: text }));
    session = { user: { id: '1', role: 'admin' } };
    try {
      const refused = await put();
      expect(refused.status).toBe(409);
      expect((await json(refused)).error).toMatch(/hourly job/);
      expect(rows(`SELECT * FROM service_emails WHERE kind = 'cart_reminder'`)).toEqual([]);
      // Where the trigger is, the same request switches it on.
      process.env.CART_REMINDERS_CRON = '1';
      expect((await put()).status).toBe(200);
      delete process.env.CART_REMINDERS_CRON;
    } finally {
      session = null;
    }
    // Even if the switch were on (an older row), nothing is kept or offered here.
    await se.saveServiceEmail(db(), { kind: 'cart_reminder', enabled: true });
    expect(await cr.remindersOffered(db())).toBe(false);
    expect((await json(await post({ email: 'robin@example.com', items: CART }))).data).toEqual({ handle: null });
    expect(await cr.saveClassTick(db(), { bookingId: 1, classId: 1, dateId: 1, seats: 1, email: 'pat@example.com' })).toBe(false);
    expect(rows('SELECT * FROM checkout_reminders')).toEqual([]);
    process.env.CART_REMINDERS_CRON = '1';
    expect(await cr.remindersOffered(db())).toBe(true);
  });

  it('switching it off deletes every waiting tick (none is sent if it is switched back on)', async () => {
    await switchOn();
    tick('robin@example.com');
    await switchOn(false);
    expect(rows('SELECT * FROM checkout_reminders')).toEqual([]);
    await switchOn();
    expect(await cr.sendCartReminders(db(), env(), NOW)).toEqual({ sent: 0, failed: 0, skipped: 0 });
  });

  it('every hourly run purges ticks older than 48 hours, not only the daily cleanup (even when it can send nothing)', async () => {
    await switchOn();
    tick('old@example.com', cr.KEEP_HOURS + 0.5);
    tick('new@example.com', 1);
    // The hour's cap is used up, so nothing is claimed: only the purge can remove the old tick.
    for (let i = 0; i < cr.HOURLY_CAP; i++) exec(`INSERT INTO cart_reminder_sends (email_hash, at) VALUES ('h${i}', '${hoursAgo(0.5)}')`);
    expect(await cr.sendCartReminders(db(), env(), NOW)).toMatchObject({ reason: 'caps reached' });
    expect(rows('SELECT email FROM checkout_reminders')).toEqual([{ email: 'new@example.com' }]);
  });

  it('claims only what the caps leave: the rest wait for the next hour instead of being dropped', async () => {
    await switchOn();
    for (let i = 0; i < cr.HOURLY_CAP - 2; i++) exec(`INSERT INTO cart_reminder_sends (email_hash, at) VALUES ('h${i}', '${hoursAgo(0.5)}')`);
    for (const e of ['a@example.com', 'b@example.com', 'c@example.com', 'd@example.com']) tick(e);
    expect(await cr.sendCartReminders(db(), env(), NOW)).toEqual({ sent: 2, failed: 0, skipped: 0 });
    expect(rows('SELECT COUNT(*) AS n FROM checkout_reminders')).toEqual([{ n: 2 }]);
    expect(await cr.sendCartReminders(db(), env(), NOW)).toMatchObject({ sent: 0, reason: 'caps reached' });
    expect(rows('SELECT COUNT(*) AS n FROM checkout_reminders')).toEqual([{ n: 2 }]);
  });

  it(`keeps at most ${60} new ticks an hour for the site`, async () => {
    await switchOn();
    for (let i = 0; i < cr.NEW_PER_HOUR; i++) exec(`INSERT INTO checkout_reminders (kind, email, lines, created_at, due_at) VALUES ('cart', 'x${i}@example.com', '[]', datetime('now', '-10 minutes'), datetime('now', '+3 hours'))`);
    expect(await cr.saveCartTick(db(), { email: 'late@example.com', items: CART })).toEqual({ handle: null });
    exec(`UPDATE checkout_reminders SET created_at = datetime('now', '-2 hours')`);
    expect((await cr.saveCartTick(db(), { email: 'late@example.com', items: CART })).handle).toMatch(/^[0-9a-f]{64}$/);
  });

  it('the box and the link back have their own rate bucket: typing never uses up Pay’s, and unticking never waits on typing', async () => {
    const { RATE_POLICIES } = await import('@/lib/rate-policies');
    const { limitByIp } = await import('@/lib/rate-limit');
    expect(RATE_POLICIES.cartRemind.limit).toBeGreaterThan(RATE_POLICIES.checkout.limit);
    await switchOn();
    const ip = '203.0.113.77';
    const req = (method: 'POST' | 'DELETE', b: object) => {
      const text = JSON.stringify(b);
      return remindRoute[method](new Request('http://localhost/api/checkout/remind', { method, headers: { 'content-type': 'application/json', origin: 'http://localhost', 'content-length': String(text.length), 'cf-connecting-ip': ip }, body: text }));
    };
    const first = await json(await req('POST', { email: 'robin@example.com', items: CART }));
    const handle = first.data!.handle!;
    expect(handle).toMatch(/^[0-9a-f]{64}$/);
    for (let i = 1; i < RATE_POLICIES.cartRemind.limit; i++) expect((await req('POST', { handle, email: 'robin@example.com', items: CART })).status).toBe(200);
    expect((await req('POST', { handle, email: 'robin@example.com', items: CART })).status).toBe(429);
    expect(await limitByIp(new Request('http://localhost/api/checkout/session', { method: 'POST', headers: { 'cf-connecting-ip': ip } }), 'checkout')).toBeNull();
    expect((await req('DELETE', { handle })).status).toBe(200);
    expect(rows('SELECT COUNT(*) AS n FROM checkout_reminders')).toEqual([{ n: 0 }]);
  });

  it('a tick with no handle (the only kind that makes a row) has a smaller bucket than the site’s hour', async () => {
    const { RATE_POLICIES } = await import('@/lib/rate-policies');
    expect(RATE_POLICIES.cartRemindNew.limit).toBeLessThan(cr.NEW_PER_HOUR);
    await switchOn();
    const ip = '203.0.113.78';
    const fresh = (i: number) => {
      const text = JSON.stringify({ email: `buyer${i}@example.com`, items: CART });
      return remindRoute.POST(new Request('http://localhost/api/checkout/remind', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost', 'content-length': String(text.length), 'cf-connecting-ip': ip }, body: text }));
    };
    for (let i = 0; i < RATE_POLICIES.cartRemindNew.limit; i++) expect((await fresh(i)).status).toBe(200);
    expect((await fresh(99)).status).toBe(429);
    expect(rows('SELECT COUNT(*) AS n FROM checkout_reminders')).toEqual([{ n: RATE_POLICIES.cartRemindNew.limit }]);
  });

  it('pay, then a new checkout in the same tab: the old handle is stale and makes no row', async () => {
    await switchOn();
    const { data } = await json(await post({ email: 'robin@example.com', items: CART }));
    const handle = data!.handle!;
    expect(rows('SELECT COUNT(*) AS n FROM checkout_reminders')).toEqual([{ n: 1 }]);
    exec(`INSERT INTO customers (name, email) VALUES ('Robin', 'robin@example.com')`);
    exec(`INSERT INTO orders (customer_id, status, total_amount, created_at) VALUES ((SELECT id FROM customers WHERE email = 'robin@example.com'), 'pending_payment', 20, datetime('now'))`);
    await markOrderPaid(db(), Number(rows<{ id: number }>('SELECT max(id) AS id FROM orders')[0].id));
    expect(rows('SELECT COUNT(*) AS n FROM checkout_reminders')).toEqual([{ n: 0 }]);
    // The box's start check says it is gone, and a save with it is refused.
    expect((await json(await post({ handle, check: true }))).data).toEqual({ handle: null, stale: true });
    expect((await json(await post({ handle, email: 'robin@example.com', items: CART }))).data).toEqual({ handle: null, stale: true });
    expect(rows('SELECT COUNT(*) AS n FROM checkout_reminders')).toEqual([{ n: 0 }]);
    // A fresh tick (no handle) still works.
    expect((await json(await post({ email: 'robin@example.com', items: CART }))).data!.handle).toMatch(/^[0-9a-f]{64}$/);
  });

  it('the start check answers only for a saved reminder; an untick that fails says so (500) instead of pretending', async () => {
    await switchOn();
    const { data } = await json(await post({ email: 'robin@example.com', items: CART }));
    const handle = data!.handle!;
    expect((await json(await post({ handle, check: true }))).data).toEqual({ handle });
    expect((await json(await post({ handle: 'nope', check: true }))).data).toEqual({ handle: null, stale: true });
    exec('DROP TABLE checkout_reminders');
    const failed = await post({ handle }, 'http://localhost', 'DELETE');
    expect(failed.status).toBe(500);
    expect((await post({ handle, check: true })).status).toBe(503);
  });

  it('the reminder’s link back and stop link never land in the page stats; the cart page still does', async () => {
    const { countableRequest } = await import('@/lib/page-views');
    const get = (p: string) => countableRequest(new Request(`https://testcandles.example${p}`, { headers: { 'user-agent': 'Mozilla/5.0', accept: 'text/html' } }));
    expect(get('/cart/resume/abc.0123')).toBeNull();
    expect(get(`/cart/stop/${'a'.repeat(96)}`)).toBeNull();
    expect(get('/review/tok-aaaaaaaaaaaaaaaa/stop')).toBeNull();
    expect(get(`/contact/stop/${'a'.repeat(96)}`)).toBeNull();
    expect(get('/cart')).toBe('/cart');
  });
});

describe('the box keeps in step with what is saved (lib/cart-tick-sync.ts)', () => {
  /** A fake server and sessionStorage; `hold` makes the next POST wait until released. */
  function fake(stored: string | null = null) {
    const calls: { method: string; body: Record<string, unknown> }[] = [];
    let handle = stored;
    let n = 0;
    let release: (() => void) | null = null;
    const io = {
      read: () => handle,
      write: (h: string | null) => void (handle = h),
      send: async (method: 'POST' | 'DELETE', body: object): Promise<TickSent> => {
        calls.push({ method, body: body as Record<string, unknown> });
        if (method === 'POST' && hold) await new Promise<void>((r) => (release = r));
        const b = body as { handle?: string | null; check?: boolean };
        if (method === 'DELETE') {
          if (deleteFails > 0) {
            deleteFails--;
            return { ok: false, handle: null };
          }
          saved.delete(b.handle!);
          return { ok: true, handle: null };
        }
        if (b.handle && !saved.has(b.handle)) return { ok: true, handle: null, stale: true };
        if (b.check) return { ok: true, handle: b.handle! };
        const h = b.handle ?? `h${++n}`;
        saved.add(h);
        return { ok: true, handle: h };
      },
    };
    let hold = false;
    let deleteFails = 0;
    /** The handles the fake server still has a row for. */
    const saved = new Set<string>(stored ? [stored] : []);
    return { io, calls, saved, get handle() { return handle; }, holdNext: () => void (hold = true), release: () => { hold = false; release?.(); }, failDeletes: (n: number) => void (deleteFails = n) };
  }
  const body = { email: 'robin@example.com', items: [{ productId: 1, qty: 1 }] };

  it('after a reload it ticks once the server says the reminder is still saved, so it can be unticked', async () => {
    const f = fake('h-saved');
    const s = new TickSync(f.io);
    const seen: boolean[] = [];
    s.listen((t) => seen.push(t));
    expect(s.ticked).toBe(false);
    await s.start();
    expect(s.ticked).toBe(true);
    expect(seen).toEqual([true]);
    await s.untick();
    expect(f.calls).toEqual([{ method: 'POST', body: { handle: 'h-saved', check: true } }, { method: 'DELETE', body: { handle: 'h-saved' } }]);
    expect(f.handle).toBeNull();
    const none = fake();
    const t = new TickSync(none.io);
    await t.start();
    expect(t.ticked).toBe(false);
    expect(none.calls).toEqual([]);
  });

  it('a handle whose reminder is gone (paid, sent) is forgotten and never ticks the box', async () => {
    const f = fake('h-paid');
    f.saved.clear();
    const s = new TickSync(f.io);
    const seen: boolean[] = [];
    s.listen((t) => seen.push(t));
    await s.start();
    expect(s.ticked).toBe(false);
    expect(seen).toEqual([]);
    expect(f.handle).toBeNull();
    // A fresh tick then saves with no handle: a new row, made by this tick.
    s.tick();
    await s.save(body);
    expect(f.calls.at(-1)).toEqual({ method: 'POST', body: { ...body, handle: null } });
    expect(f.handle).toBe('h1');
  });

  it('the buyer’s own click wins over a start check still on its way', async () => {
    const f = fake('h-saved');
    f.holdNext();
    const s = new TickSync(f.io);
    const starting = s.start();
    await vi.waitFor(() => expect(f.calls).toHaveLength(1));
    const unticking = s.untick();
    f.release();
    await starting;
    await unticking;
    expect(s.ticked).toBe(false);
    expect(f.saved.size).toBe(0);
  });

  it('a save answered "stale" forgets the handle and unticks the box: it never makes a new row', async () => {
    const f = fake('h-old');
    const s = new TickSync(f.io);
    await s.start();
    expect(s.ticked).toBe(true);
    const seen: [boolean, string | undefined][] = [];
    s.listen((t, why) => seen.push([t, why]));
    f.saved.clear(); // its reminder was sent, or paid in another tab
    await s.save(body);
    expect(s.ticked).toBe(false);
    expect(seen).toEqual([[false, 'gone']]);
    expect(f.handle).toBeNull();
    expect(f.saved.size).toBe(0);
    await s.save(body);
    expect(f.calls.filter((c) => c.method === 'POST')).toHaveLength(2);
  });

  it('an untick whose delete fails twice keeps the handle and shows the box ticked; one retry that works unticks', async () => {
    const f = fake('h-saved');
    const s = new TickSync(f.io);
    await s.start();
    const seen: [boolean, string | undefined][] = [];
    s.listen((t, why) => seen.push([t, why]));
    f.failDeletes(2);
    await s.untick();
    expect(f.calls.filter((c) => c.method === 'DELETE')).toHaveLength(2);
    expect(s.ticked).toBe(true);
    expect(seen).toEqual([[true, 'not-removed']]);
    expect(f.handle).toBe('h-saved');
    expect(f.saved.has('h-saved')).toBe(true);
    f.failDeletes(1);
    await s.untick();
    expect(f.calls.filter((c) => c.method === 'DELETE')).toHaveLength(4);
    expect(s.ticked).toBe(false);
    expect(f.handle).toBeNull();
    expect(f.saved.size).toBe(0);
  });

  it('unticked while a save is on its way: the save it made is deleted, and no handle is kept', async () => {
    const f = fake();
    const s = new TickSync(f.io);
    s.tick();
    f.holdNext();
    const saving = s.save(body);
    // The save is on its way (its POST sent, no answer yet) when the box is unticked.
    await vi.waitFor(() => expect(f.calls).toHaveLength(1));
    const unticking = s.untick();
    f.release();
    await saving;
    await unticking;
    expect(f.calls.map((c) => c.method)).toEqual(['POST', 'DELETE']);
    expect(f.calls[1].body).toEqual({ handle: 'h1' });
    expect(f.handle).toBeNull();
  });

  it('unticked during a save whose deletes then fail: it stays ticked with its handle, and never saves a new row', async () => {
    const f = fake();
    const s = new TickSync(f.io);
    const seen: [boolean, string | undefined][] = [];
    s.listen((t, why) => seen.push([t, why]));
    s.tick();
    f.holdNext();
    const saving = s.save(body);
    await vi.waitFor(() => expect(f.calls).toHaveLength(1));
    const unticking = s.untick();
    f.failDeletes(2);
    f.release();
    await saving;
    await unticking;
    // One remove (its two tries), nothing after: no second remove clearing the handle behind the re-ticked box.
    expect(f.calls.map((c) => [c.method, c.body.handle ?? null])).toEqual([['POST', null], ['DELETE', 'h1'], ['DELETE', 'h1']]);
    expect(s.ticked).toBe(true);
    expect(seen).toEqual([[true, 'not-removed']]);
    expect(f.handle).toBe('h1');
    // The box saves again with the handle it holds: its own row, never a new one.
    await s.save(body);
    expect(f.calls.filter((c) => c.method === 'POST').map((c) => c.body.handle ?? null)).toEqual([null, 'h1']);
    expect(f.saved).toEqual(new Set(['h1']));
  });

  it('a second save waits for the first and reuses its handle: never a second row', async () => {
    const f = fake();
    const s = new TickSync(f.io);
    s.tick();
    f.holdNext();
    const one = s.save(body);
    const two = s.save({ ...body, email: 'robin.vale@example.com' });
    await vi.waitFor(() => expect(f.calls).toHaveLength(1));
    f.release();
    await one;
    await two;
    expect(f.calls.map((c) => [c.method, c.body.handle])).toEqual([['POST', null], ['POST', 'h1']]);
    expect(f.handle).toBe('h1');
  });
});
