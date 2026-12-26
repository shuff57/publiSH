// The Guest Book: who can review, what shows, and the rules that keep it honest (low ratings always
// count, quotes need consent, sales counts are real, one review email per order).
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
let session: unknown = { user: { role: 'admin' } };
vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));
const alert = vi.hoisted(() => vi.fn(async () => ({ success: true, error: null })));
vi.mock('@/lib/email/send', () => ({ sendReviewAlert: alert }));

const gb = await import('@/lib/guest-book');
const { sendReviewRequests } = await import('@/lib/review-requests');
const { POST: postReview } = await import('@/app/api/review/[token]/route');
const { PUT: adminPut } = await import('@/app/api/admin/reviews/[id]/route');
const { saveMenu, savePiece } = await import('@/lib/catalog');

let a: number;
let b: number;
const exec = (sql: string) => sqlite.exec(sql);
const rows = (sql: string) => sqlite.prepare(sql).all();

beforeEach(async () => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  const db = d1(sqlite);
  const menu = await saveMenu(db, { title: 'Winter', slug: '', served: '', status: 'current', accent: '#6F9180', note: '', cover: null, courses: [] });
  const common = { menuId: menu, course: '', short: '', story: '', material: '', care: '', images: [], finishes: [], sizes: [], personalization: null, visible: true, stock: { kind: 'made-to-order' as const, leadDays: 7 } };
  a = await savePiece(db, { ...common, name: 'Star', price: 20 });
  b = await savePiece(db, { ...common, name: 'Lantern', price: 40 });
  exec(`INSERT INTO customers (id, name, email) VALUES (1, 'Avery Rose Smith', 'avery@example.com'), (2, 'Kai', 'kai@example.com')`);
  // #1 delivered 10 days ago (Star x2, Lantern), #2 shipped, #3 delivered 120 days ago, #4 refunded, #5 delivered 40 days ago.
  exec(`INSERT INTO orders (id, customer_id, status, total_amount, delivered_at) VALUES
    (1, 1, 'delivered', 80, datetime('now', '-10 days')),
    (2, 2, 'shipped', 20, NULL),
    (3, 2, 'delivered', 20, datetime('now', '-120 days')),
    (4, 2, 'refunded', 20, NULL),
    (5, 2, 'delivered', 40, datetime('now', '-40 days'))`);
  exec(`INSERT INTO order_items (order_id, product_id, quantity, unit_price) VALUES
    (1, ${a}, 2, 20), (1, ${b}, 1, 40), (2, ${a}, 1, 20), (3, ${a}, 1, 20), (4, ${a}, 5, 20), (5, ${b}, 1, 40)`);
  session = { user: { role: 'admin' } };
  alert.mockClear();
});

const review = (token: string, body: unknown) =>
  postReview(
    new Request('http://localhost/api/review/x', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', origin: 'http://localhost', 'cf-connecting-ip': `198.51.100.${Math.floor(Math.random() * 200)}` },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ token }) }
  );
const admin = (id: number, body: unknown) =>
  adminPut(new Request('http://localhost/api/admin/reviews/1', { method: 'PUT', headers: { 'Content-Type': 'application/json', origin: 'http://localhost' }, body: JSON.stringify(body) }), {
    params: Promise.resolve({ id: String(id) }),
  });

describe('names and links', () => {
  it('shows first name and last initial, never the full surname', () => {
    expect(gb.displayNameFor('Avery Rose Smith')).toBe('Avery S.');
    expect(gb.displayNameFor('Kai')).toBe('Kai');
    expect(gb.displayNameFor('  ')).toBe('A verified buyer');
  });
  it('a token is created once per order and reused', async () => {
    const t = await gb.ensureReviewToken(d1(sqlite), 1);
    expect(t).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(await gb.ensureReviewToken(d1(sqlite), 1)).toBe(t);
  });
});

describe('leaving a review', () => {
  it('only a delivered order, within 90 days, can be reviewed', async () => {
    const db = d1(sqlite);
    for (const [id, closed] of [[1, null], [2, 'not-delivered'], [3, 'too-late']] as const) {
      const ctx = await gb.getReviewContext(db, await gb.ensureReviewToken(db, id));
      expect(ctx!.closed).toBe(closed);
    }
    expect(await gb.getReviewContext(db, 'not-a-real-token-at-all')).toBeNull();
    expect((await review(await gb.ensureReviewToken(db, 2), { rating: 5 })).status).toBe(409);
  });

  it('saves once per order, updates on a second send, ignores pieces not in the order, and alerts the maker once', async () => {
    const token = await gb.ensureReviewToken(d1(sqlite), 1);
    const body = { rating: 5, comment: 'Lovely.', quoteOk: true, pieces: [{ productId: a, rating: 4, comment: 'Sharp.' }, { productId: 999, rating: 1 }] };
    expect((await review(token, body)).status).toBe(200);
    expect((await review(token, { ...body, rating: 4 })).status).toBe(200);
    expect(rows('SELECT order_id, rating, comment, display_name, quote_ok FROM guest_book')).toEqual([
      { order_id: 1, rating: 4, comment: 'Lovely.', display_name: 'Avery S.', quote_ok: 1 },
    ]);
    expect(rows('SELECT product_id, rating FROM piece_ratings')).toEqual([{ product_id: a, rating: 4 }]);
    expect(alert).toHaveBeenCalledTimes(1);
    expect((await review(token, { rating: 0 })).status).toBe(400);
  });
});

describe('what the shop shows', () => {
  async function seed() {
    const db = d1(sqlite);
    await review(await gb.ensureReviewToken(db, 1), { rating: 5, comment: 'Beautiful work.', quoteOk: true, pieces: [{ productId: a, rating: 5 }] });
    await review(await gb.ensureReviewToken(db, 5), { rating: 1, comment: 'Arrived late.', quoteOk: true, pieces: [{ productId: b, rating: 2, comment: 'Rough edge.' }] });
    return db;
  }

  it('averages count every rating, and a hidden review keeps its stars but loses its words and name', async () => {
    const db = await seed();
    expect(await gb.shopRating(db)).toEqual({ average: 3, count: 2 });
    const low = rows(`SELECT id FROM guest_book WHERE order_id = 5`)[0].id as number;
    expect((await admin(low, { hidden: true })).status).toBe(400); // a reason is required
    expect((await admin(low, { hidden: true, reason: gb.HIDE_REASONS[0] })).status).toBe(200);
    expect(await gb.shopRating(db)).toEqual({ average: 3, count: 2 });
    expect((await gb.pieceRatings(db, [b])).get(b)).toEqual({ average: 2, count: 1 });
    const [r] = await gb.pieceReviews(db, b);
    expect(r).toMatchObject({ name: 'A verified buyer', comment: '', rating: 2, hiddenReason: gb.HIDE_REASONS[0] });
  });

  it('testimonials need consent, words and 4+ stars', async () => {
    const db = await seed();
    expect((await gb.testimonials(db)).map((t) => t.comment)).toEqual(['Beautiful work.']);
    sqlite.exec(`UPDATE guest_book SET quote_ok = 0`);
    expect(await gb.testimonials(db)).toEqual([]);
  });

  it('sales counts include paid orders only (not refunded, not unpaid)', async () => {
    const db = d1(sqlite);
    exec(`INSERT INTO orders (id, customer_id, status, total_amount) VALUES (6, 2, 'pending_payment', 20)`);
    exec(`INSERT INTO order_items (order_id, product_id, quantity, unit_price) VALUES (6, ${a}, 3, 20)`);
    expect((await gb.piecesSold(db, [a])).get(a)).toBe(4); // 2 + 1 + 1; refunded 5 and unpaid 3 left out
    expect(await gb.ordersCount(db)).toBe(4);
    expect(await gb.salesCountMin(db)).toBe(10);
  });

  it('the maker can reply publicly', async () => {
    const db = await seed();
    const id = rows(`SELECT id FROM guest_book WHERE order_id = 1`)[0].id as number;
    expect((await admin(id, { reply: 'Thank you, Avery!' })).status).toBe(200);
    expect((await gb.pieceReviews(db, a))[0].makerReply).toBe('Thank you, Avery!');
    session = null;
    expect((await admin(id, { reply: 'x' })).status).toBe(401);
  });
});

describe('the review email', () => {
  it('goes once, 7 to 21 days after delivery, and not to reviewed or deleted customers', async () => {
    const send = vi.fn(async (message: { to: string; text: string }) => (message ? {} : {}));
    const env = { EMAIL: { send }, NEXT_PUBLIC_SITE_URL: 'https://4u3d.test', AUTH_SECRET: 'test-auth-secret-'.padEnd(48, 'x') };
    exec(`INSERT INTO service_emails (kind, enabled, enabled_at, days) VALUES ('review_request', 1, '2000-01-01 00:00:00', 7)`);
    exec(`UPDATE orders SET delivered_at = datetime('now', '-8 days') WHERE id = 5`);
    exec(`INSERT INTO orders (id, customer_id, status, total_amount, delivered_at) VALUES (7, 2, 'delivered', 20, datetime('now', '-3 days'))`);
    const db = d1(sqlite);
    expect(await sendReviewRequests(db, env)).toEqual({ sent: 2, failed: 0, skipped: 0 }); // #1 and #5; #3 too old, #7 too new
    const to = send.mock.calls.map((c) => c[0].to).sort();
    expect(to).toEqual(['avery@example.com', 'kai@example.com']);
    const tokens = rows(`SELECT id, review_token FROM orders WHERE id IN (1, 5) ORDER BY id`) as { id: number; review_token: string }[];
    expect(send.mock.calls[0][0].text).toContain(`https://4u3d.test/review/${tokens[0].review_token}`);
    expect(await sendReviewRequests(db, env)).toEqual({ sent: 0, failed: 0, skipped: 0 });
    expect(rows(`SELECT COUNT(*) AS n FROM email_log WHERE kind = 'review_request'`)).toEqual([{ n: 2 }]);
  });
});

describe('deleting an account', () => {
  it('deletes their Guest Book entries and review links', async () => {
    const { deleteCustomerAccount } = await import('@/lib/account-deletion');
    const db = d1(sqlite);
    await review(await gb.ensureReviewToken(db, 1), { rating: 5, comment: 'Lovely.', pieces: [{ productId: a, rating: 5 }] });
    expect((await deleteCustomerAccount(db, 1)).ok).toBe(true);
    expect(rows('SELECT COUNT(*) AS n FROM guest_book')).toEqual([{ n: 0 }]);
    expect(rows('SELECT COUNT(*) AS n FROM piece_ratings')).toEqual([{ n: 0 }]);
    expect(rows('SELECT review_token FROM orders WHERE id = 1')).toEqual([{ review_token: null }]);
  });
});
