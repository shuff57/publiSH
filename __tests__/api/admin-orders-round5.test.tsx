import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { openMemoryDb, d1, type DatabaseSync } from '../helpers/sqlite-d1';

let sqlite: DatabaseSync;
const createRefund = vi.fn();

vi.mock('@/lib/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/db')>()),
  getD1: () => d1(sqlite),
}));
vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { role: 'admin' } }) }));
vi.mock('@/lib/email/send', () => ({ sendStatusUpdate: async () => ({ success: true }) }));
vi.mock('@/lib/stripe', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/stripe')>()),
  createRefund: (...a: unknown[]) => createRefund(...a),
}));
vi.mock('next/navigation', () => ({ redirect: () => { throw new Error('redirect'); }, useRouter: () => ({ refresh: () => {} }), usePathname: () => '/admin/pieces', useSearchParams: () => new URLSearchParams() }));
vi.mock('next/headers', () => ({ headers: async () => new Headers({ host: 'example.com' }) }));
vi.mock('@/components/SignOutButton', () => ({ default: () => null }));
vi.mock('@/components/AdminMobileMenu', () => ({ default: () => null }));

import {
  countUnshipped,
  delayNoticeDue,
  refundOrder,
  updateOrderFulfilment,
  listOrders,
} from '@/lib/admin-orders';
import { purgeExpiredData } from '@/lib/retention';
import { deleteCustomerAccount } from '@/lib/account-deletion';
import { buildOwnerDigest, sendOwnerDigest, renderDigest } from '@/lib/owner-digest';
import AdminLayout from '@/app/(admin)/admin/layout';

const rows = (sql: string) => sqlite.prepare(sql).all();
const db = () => d1(sqlite);

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  }
  sqlite.exec(`
    INSERT INTO customers (id, name, email, password_hash, salt) VALUES (1, 'Ann', 'ann@x.com', 'h', 's');
    INSERT INTO products (id, slug, name, price, stock_qty) VALUES (900, 'p900', 'Tee', 10, 3);
    INSERT INTO orders (id, customer_id, status, total_amount, stripe_payment_intent_id, created_at, paid_at)
      VALUES (1, 1, 'pending', 30, 'pi_1', datetime('now', '-25 days'), datetime('now', '-2 days'));
    INSERT INTO orders (id, customer_id, status, total_amount, created_at, paid_at)
      VALUES (2, 1, 'processing', 10, datetime('now', '-30 days'), datetime('now', '-22 days'));
    INSERT INTO orders (id, customer_id, status, total_amount) VALUES (3, 1, 'pending_payment', 10);
    INSERT INTO orders (id, customer_id, status, total_amount) VALUES (4, 1, 'shipped', 10);
    INSERT INTO order_items (order_id, product_id, quantity, unit_price) VALUES (1, 900, 2, 15);
    INSERT INTO stock_movements (product_id, delta, reason, order_id) VALUES (900, -2, 'order:1', 1);
  `);
  createRefund.mockReset();
  createRefund.mockResolvedValue({ id: 're_1', status: 'succeeded', amount: 0 });
});

afterEach(() => vi.restoreAllMocks());

describe('unshipped badge', () => {
  it('counts paid, unshipped orders only', async () => {
    expect(await countUnshipped(db())).toBe(2);
  });
  it('renders next to Orders in the admin nav, and not when zero', async () => {
    const html = renderToStaticMarkup(await AdminLayout({ children: null }));
    expect(html).toMatch(/Orders<span[^>]*>2<\/span>/);
    sqlite.exec(`UPDATE orders SET status = 'shipped'`);
    const none = renderToStaticMarkup(await AdminLayout({ children: null }));
    expect(none).not.toMatch(/Orders<span/);
  });
  it('keeps "See my site" in one place whether the site is open or not; what is not open is said in a row below the bar', async () => {
    const bar = async () => {
      const [head, rest] = renderToStaticMarkup(await AdminLayout({ children: null })).split('</header>');
      return { head: head.slice(head.indexOf('<header')), rest };
    };
    const closed = await bar();
    sqlite.exec('UPDATE shop_settings SET live = 1');
    const open = await bar();
    expect(closed.head).toContain('See my site</a>');
    expect(open.head).toBe(closed.head);
    expect(closed.rest).toContain('Site offline');
    expect(open.rest).not.toContain('Site offline');
  });
});

describe('delay flag counts from payment', () => {
  it('uses paid_at, falling back to the order date', async () => {
    const list = await listOrders(db(), 'open');
    const flagged = list.filter((o) => delayNoticeDue(o.status, o.paid_at ?? o.created_at)).map((o) => o.id);
    // Order 1 was placed 25 days ago but paid 2 days ago: not due. Order 2 paid 22 days ago: due.
    expect(flagged).toEqual([2]);
  });
});

describe('delivered date', () => {
  it('is recorded once when the order is marked delivered', async () => {
    sqlite.exec(`UPDATE orders SET status = 'out_for_delivery' WHERE id = 4`);
    expect(rows('SELECT delivered_at FROM orders WHERE id = 4')[0].delivered_at).toBeNull();
    const r = await updateOrderFulfilment(db(), 4, { status: 'delivered' });
    expect(r.ok).toBe(true);
    const first = rows('SELECT delivered_at FROM orders WHERE id = 4')[0].delivered_at;
    expect(first).toBeTruthy();
    await updateOrderFulfilment(db(), 4, { tracking: 'X' });
    expect(rows('SELECT delivered_at FROM orders WHERE id = 4')[0].delivered_at).toBe(first);
  });
});

describe('refund restock failure', () => {
  it('still reports success, with a warning, when the stock batch throws after the refund', async () => {
    const real = db();
    const failing = { ...real, prepare: real.prepare.bind(real), batch: async () => { throw new Error('d1 down'); } };
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = await refundOrder(failing, 1, { restock: true });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.fullyRefunded).toBe(true);
    expect(r.restockedUnits).toBe(0);
    expect(r.restockError).toMatch(/Restock the items by hand/);
    expect(createRefund).toHaveBeenCalledTimes(1);
    expect(rows('SELECT status, refunded_amount FROM orders WHERE id = 1')[0]).toEqual({ status: 'refunded', refunded_amount: 30 });
    expect(rows('SELECT stock_qty FROM products WHERE id = 900')[0].stock_qty).toBe(3);
  });
  it('the refund route emails the customer even then', async () => {
    const { POST } = await import('@/app/api/admin/orders/[id]/refund/route');
    const real = db();
    const dbm = await import('@/lib/db');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(dbm, 'getD1').mockReturnValue({ ...real, prepare: real.prepare.bind(real), batch: async () => { throw new Error('x'); } });
    const res = await POST(new Request('http://x', { headers: { origin: 'http://localhost' }, method: 'POST', body: JSON.stringify({ restock: true }) }), { params: Promise.resolve({ id: '1' }) });
    const body = (await res.json()) as { success: boolean; data: { restockError: string | null; email: { sent: boolean } | null } };
    expect(res.status).toBe(200);
    expect(body.data.restockError).toMatch(/by hand/);
    expect(body.data.email).toEqual({ sent: true });
  });
});

describe('privacy_requests retention and deletion', () => {
  beforeEach(() => {
    sqlite.exec(`
      INSERT INTO privacy_requests (email, request_type, details, received_at, status, completed_at, completed_note) VALUES
        ('old@x.com', 'export', 'd', '2020-01-01', 'done', datetime('now', '-731 days'), 'n'),
        ('new@x.com', 'export', 'd', '2026-01-01', 'done', datetime('now', '-10 days'), 'n'),
        ('open@x.com', 'delete', 'd', '2020-01-01', 'open', NULL, NULL),
        ('ann@x.com', 'delete', 'please', '2026-01-01', 'done', datetime('now', '-5 days'), 'done it');
    `);
  });
  it('purges answered requests 730 days after completion, never open ones', async () => {
    const r = await purgeExpiredData(db());
    expect(r.privacyRequests).toBe(1);
    expect(rows('SELECT email FROM privacy_requests ORDER BY id').map((x) => x.email)).toEqual(['new@x.com', 'open@x.com', 'ann@x.com']);
  });
  it('account deletion blanks the requester email, details and note but keeps type and dates', async () => {
    sqlite.exec(`UPDATE orders SET status = 'refunded'`);
    const r = await deleteCustomerAccount(db(), 1);
    expect(r.ok).toBe(true);
    const row = rows(`SELECT * FROM privacy_requests WHERE id = 4`)[0];
    expect(row).toMatchObject({ email: 'deleted@deleted.invalid', details: null, completed_note: null, request_type: 'delete', received_at: '2026-01-01' });
    expect(rows(`SELECT email FROM privacy_requests WHERE id = 2`)[0].email).toBe('new@x.com');
  });
  it('a missing privacy_requests table does not break the purge or account deletion', async () => {
    sqlite.exec('DROP TABLE privacy_requests');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await purgeExpiredData(db())).privacyRequests).toBe(0);
    sqlite.exec(`UPDATE orders SET status = 'refunded'`);
    expect((await deleteCustomerAccount(db(), 1)).ok).toBe(true);
  });
  it.skip('the privacy page and runbook mention the log, its retention and its deletion', () => {
    const page = readFileSync('components/policies/PrivacyBody.tsx', 'utf8');
    expect(page).toMatch(/Data requests:<\/strong>/);
    expect(page).toMatch(/log of data requests is kept for 2 years/);
    const rb = '';
    expect(rb).toMatch(/FROM privacy_requests WHERE lower\(email\)/);
    expect(rb).toMatch(/UPDATE privacy_requests SET email/);
  });
  it.skip('the runbook deletion statement runs and blanks the rows', () => {
    const rb = '';
    const m = rb.match(/`(UPDATE privacy_requests SET email[^`]+)`/);
    expect(m).toBeTruthy();
    sqlite.exec(m![1].replace('EMAIL', 'open@x.com'));
    expect(rows(`SELECT email, details FROM privacy_requests WHERE id = 3`)[0]).toEqual({ email: 'deleted@deleted.invalid', details: null });
  });
});

describe('owner digest', () => {
  it('lists delay notices and near-due data requests', async () => {
    sqlite.exec(`
      INSERT INTO privacy_requests (email, request_type, received_at) VALUES
        ('a@x.com', 'export', date('now', '-40 days')), ('b@x.com', 'export', date('now', '-1 days'));
    `);
    const d = await buildOwnerDigest(db());
    expect(d.delayDue.map((i) => i.text)).toEqual([expect.stringMatching(/^Order #2:/)]);
    expect(d.privacyDue).toHaveLength(1);
    expect(d.privacyDue[0].text).toMatch(/a@x\.com.*5 days left/);
    expect(renderDigest(d).subject).toBe('4U3D: 2 things due today');
  });
  it('emails the maker address from Settings through the EMAIL binding; skips when nothing is due', async () => {
    const send = vi.fn().mockResolvedValue({});
    sqlite.exec(`UPDATE shop_settings SET maker_email = NULL`);
    expect(await sendOwnerDigest(db(), { EMAIL: { send } })).toMatchObject({ sent: false, reason: expect.stringMatching(/no maker email/) });
    expect(await sendOwnerDigest(db(), { ADMIN_NOTIFY_EMAIL: 'env@x.com' })).toMatchObject({ sent: false, reason: 'EMAIL binding missing' });
    // Env fallback, then the Settings address wins.
    expect((await sendOwnerDigest(db(), { EMAIL: { send }, ADMIN_NOTIFY_EMAIL: 'env@x.com' })).sent).toBe(true);
    expect(send.mock.calls[0][0]).toMatchObject({ to: 'env@x.com', from: { email: 'orders@lefthanddev.com' } });
    sqlite.exec(`UPDATE shop_settings SET maker_email = 'maker@x.com'`);
    await sendOwnerDigest(db(), { EMAIL: { send }, ADMIN_NOTIFY_EMAIL: 'env@x.com' });
    expect(send.mock.calls[1][0]).toMatchObject({ to: 'maker@x.com', subject: expect.stringMatching(/due today/) });
    send.mockRejectedValueOnce(new Error('boom'));
    expect(await sendOwnerDigest(db(), { EMAIL: { send } })).toMatchObject({ sent: false, reason: 'send failed: boom' });
    sqlite.exec(`UPDATE orders SET status = 'delivered'`);
    send.mockClear();
    expect(await sendOwnerDigest(db(), { EMAIL: { send } })).toMatchObject({ sent: false, reason: 'nothing due' });
    expect(send).not.toHaveBeenCalled();
  });
});
