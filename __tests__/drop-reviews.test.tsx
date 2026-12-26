// Product reviews on a drop shop (lib/reviews.ts, app/api/reviews/**): only a site with storefront 'drop' has them.
// Made-up shops only.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1, openMemoryDb, type DatabaseSync } from './helpers/sqlite-d1';
import './helpers/test-sites';

let sqlite: DatabaseSync;
let session: unknown;
const alert = vi.fn();

vi.mock('@/lib/db', async (orig) => ({ ...(await orig<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));
vi.mock('@/lib/email/send', () => ({ sendReviewReportAlert: (...a: unknown[]) => alert(...a) }));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => {} }),
  notFound: () => { throw new Error('NOT_FOUND'); },
  redirect: (to: string) => { throw new Error(`REDIRECT ${to}`); },
}));

const { SITES } = await import('@/lib/sites');
const { setSiteKey } = await import('@/lib/site');
(SITES as Record<string, unknown>).testdrop = {
  ...(SITES as Record<string, object>).testcandles,
  key: 'testdrop',
  name: 'Test Thread Club',
  orderBy: undefined,
  classes: false,
  storefront: 'drop',
};

const list = await import('@/app/api/reviews/[productId]/route');
const one = await import('@/app/api/reviews/[productId]/[reviewId]/route');
const votes = await import('@/app/api/reviews/[productId]/[reviewId]/vote/route');
const reports = await import('@/app/api/reviews/[productId]/[reviewId]/report/route');
const replies = await import('@/app/api/reviews/[productId]/[reviewId]/replies/route');
const reply = await import('@/app/api/reviews/[productId]/[reviewId]/replies/[replyId]/route');
const hide = await import('@/app/api/admin/product-reviews/[id]/hide/route');
const dismiss = await import('@/app/api/admin/product-reviews/[id]/dismiss/route');
const { loadModeration, reviewerName } = await import('@/lib/reviews');
const { deleteCustomerAccount } = await import('@/lib/account-deletion');
const { ReviewList } = await import('@/components/storefront/drop/Reviews');
const { default: AccountReviews } = await import('@/app/account/reviews/[productId]/page');
const { default: AdminReviews } = await import('@/app/(admin)/admin/reviews/page');
const { ShopTerms } = await import('@/components/policies/TermsBody');
const { PrivacyBody, loadPrivacyData } = await import('@/components/policies/PrivacyBody');
const { routeHost } = await import('@/lib/site-domain');
const { getSitePolicy } = await import('@/lib/privacy-policy');

type Json = { success: boolean; error?: string; data?: import('@/lib/reviews').ProductReviewSummary };
const json = async (r: Response) => (await r.json()) as Json;
const rows = (sql: string) => sqlite.prepare(sql).all();

const req = (body?: unknown, method = 'POST', headers: Record<string, string> = { 'sec-fetch-site': 'same-origin' }) =>
  new Request('http://shop.test/api', { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
const at = <T extends Record<string, string>>(p: T) => ({ params: Promise.resolve(p) });
const onProduct = () => at({ productId: '900' });
const onReview = () => at({ productId: '900', reviewId: '1' });
const onReply = () => at({ productId: '900', reviewId: '1', replyId: '7' });
const adminCtx = () => at({ id: '1' });

const ann = { user: { id: '1', role: 'customer', customerId: 1 } };
const bob = { user: { id: '2', role: 'customer', customerId: 2 } };
const cat = { user: { id: '3', role: 'customer', customerId: 3 } };
const admin = { user: { id: '1', role: 'admin' } };

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  sqlite.exec(`
    INSERT INTO customers (id, name, email, password_hash, salt) VALUES
      (1, 'Ann Marie Lee', 'ann@x.test', 'h', 's'), (2, 'bob@x.test', 'bob@x.test', 'h', 's'), (3, '', 'cat@x.test', 'h', 's');
    INSERT INTO products (id, slug, name, price, stock_qty) VALUES (900, 'p900', 'Tee', 10, 5);
    INSERT INTO product_reviews (id, product_id, customer_id, rating, body) VALUES (1, 900, 1, 5, 'great');
    INSERT INTO review_replies (id, review_id, customer_id, body) VALUES (7, 1, 1, 'still great');
  `);
  setSiteKey('testdrop');
  session = bob;
  alert.mockReset();
  alert.mockResolvedValue({ success: true });
});
afterEach(() => setSiteKey(undefined));

/** Every handler, with something it would accept on a drop shop. */
const calls: [string, () => Promise<Response>, unknown][] = [
  ['list', () => list.GET(req(undefined, 'GET'), onProduct()), null],
  ['create', () => list.POST(req({ rating: 4, body: 'ok' }), onProduct()), bob],
  ['edit', () => one.PATCH(req({ body: 'x' }, 'PATCH'), onReview()), ann],
  ['delete', () => one.DELETE(req(undefined, 'DELETE'), onReview()), ann],
  ['vote', () => votes.POST(req({ value: 1 }), onReview()), bob],
  ['report', () => reports.POST(req({ reason: 'spam' }), onReview()), bob],
  ['reply', () => replies.POST(req({ body: 'thanks' }), onReview()), admin],
  ['edit reply', () => reply.PATCH(req({ body: 'x' }, 'PATCH'), onReply()), ann],
  ['delete reply', () => reply.DELETE(req(undefined, 'DELETE'), onReply()), ann],
  ['hide', () => hide.POST(req({ hidden: true }), adminCtx()), admin],
  ['dismiss', () => dismiss.POST(req({}), adminCtx()), admin],
];

describe('only a drop shop has product reviews', () => {
  const snapshot = () => JSON.stringify(['product_reviews', 'review_replies', 'review_votes', 'review_reports'].map((t) => rows(`SELECT * FROM ${t}`)));

  it.each(['4u3d', 'testcandles', 'showcase'])('%s: every new route answers 404 and writes nothing', async (key) => {
    setSiteKey(key);
    const before = snapshot();
    for (const [name, call, who] of calls) {
      session = who;
      expect((await call()).status, name).toBe(404);
    }
    expect(snapshot()).toBe(before);
    expect(alert).not.toHaveBeenCalled();
  });

  it('the same calls work on a drop shop', async () => {
    for (const [name, call, who] of calls) {
      if (name === 'delete' || name === 'delete reply' || name === 'dismiss' || name === 'hide') continue;
      session = who;
      expect((await call()).status, name).toBeLessThan(300);
    }
  });

  it('writes are refused from another origin and without a sign-in', async () => {
    for (const [name, , who] of calls) {
      if (name === 'list') continue;
      session = who;
      const cross = req({ rating: 4, body: 'x', value: 1, hidden: true }, 'POST', { origin: 'https://elsewhere.test' });
      const handler = {
        create: () => list.POST(cross, onProduct()), edit: () => one.PATCH(cross, onReview()), delete: () => one.DELETE(cross, onReview()),
        vote: () => votes.POST(cross, onReview()), report: () => reports.POST(cross, onReview()), reply: () => replies.POST(cross, onReview()),
        'edit reply': () => reply.PATCH(cross, onReply()), 'delete reply': () => reply.DELETE(cross, onReply()),
        hide: () => hide.POST(cross, adminCtx()), dismiss: () => dismiss.POST(cross, adminCtx()),
      }[name]!;
      expect((await handler()).status, name).toBe(403);
    }
    session = null;
    for (const [name, call] of calls) {
      if (name === 'list') continue;
      expect((await call()).status, name).toBe(401);
    }
  });
});

describe('reading and writing', () => {
  it('shows first name and last initial, never an email address or a customer id', async () => {
    session = bob;
    await list.POST(req({ rating: 3, body: 'fine' }), onProduct());
    session = cat;
    const res = await list.POST(req({ rating: 1, body: 'small' }), onProduct());
    const text = await res.clone().text();
    expect(text).not.toContain('@x.test');
    expect(text).not.toContain('customerId');
    expect(text).not.toContain('Marie');
    const data = (await json(res)).data!;
    expect(data.reviews.map((r) => r.authorName).sort()).toEqual(['Ann L.', 'Customer', 'Customer']);
    expect(data.count).toBe(3);
    expect(data.avgRating).toBe(3);
    expect(data.viewer).toEqual({ signedIn: true, isAdmin: false });
    expect(data.reviews.filter((r) => r.mine)).toHaveLength(1);
    expect(reviewerName('who@x.test')).toBe('Customer');
    expect(reviewerName('Jo who@x.test')).toBe('Customer');
  });

  it('one review each, a rating from 1 to 5 and words of a sensible length', async () => {
    for (const bad of [{ rating: 0, body: 'x' }, { rating: 4.5, body: 'x' }, { rating: 4, body: '  ' }, { rating: 4, body: 'y'.repeat(1501) }]) {
      expect((await list.POST(req(bad), onProduct())).status).toBe(400);
    }
    expect((await list.POST(req({ rating: 4, body: 'ok' }), onProduct())).status).toBe(201);
    expect((await list.POST(req({ rating: 4, body: 'again' }), onProduct())).status).toBe(409);
  });

  it('a product visitors cannot see has no reviews to read or write', async () => {
    for (const sql of ['UPDATE products SET visible = 0', "UPDATE products SET visible = 1, private_token = 'secret'"]) {
      sqlite.exec(sql);
      expect((await list.GET(req(undefined, 'GET'), onProduct())).status).toBe(404);
      expect((await list.POST(req({ rating: 4, body: 'ok' }), onProduct())).status).toBe(404);
    }
    expect((await list.POST(req({ rating: 4, body: 'ok' }), at({ productId: '12345' }))).status).toBe(404);
  });

  it('only the author edits; the author or an admin deletes', async () => {
    expect((await one.PATCH(req({ body: 'x' }, 'PATCH'), onReview())).status).toBe(403);
    expect((await one.DELETE(req(undefined, 'DELETE'), onReview())).status).toBe(403);
    session = ann;
    const data = (await json(await one.PATCH(req({ rating: 2, body: 'on second thought' }, 'PATCH'), onReview()))).data!;
    expect(data.reviews[0]).toMatchObject({ rating: 2, body: 'on second thought', mine: true });
    expect(data.reviews[0].editedAt).toBeTruthy();
    session = admin;
    expect((await one.DELETE(req(undefined, 'DELETE'), onReview())).status).toBe(200);
    expect(rows('SELECT id FROM review_replies')).toHaveLength(0);
  });

  it('counts votes, one a person, and takes them back', async () => {
    const vote = async (value: number) => (await json(await votes.POST(req({ value }), onReview()))).data!.reviews[0];
    expect(await vote(1)).toMatchObject({ score: 1, myVote: 1 });
    expect(await vote(-1)).toMatchObject({ score: -1, myVote: -1 });
    expect(await vote(0)).toMatchObject({ score: 0, myVote: 0 });
    expect((await votes.POST(req({ value: 2 }), onReview())).status).toBe(400);
  });

  it('the shop and the author may reply; an admin never rewrites a customer’s reply', async () => {
    expect((await replies.POST(req({ body: 'me too' }), onReview())).status).toBe(403);
    session = admin;
    const data = (await json(await replies.POST(req({ body: 'thank you' }), onReview()))).data!;
    expect(data.reviews[0].replies.at(-1)).toMatchObject({ isOwner: true, authorName: 'Owner', body: 'thank you' });
    expect((await reply.PATCH(req({ body: 'words in their mouth' }, 'PATCH'), onReply())).status).toBe(403);
    expect((await reply.DELETE(req(undefined, 'DELETE'), onReply())).status).toBe(200);
  });
});

describe('Verified Purchase', () => {
  it.each([
    ['pending_payment', 0], ['cancelled', 0], ['refunded', 0], ['pending', 1], ['processing', 1], ['shipped', 1], ['delivered', 1],
  ])('order status %s -> %i', async (status, expected) => {
    sqlite.exec(`INSERT INTO orders (id, customer_id, status, shipping_address, total_amount) VALUES (50, 2, '${status}', 'a', 10);
      INSERT INTO order_items (order_id, product_id, quantity, unit_price) VALUES (50, 900, 1, 10);`);
    await list.POST(req({ rating: 4, body: 'ok' }), onProduct());
    expect(rows('SELECT verified_purchase AS v FROM product_reviews WHERE customer_id = 2')).toEqual([{ v: expected }]);
  });
});

describe('reports and moderation', () => {
  it('records a report once and emails the shop once', async () => {
    expect((await reports.POST(req({ reason: 'spam' }), onReview())).status).toBe(200);
    expect((await reports.POST(req({ reason: 'spam' }), onReview())).status).toBe(200);
    expect(rows('SELECT reason, reply_id FROM review_reports')).toEqual([{ reason: 'spam', reply_id: null }]);
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0][0]).toMatchObject({ reviewId: 1, replyId: null, productName: 'Tee', excerpt: 'great' });
  });

  it('opens a dismissed report again with the new reason, and emails about it again at most once a day', async () => {
    const report = async (reason: string) => {
      session = bob;
      expect((await reports.POST(req({ reason }), onReview())).status).toBe(200);
    };
    const dismissIt = async () => {
      session = admin;
      expect((await dismiss.POST(req({}), adminCtx())).status).toBe(200);
      expect((await loadModeration(d1(sqlite))).reports).toHaveLength(0);
    };
    const open = async () => (await loadModeration(d1(sqlite))).reports.map((r) => r.reason);
    await report('spam');
    await dismissIt();
    await report('they edited it: now it is rude');
    expect(await open()).toEqual(['they edited it: now it is rude']);
    expect(alert).toHaveBeenCalledTimes(2);
    expect(alert.mock.calls[1][0]).toMatchObject({ reviewId: 1, reason: 'they edited it: now it is rude' });
    // Open: a repeat changes nothing.
    await report('again');
    expect(await open()).toEqual(['they edited it: now it is rude']);
    expect(alert).toHaveBeenCalledTimes(2);
    // Dismissed and reported over and over in one day: listed each time, no more email.
    for (const reason of ['third', 'fourth']) {
      await dismissIt();
      await report(reason);
      expect(await open()).toEqual([reason]);
    }
    expect(alert).toHaveBeenCalledTimes(2);
    // The next day it may be emailed again.
    await dismissIt();
    sqlite.exec(`UPDATE rate_limits SET window_start = window_start - 90000 WHERE key LIKE 'reviewReportAgain:%'`);
    await report('fifth');
    expect(alert).toHaveBeenCalledTimes(3);
    expect(rows('SELECT id FROM review_reports')).toHaveLength(1);
  });

  it('a report that opens again counts toward the day’s cap', async () => {
    await reports.POST(req({}), onReview());
    sqlite.exec(`UPDATE review_reports SET resolved_at = CURRENT_TIMESTAMP, created_at = datetime('now', '-3 days')`);
    for (let i = 0; i < 9; i++) {
      sqlite.exec(`INSERT INTO review_replies (id, review_id, customer_id, body) VALUES (${200 + i}, 1, 1, 'r');
        INSERT INTO review_reports (review_id, reply_id, reporter_customer_id) VALUES (1, ${200 + i}, 2);`);
    }
    expect((await reports.POST(req({}), onReview())).status).toBe(200);
    sqlite.exec('UPDATE review_reports SET resolved_at = CURRENT_TIMESTAMP');
    expect((await reports.POST(req({}), onReview())).status).toBe(429);
  });

  it('keeps the report when the email is not sent', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    alert.mockResolvedValue({ success: false, error: 'no address' });
    expect((await reports.POST(req({}), onReview())).status).toBe(200);
    expect(rows('SELECT id FROM review_reports')).toHaveLength(1);
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it('refuses your own content, unknown targets and a wrong replyId', async () => {
    expect((await reports.POST(req({ replyId: '7' }), onReview())).status).toBe(400);
    expect((await reports.POST(req({ replyId: 99 }), onReview())).status).toBe(404);
    session = ann;
    expect((await reports.POST(req({}), onReview())).status).toBe(400);
    expect(rows('SELECT id FROM review_reports')).toHaveLength(0);
  });

  it('caps reports per person per day', async () => {
    for (let i = 0; i < 10; i++) {
      sqlite.exec(`INSERT INTO review_replies (id, review_id, customer_id, body) VALUES (${200 + i}, 1, 1, 'r');
        INSERT INTO review_reports (review_id, reply_id, reporter_customer_id) VALUES (1, ${200 + i}, 2);`);
    }
    expect((await reports.POST(req({}), onReview())).status).toBe(429);
    expect(alert).not.toHaveBeenCalled();
  });

  it('hiding takes the review off the page and resolves its reports; it can be shown again', async () => {
    await reports.POST(req({}), onReview());
    session = admin;
    expect((await hide.POST(req({ hidden: true }), adminCtx())).status).toBe(200);
    const shown = async () => (await json(await list.GET(req(undefined, 'GET'), onProduct()))).data!;
    expect((await shown()).count).toBe(0);
    expect(rows('SELECT resolved_at FROM review_reports')[0].resolved_at).not.toBeNull();
    await hide.POST(req({ hidden: false }), adminCtx());
    expect((await shown()).count).toBe(1);
    await hide.POST(req({ hidden: true, replyId: 7 }), adminCtx());
    expect((await shown()).reviews[0].replies).toHaveLength(0);
  });

  it('a hidden review cannot be edited, deleted, posted again, replied to or voted on by its author', async () => {
    sqlite.exec('UPDATE product_reviews SET hidden = 1 WHERE id = 1');
    session = ann;
    expect((await one.PATCH(req({ body: 'x' }, 'PATCH'), onReview())).status).toBe(403);
    expect((await one.DELETE(req(undefined, 'DELETE'), onReview())).status).toBe(403);
    expect((await replies.POST(req({ body: 'hi' }), onReview())).status).toBe(404);
    expect((await votes.POST(req({ value: 1 }), onReview())).status).toBe(404);
    const res = await list.POST(req({ rating: 5, body: 'again' }), onProduct());
    expect(res.status).toBe(409);
    expect((await json(res)).error).toMatch(/hidden by a moderator/);
    expect((await json(await list.GET(req(undefined, 'GET'), onProduct()))).data!.viewerReviewHidden).toBe(true);
  });

  it('the author of a hidden reply cannot edit, delete or replace it', async () => {
    sqlite.exec('UPDATE review_replies SET hidden = 1 WHERE id = 7');
    session = ann;
    expect((await reply.PATCH(req({ body: 'x' }, 'PATCH'), onReply())).status).toBe(403);
    expect((await reply.DELETE(req(undefined, 'DELETE'), onReply())).status).toBe(403);
    expect((await replies.POST(req({ body: 'again' }), onReview())).status).toBe(409);
  });

  it('the author cannot get rid of a hidden reply by deleting the review it is on; an admin can delete it', async () => {
    await reports.POST(req({ replyId: 7 }), onReview());
    sqlite.exec('UPDATE review_replies SET hidden = 1 WHERE id = 7');
    session = ann;
    const res = await one.DELETE(req(undefined, 'DELETE'), onReview());
    expect(res.status).toBe(403);
    expect((await json(res)).error).toMatch(/Your reply on this review was hidden by a moderator/);
    expect(rows('SELECT id FROM product_reviews')).toHaveLength(1);
    expect(rows('SELECT id FROM review_replies')).toHaveLength(1);
    expect(rows('SELECT id FROM review_reports')).toHaveLength(1);
    // Shown again: theirs to delete. A hidden reply of the shop's own never holds the author up.
    sqlite.exec(`UPDATE review_replies SET hidden = 0; INSERT INTO review_replies (id, review_id, customer_id, is_owner, body, hidden) VALUES (8, 1, NULL, 1, 'shop', 1)`);
    expect((await one.DELETE(req(undefined, 'DELETE'), onReview())).status).toBe(200);
    expect(rows('SELECT id FROM product_reviews')).toHaveLength(0);

    sqlite.exec(`INSERT INTO product_reviews (id, product_id, customer_id, rating, body) VALUES (1, 900, 1, 5, 'great');
      INSERT INTO review_replies (id, review_id, customer_id, body, hidden) VALUES (7, 1, 1, 'rude', 1)`);
    session = admin;
    expect((await one.DELETE(req(undefined, 'DELETE'), onReview())).status).toBe(200);
    expect(rows('SELECT id FROM review_replies')).toHaveLength(0);
  });

  it('dismiss closes only the reports on that target', async () => {
    await reports.POST(req({}), onReview());
    await reports.POST(req({ replyId: 7 }), onReview());
    session = admin;
    expect((await dismiss.POST(req({ replyId: 7 }), adminCtx())).status).toBe(200);
    expect(rows('SELECT reply_id FROM review_reports WHERE resolved_at IS NULL')).toEqual([{ reply_id: null }]);
    expect((await dismiss.POST(req({ replyId: 7 }), adminCtx())).status).toBe(404);
    expect((await dismiss.POST(req({ replyId: 1.5 }), adminCtx())).status).toBe(400);
    expect(rows('SELECT hidden FROM product_reviews')).toEqual([{ hidden: 0 }]);
  });

  it('Admin → Reviews lists them on a drop shop only', async () => {
    await reports.POST(req({ reason: 'rude words' }), onReview());
    const m = await loadModeration(d1(sqlite));
    expect(m.reports).toMatchObject([{ reviewId: 1, replyId: null, body: 'great', reason: 'rude words', productSlug: 'p900' }]);
    expect(m.shown).toHaveLength(2);
    expect(m.hidden).toHaveLength(0);

    const page = async () => renderToStaticMarkup((await AdminReviews()) as ReactElement);
    const drop = await page();
    expect(drop).toContain('Product reviews');
    expect(drop).toContain('rude words');
    expect(drop).toContain('href="/piece/p900"');
    expect(drop).toContain('Dismiss reports');
    setSiteKey('testcandles');
    const other = await page();
    expect(other).toContain('The Guest Book');
    expect(other).not.toContain('Product reviews');
    expect(other).not.toContain('rude words');
  });

  it('deleting an account takes its reviews, replies, votes and reports', async () => {
    await list.POST(req({ rating: 4, body: 'ok' }), onProduct());
    await votes.POST(req({ value: 1 }), onReview());
    await reports.POST(req({ reason: 'detail' }), onReview());
    await deleteCustomerAccount(d1(sqlite), 2);
    expect(rows('SELECT id FROM product_reviews WHERE customer_id = 2')).toHaveLength(0);
    expect(rows('SELECT * FROM review_votes')).toHaveLength(0);
    expect(rows('SELECT * FROM review_reports')).toHaveLength(0);
  });
});

describe('the form and list', () => {
  const view = async (who: unknown) => {
    session = who;
    const data = (await json(await list.GET(req(undefined, 'GET'), onProduct()))).data!;
    return renderToStaticMarkup(<ReviewList productId={900} summary={data} onUpdate={() => {}} />);
  };

  it('asks a visitor to log in, offers a customer the form and an author their controls', async () => {
    const visitor = await view(null);
    expect(visitor).toContain('Log in');
    // To the address that has the session, which asks for a sign-in only from someone who needs one.
    expect(visitor).toContain('href="/account/reviews/900"');
    expect(visitor).not.toContain('Write a Review');
    expect(visitor).not.toContain('>Delete<');
    const other = await view(bob);
    expect(other).toContain('Write a Review');
    expect(other).toContain('Report');
    expect(other).not.toContain('>Delete<');
    expect(other).not.toContain('>Edit<');
    const author = await view(ann);
    expect(author).not.toContain('Write a Review');
    expect(author).toContain('>Edit<');
    expect(author).toContain('>Delete<');
  });
});

describe('/account/reviews/[productId], where signing in works', () => {
  const open = (productId = '900') => AccountReviews({ params: Promise.resolve({ productId }) });

  it('sends a signed-out visitor to sign in and back, and shows a customer and an admin the reviews', async () => {
    session = null;
    await expect(open()).rejects.toThrow('REDIRECT /login?callbackUrl=%2Faccount%2Freviews%2F900');
    for (const who of [bob, admin]) {
      session = who;
      const html = renderToStaticMarkup((await open()) as ReactElement);
      expect(html).toContain('Reviews of Tee');
      expect(html).toContain('href="/product/p900"');
    }
  });

  it('is not there for an unknown or hidden product, nor on any other site', async () => {
    for (const id of ['12345', 'x', '0']) await expect(open(id)).rejects.toThrow('NOT_FOUND');
    for (const key of ['4u3d', 'testcandles', 'showcase']) {
      setSiteKey(key);
      await expect(open()).rejects.toThrow('NOT_FOUND');
    }
    setSiteKey('testdrop');
    sqlite.exec('UPDATE products SET visible = 0');
    await expect(open()).rejects.toThrow('NOT_FOUND');
  });

  it('on a site with its own domain: read there, taken part in on the lefthanddev address', async () => {
    const home = 'test.lefthanddev.com';
    const inUse = { domain: 'www.example.com', waiting: null };
    const go = (url: string, method = 'GET') => routeHost(new Request(url, { method }), home, inUse);
    expect(go('https://www.example.com/product/p900')).toBeNull();
    expect(go('https://www.example.com/api/reviews/900')).toBeNull();
    expect(go('https://www.example.com/account/reviews/900')?.headers.get('location')).toBe(`https://${home}/account/reviews/900`);
    expect(go(`https://${home}/account/reviews/900`)).toBeNull();
    expect(go(`https://${home}/login?callbackUrl=%2Faccount%2Freviews%2F900`)).toBeNull();
    expect(go(`https://${home}/api/reviews/900`, 'POST')).toBeNull();
    // The write itself is taken from there, and still not from the domain.
    vi.stubEnv('AUTH_URL', `https://${home}`);
    try {
      expect((await votes.POST(req({ value: 1 }, 'POST', { origin: `https://${home}` }), onReview())).status).toBe(200);
      expect((await votes.POST(req({ value: 1 }, 'POST', { origin: 'https://www.example.com' }), onReview())).status).toBe(403);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('policies', () => {
  const privacy = async () => renderToStaticMarkup(PrivacyBody(await loadPrivacyData(d1(sqlite), await getSitePolicy(d1(sqlite)), null)));
  const terms = () => renderToStaticMarkup(ShopTerms({ kind: 'shops', preview: false }));

  it('a drop shop’s cover product reviews', async () => {
    const t = terms();
    expect(t).toContain('<h2>Product reviews</h2>');
    expect(t).toContain('Order reviews (the Guest Book)');
    expect(t).toContain('Verified Purchase');
    expect(t).toContain('or deleting that review');
    const p = await privacy();
    expect(p).toContain('<strong>Product reviews:</strong>');
    expect(p).toContain('your product reviews, replies and votes');
    expect(p).toContain('Last updated December 21, 2026');
  });

  it('nobody else’s mention them', async () => {
    setSiteKey('testcandles');
    for (const html of [terms(), await privacy()]) {
      expect(html).not.toMatch(/product review|Verified Purchase|Guest Book\)<\/h2>/i);
      expect(html).not.toContain('December 21, 2026');
    }
  });
});
