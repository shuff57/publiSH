import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { openMemoryDb, d1, type DatabaseSync } from '../helpers/sqlite-d1';

let sqlite: DatabaseSync;

vi.mock('@/lib/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/db')>()),
  getD1: () => d1(sqlite),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => {} }),
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));

import FulfilmentForm from '@/app/(admin)/admin/orders/[id]/FulfilmentForm';
import RefundForm from '@/app/(admin)/admin/orders/[id]/RefundForm';
import AdminOrdersPage from '@/app/(admin)/admin/orders/page';
import AdminOrderPage from '@/app/(admin)/admin/orders/[id]/page';
import PrivacyRequestsPage from '@/app/(admin)/admin/privacy-requests/page';
import { listOrders, updateOrderFulfilment } from '@/lib/admin-orders';
import { listPrivacyRequests, loadPrivacyRequests, dueLabel } from '@/lib/privacy-requests';
import { NOT_PAID_SQL_LIST } from '@/lib/types';

const rows = (sql: string) => sqlite.prepare(sql).all();
const html = (el: unknown) => renderToStaticMarkup(el as React.ReactElement);

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  }
  sqlite.exec(`
    INSERT INTO customers (id, name, email, password_hash, salt) VALUES (1, 'Ann', 'ann@x.com', 'h', 's');
    INSERT INTO orders (id, customer_id, status, total_amount, created_at, stripe_payment_intent_id) VALUES
      (1, 1, 'processing', 30, '2026-01-03 00:00:00', 'pi_1'),
      (2, 1, 'pending_payment', 10, '2026-01-01 00:00:00', NULL),
      (3, 1, 'shipped', 20, '2026-01-02 00:00:00', 'pi_3'),
      (4, 1, 'refunded', 25, '2026-01-04 00:00:00', 'pi_4'),
      (5, 1, 'delivered', 15, '2026-01-05 00:00:00', 'pi_5'),
      (6, 1, 'pending', 12, '2026-01-02 00:00:00', 'pi_6'),
      (7, 1, 'cancelled', 12, '2026-01-06 00:00:00', NULL);
    UPDATE orders SET refunded_amount = 25 WHERE id = 4;
  `);
});

describe('listOrders filter', () => {
  const ids = async (f: string) => (await listOrders(d1(sqlite), f)).map((o) => o.id);
  it('open = orders that need the owner first (oldest first), then ones ready or on their way, never unpaid checkouts', async () => {
    // 6 (new) and 1 (being made) wait on the owner; 3 (shipped) is already on its way, though it is the older order.
    expect(await ids('open')).toEqual([6, 1, 3]);
  });
  it('a pickup order that is ready is still open work', async () => {
    sqlite.exec(`INSERT INTO orders (id, customer_id, status, total_amount, created_at, stripe_payment_intent_id) VALUES (8, 1, 'ready_for_pickup', 9, '2026-01-07 00:00:00', 'pi_8')`);
    // It waits on the buyer, so it is listed after the orders that need the owner, with the other ones on their way.
    expect(await ids('open')).toEqual([6, 1, 3, 8]);
    sqlite.exec(`DELETE FROM orders WHERE id = 8`);
  });
  it('all lists every paid-or-closed order, newest first, but never pending_payment', async () => {
    expect(await ids('all')).toEqual([7, 5, 4, 1, 6, 3]);
  });
  it('finished statuses list newest first, work still to do lists oldest first', async () => {
    sqlite.exec(`INSERT INTO orders (id, customer_id, status, total_amount, created_at, stripe_payment_intent_id) VALUES (9, 1, 'delivered', 9, '2026-01-09 00:00:00', 'pi_9')`);
    expect(await ids('delivered')).toEqual([9, 5]);
    expect(await ids('processing')).toEqual([1]);
    sqlite.exec(`DELETE FROM orders WHERE id = 9`);
  });
  it('a status filters to that status; pending_payment and unknown values do not leak unpaid orders', async () => {
    expect(await ids('refunded')).toEqual([4]);
    expect(await ids('delivered')).toEqual([5]);
    expect(await ids('pending_payment')).not.toContain(2);
    expect(await ids('bogus; DROP')).not.toContain(2);
  });
  it('keeps the hosted dashboard filters and order links when using the shared list', async () => {
    const output = html(await AdminOrdersPage({ searchParams: Promise.resolve({ filter: 'open' }) }));
    expect(output).toContain('href="/admin/orders?filter=all"');
    expect(output.indexOf('href="/admin/orders/3"')).toBeGreaterThan(-1);
    // What needs the owner (order 1) is listed before what is already on its way (order 3), under their own headings.
    expect(output.indexOf('href="/admin/orders/1"')).toBeLessThan(output.indexOf('href="/admin/orders/3"'));
    expect(output.indexOf('Needs you')).toBeGreaterThan(-1);
    expect(output.indexOf('Needs you')).toBeLessThan(output.indexOf('Ready or on its way'));
    // Plain status names, and the rarely used filters wait under one fold.
    expect(output).toContain('Getting ready');
    expect(output).toContain('More statuses');
    expect(output).not.toContain('href="/admin/orders/2"');
  });
  it('opens Update from the row for an older pickup order that is getting ready', async () => {
    sqlite.exec(`UPDATE orders SET shipping_address = 'Local pickup' WHERE id = 1`);
    const output = html(await AdminOrdersPage({ searchParams: Promise.resolve({ filter: 'open' }) }));
    expect(output).toContain('href="/admin/orders/1?task=update"');
    expect(output).toContain('Update pickup');

    const detail = html(await AdminOrderPage({
      params: Promise.resolve({ id: '1' }),
      searchParams: Promise.resolve({ task: 'update' }),
    }));
    expect(detail).toMatch(/aria-pressed="true"[^>]*>Update<\/button>/);
    expect(detail).toContain('value="ready_for_pickup"');
    expect(detail).not.toContain('value="shipped"');
    expect(detail).not.toContain('id="o-carrier"');
  });
});

describe('FulfilmentForm', () => {
  const props = { orderId: 1, carrier: '', tracking: '' };
  it('does not offer cancelled or refunded on a live order', () => {
    const out = html(<FulfilmentForm {...props} status="processing" />);
    expect(out).toContain('value="shipped"');
    expect(out).not.toContain('value="cancelled"');
    expect(out).not.toContain('value="refunded"');
    expect(out).not.toMatch(/<input[^>]*disabled=/);
    expect(out).toMatch(/<button[^>]*type="submit"[^>]*disabled=""[^>]*>Save status/);
  });
  it('locks a refunded order (the server refuses changes too)', () => {
    const out = html(<FulfilmentForm {...props} status="refunded" />);
    expect(out).toContain('value="refunded"');
    expect(out).toMatch(/<input[^>]*type="radio"[^>]*disabled=/);
  });
});

describe('RefundForm', () => {
  it('shows the remaining amount and a Refund button', () => {
    const out = html(<RefundForm orderId={1} total={30} refunded={10} hasPayment />);
    expect(out).toContain('20.00');
    expect(out).toMatch(/Refund/);
  });
  it('shows a message instead of a form when fully refunded or when no Stripe payment exists', () => {
    expect(html(<RefundForm orderId={1} total={30} refunded={30} hasPayment />)).toContain('fully refunded');
    expect(html(<RefundForm orderId={1} total={30} refunded={0} hasPayment={false} />)).toContain('No Stripe payment');
  });
});

describe('order detail page', () => {
  it('renders fulfilment and refund controls for a paid order', async () => {
    const out = html(await AdminOrderPage({ params: Promise.resolve({ id: '1' }) }));
    expect(out).toContain('Fulfilment');
    expect(out).toContain('Refund');
    expect(out).toContain('ann@x.com');
  });

  it('writes the order in plain words: status, dates and the emails sent', async () => {
    sqlite.exec(`UPDATE orders SET paid_at = '2026-01-03 09:05:00' WHERE id = 1`);
    sqlite.exec(`INSERT INTO email_log (order_id, to_email, kind, success, error, created_at) VALUES
      (1, 'ann@x.com', 'order_confirmation', 1, NULL, '2026-01-03 09:05:30'),
      (1, 'shop@x.com', 'admin_alert', 1, NULL, '2026-01-03 09:05:31'),
      (1, 'ann@x.com', 'status_update', 0, 'bounced', '2026-01-04 17:45:00')`);
    const out = html(await AdminOrderPage({ params: Promise.resolve({ id: '1' }) }));
    expect(out).toContain('Getting ready');
    expect(out).toContain('Placed Jan 3, 2026');
    expect(out).toContain('Paid Jan 3, 2026');
    expect(out).not.toMatch(/2026-01-0\d \d\d:\d\d/);
    expect(out).toContain('Order confirmation to the buyer');
    expect(out).toContain('New-order alert to you');
    expect(out).toMatch(/Status update to the buyer[^<]*(<[^>]*>)*\s*failed \(bounced\)/);
    expect(out).toContain('Jan 4, 2026, 5:45 pm UTC');
    expect(out).not.toContain('order_confirmation');
    expect(out).not.toContain('status_update');
  });

  it('shows the refund control as a button, not as a select box', () => {
    const css = readFileSync(path.join(process.cwd(), 'app/(admin)/admin/orders/[id]/order.module.css'), 'utf8');
    expect(css).not.toContain('▾');
    expect(css).not.toContain('▴');
    expect(css).toMatch(/\.refund summary \{[^}]*border: 1px solid/);
  });

  it('keeps the refund form behind one plain control until a refund exists', async () => {
    const out = html(await AdminOrderPage({ params: Promise.resolve({ id: '1' }) }));
    expect(out).toMatch(/<details[^>]*>\s*<summary>Refund this order/);
    expect(out).not.toMatch(/<details[^>]* open/);
  });
  it('shows no controls for an unpaid checkout, and 404s for a missing order', async () => {
    const out = html(await AdminOrderPage({ params: Promise.resolve({ id: '2' }) }));
    expect(out).toContain('never paid');
    expect(out).not.toContain('Fulfilment');
    await expect(AdminOrderPage({ params: Promise.resolve({ id: '99' }) })).rejects.toThrow('NEXT_NOT_FOUND');
  });
});

describe('fulfilment guards', () => {
  const db = () => d1(sqlite);
  it('refuses "cancelled" on a paid order (no refund, no restock would follow)', async () => {
    const r = await updateOrderFulfilment(db(), 1, { status: 'cancelled' });
    expect(r).toMatchObject({ ok: false, status: 400 });
    expect(rows('SELECT status FROM orders WHERE id = 1')[0].status).toBe('processing');
  });
  it('refuses "refunded" after only a partial refund, allows it once the refund covers the total', async () => {
    sqlite.exec(`UPDATE orders SET refunded_amount = 10 WHERE id = 1`);
    expect(await updateOrderFulfilment(db(), 1, { status: 'refunded' })).toMatchObject({ ok: false, status: 400 });
    sqlite.exec(`UPDATE orders SET refunded_amount = 30 WHERE id = 1`);
    expect(await updateOrderFulfilment(db(), 1, { status: 'refunded' })).toMatchObject({ ok: true });
  });
  it('treats refunded and cancelled as final', async () => {
    for (const id of [4, 7]) {
      const r = await updateOrderFulfilment(db(), id, { status: 'shipped', carrier: 'USPS', tracking: '1' });
      expect(r).toMatchObject({ ok: false, status: 409 });
    }
    expect(rows('SELECT status FROM orders WHERE id = 4')[0].status).toBe('refunded');
    // carrier/tracking notes on a refunded order are still allowed
    expect(await updateOrderFulfilment(db(), 4, { tracking: 'note' })).toMatchObject({ ok: true, statusChanged: false });
  });
});

describe('fully refunded orders are not paid sales', () => {
  it('NOT_PAID_SQL_LIST covers unpaid, cancelled and refunded, and not a partial refund', () => {
    sqlite.exec(`UPDATE orders SET refunded_amount = 5 WHERE id = 1`);
    const paid = rows(`SELECT id FROM orders WHERE status NOT IN (${NOT_PAID_SQL_LIST}) ORDER BY id`).map((r) => r.id);
    expect(paid).toEqual([1, 3, 5, 6]);
  });
});

describe('privacy requests listing and page', () => {
  beforeEach(() => {
    sqlite.exec(`
      INSERT INTO privacy_requests (id, email, request_type, received_at, status, completed_at) VALUES
        (1, 'new@x.com', 'export', '2026-02-01', 'open', NULL),
        (2, 'old@x.com', 'delete', '2025-12-01', 'open', NULL),
        (3, 'done@x.com', 'correct', '2025-11-01', 'done', '2025-11-05');
    `);
  });
  it('lists open requests first, oldest received first', async () => {
    expect((await listPrivacyRequests(d1(sqlite))).map((r) => r.id)).toEqual([2, 1, 3]);
  });
  it('labels overdue and days-left requests', () => {
    const now = Date.parse('2026-02-10T12:00:00Z');
    expect(dueLabel('2025-12-01', now)).toBe('Received 2025-12-01, due 2026-01-15 (OVERDUE by 26 days)');
    expect(dueLabel('2026-01-01', now)).toBe('Received 2026-01-01, due 2026-02-15 (5 days left)');
  });
  it('renders the page with the overdue request', async () => {
    const out = html(await PrivacyRequestsPage());
    expect(out).toContain('old@x.com');
    expect(out).toContain('OVERDUE');
    expect(out).toContain('To answer (2)');
    expect(out).toContain('Answered (1)');
  });
  it('labels web-form requests and offers the delete button only on open delete requests', async () => {
    sqlite.exec(`INSERT INTO privacy_requests (id, email, request_type, received_at, status, source)
      VALUES (4, 'web@x.com', 'delete', '2026-02-01', 'open', 'web')`);
    const out = html(await PrivacyRequestsPage());
    expect(out).toContain('web@x.com');
    expect(out).toContain('from your site, email confirmed');
    // open delete requests: #2 (logged by hand) and #4 (web); the open export #1 has none
    expect(out.match(/Delete this person(&#x27;|&rsquo;|\u2019|’)s data/g)).toHaveLength(2);
  });
  it('shows a message, not a crash, when migration 0035 is not applied', async () => {
    sqlite.exec('DROP TABLE privacy_requests');
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const loaded = await loadPrivacyRequests(d1(sqlite));
    expect(loaded.ok).toBe(false);
    const out = html(await PrivacyRequestsPage());
    expect(out).toContain('0035_privacy_requests.sql');
    spy.mockRestore();
  });
});
