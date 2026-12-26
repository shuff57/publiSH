import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { openMemoryDb, d1, type DatabaseSync } from '../helpers/sqlite-d1';

let sqlite: DatabaseSync;
let session: unknown;
const sendStatusUpdate = vi.fn();
const createRefund = vi.fn();

vi.mock('@/lib/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/db')>()),
  getD1: () => d1(sqlite),
}));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));
vi.mock('@/lib/email/send', () => ({
  sendStatusUpdate: (...a: unknown[]) => sendStatusUpdate(...a),
}));
vi.mock('@/lib/stripe', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/stripe')>()),
  createRefund: (...a: unknown[]) => createRefund(...a),
}));

import { PATCH as patchOrder } from '@/app/api/admin/orders/[id]/route';
import { POST as refund } from '@/app/api/admin/orders/[id]/refund/route';
import { POST as createRequest } from '@/app/api/admin/privacy-requests/route';
import { PATCH as completeRequest } from '@/app/api/admin/privacy-requests/[id]/route';
import { ageInDays, delayNoticeDue } from '@/lib/admin-orders';
import { dueDate, daysLeft, createPrivacyRequest } from '@/lib/privacy-requests';
import { statusUpdate } from '@/lib/email/templates/status-update';

const rows = (sql: string) => sqlite.prepare(sql).all();
const json = (body: unknown) => new Request('http://x', { headers: { origin: 'http://localhost' }, method: 'POST', body: JSON.stringify(body) });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const order = () => rows('SELECT * FROM orders WHERE id = 1')[0];

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  }
  sqlite.exec(`
    INSERT INTO customers (id, name, email, password_hash, salt) VALUES (1, 'Ann', 'ann@x.com', 'h', 's');
    INSERT INTO products (id, slug, name, price, stock_qty) VALUES (900, 'p900', 'Tee', 10, 3);
    INSERT INTO orders (id, customer_id, status, total_amount, stripe_payment_intent_id)
      VALUES (1, 1, 'pending', 30, 'pi_1');
    INSERT INTO orders (id, customer_id, status, total_amount) VALUES (2, 1, 'pending_payment', 10);
    INSERT INTO order_items (order_id, product_id, quantity, unit_price) VALUES (1, 900, 2, 15);
    INSERT INTO stock_movements (product_id, delta, reason, order_id) VALUES (900, -2, 'order:1', 1);
  `);
  session = { user: { role: 'admin' } };
  sendStatusUpdate.mockReset();
  sendStatusUpdate.mockResolvedValue({ success: true });
  createRefund.mockReset();
  createRefund.mockResolvedValue({ id: 're_1', status: 'succeeded', amount: 0 });
});

describe('admin routes require an admin', () => {
  it('401 for no session and for a customer', async () => {
    for (const s of [null, { user: { role: 'customer' } }]) {
      session = s;
      expect((await patchOrder(json({ status: 'processing' }), ctx('1'))).status).toBe(401);
      expect((await refund(json({}), ctx('1'))).status).toBe(401);
      expect((await createRequest(json({}))).status).toBe(401);
      expect((await completeRequest(json({}), ctx('1'))).status).toBe(401);
    }
    expect(sendStatusUpdate).not.toHaveBeenCalled();
    expect(createRefund).not.toHaveBeenCalled();
  });
});

describe('PATCH /api/admin/orders/[id]', () => {
  it('sends edited instructions with just the pickup notification', async () => {
    sqlite.exec("UPDATE orders SET fulfillment = 'pickup' WHERE id = 1");
    const res = await patchOrder(json({ status: 'ready_for_pickup', pickupInstructions: '  Come at noon  ' }), ctx('1'));
    expect(res.status).toBe(200);
    expect(sendStatusUpdate.mock.calls[0][0].pickupDetails).toBe('Come at noon');
    await patchOrder(json({ status: 'delivered' }), ctx('1'));
    expect(sendStatusUpdate.mock.calls[1][0]).toMatchObject({ newStatus: 'delivered', pickup: true });
    expect(sendStatusUpdate.mock.calls[1][0]).not.toHaveProperty('pickupDetails');
  });

  it('rejects invalid instructions before changing the order or sending email', async () => {
    sqlite.exec("UPDATE orders SET fulfillment = 'pickup' WHERE id = 1");
    for (const pickupInstructions of [false, ' ', 'a'.repeat(1001)]) {
      const res = await patchOrder(json({ status: 'ready_for_pickup', pickupInstructions }), ctx('1'));
      expect(res.status).toBe(400);
    }
    expect(order().status).toBe('pending');
    expect(sendStatusUpdate).not.toHaveBeenCalled();
  });

  it('saves a status change and emails the customer through sendStatusUpdate', async () => {
    const res = await patchOrder(json({ status: 'processing' }), ctx('1'));
    expect(res.status).toBe(200);
    expect(order().status).toBe('processing');
    expect(sendStatusUpdate).toHaveBeenCalledTimes(1);
    expect(sendStatusUpdate.mock.calls[0][0]).toMatchObject({
      customer: { email: 'ann@x.com' },
      newStatus: 'processing',
    });
  });

  it('requires carrier and tracking to mark shipped, then sends them in the email', async () => {
    const bad = await patchOrder(json({ status: 'shipped', carrier: 'USPS' }), ctx('1'));
    expect(bad.status).toBe(400);
    expect(order().status).toBe('pending');
    expect(sendStatusUpdate).not.toHaveBeenCalled();

    const ok = await patchOrder(json({ status: 'shipped', carrier: ' USPS ', tracking: '9400 1' }), ctx('1'));
    expect(ok.status).toBe(200);
    expect(order()).toMatchObject({ status: 'shipped', tracking_carrier: 'USPS', tracking_number: '9400 1' });
    expect(sendStatusUpdate.mock.calls[0][0].order).toMatchObject({ trackingCarrier: 'USPS', trackingNumber: '9400 1' });
  });

  it('sends no email when only tracking changes or the status is unchanged', async () => {
    await patchOrder(json({ status: 'shipped', carrier: 'USPS', tracking: 'A' }), ctx('1'));
    sendStatusUpdate.mockClear();
    const res = await patchOrder(json({ status: 'shipped', tracking: 'B' }), ctx('1'));
    expect(res.status).toBe(200);
    expect(order().tracking_number).toBe('B');
    expect(sendStatusUpdate).not.toHaveBeenCalled();
  });

  it('keeps the change and reports it when the email fails', async () => {
    sendStatusUpdate.mockResolvedValue({ success: false, error: 'boom' });
    const res = await patchOrder(json({ status: 'processing' }), ctx('1'));
    const body = (await res.json()) as { data: { email: unknown } };
    expect(body.data.email).toEqual({ sent: false, error: 'boom' });
    expect(order().status).toBe('processing');
  });

  it('rejects unknown statuses, unpaid orders, missing orders and refunded without a refund', async () => {
    expect((await patchOrder(json({ status: 'lost' }), ctx('1'))).status).toBe(400);
    expect((await patchOrder(json({ status: 'processing' }), ctx('2'))).status).toBe(409);
    expect((await patchOrder(json({ status: 'processing' }), ctx('99'))).status).toBe(404);
    expect((await patchOrder(json({ status: 'refunded' }), ctx('1'))).status).toBe(400);
    expect((await patchOrder(json({ carrier: 'x'.repeat(41) }), ctx('1'))).status).toBe(400);
    expect(order().status).toBe('pending');
  });
});

describe('POST /api/admin/orders/[id]/refund', () => {
  it('refunds in full: Stripe call, refunded_amount, status, email', async () => {
    const res = await refund(json({}), ctx('1'));
    expect(res.status).toBe(200);
    expect(createRefund).toHaveBeenCalledWith({
      paymentIntentId: 'pi_1',
      amountCents: 3000,
      idempotencyKey: 'refund-order-1-0-3000',
    });
    expect(order()).toMatchObject({ status: 'refunded', refunded_amount: 30 });
    expect(sendStatusUpdate.mock.calls[0][0].newStatus).toBe('refunded');
    // stock untouched unless asked
    expect(rows('SELECT stock_qty FROM products WHERE id = 900')[0].stock_qty).toBe(3);
  });

  it('records the refund but leaves the status alone when it changed during the Stripe call', async () => {
    createRefund.mockImplementationOnce(async () => {
      sqlite.exec(`UPDATE orders SET status = 'shipped' WHERE id = 1`);
      return { id: 're_1', status: 'succeeded', amount: 0 };
    });
    const res = await refund(json({}), ctx('1'));
    expect(res.status).toBe(200);
    expect(order()).toMatchObject({ status: 'shipped', refunded_amount: 30 });
  });

  it('partial refunds accumulate in dollars, keep the status, send the partial-refund email, then cap at the remainder', async () => {
    let res = await refund(json({ amount: 10.5 }), ctx('1'));
    expect(res.status).toBe(200);
    expect(order()).toMatchObject({ status: 'pending', refunded_amount: 10.5 });
    expect(sendStatusUpdate).toHaveBeenCalledTimes(1);
    expect(sendStatusUpdate.mock.calls[0][0].partialRefund).toEqual({ amount: 10.5, totalRefunded: 10.5 });

    res = await refund(json({ amount: 19.51 }), ctx('1'));
    expect(res.status).toBe(400);
    expect(createRefund).toHaveBeenCalledTimes(1);

    res = await refund(json({}), ctx('1'));
    expect(createRefund).toHaveBeenLastCalledWith(expect.objectContaining({ amountCents: 1950 }));
    expect(order()).toMatchObject({ status: 'refunded', refunded_amount: 30 });
    expect((await refund(json({}), ctx('1'))).status).toBe(409);
  });

  it('matches what the charge.refunded webhook writes (dollars, cumulative)', async () => {
    // webhook: refunded_amount = charge.amount_refunded / 100
    await refund(json({ amount: 12.34 }), ctx('1'));
    expect(order().refunded_amount).toBe(1234 / 100);
  });

  it('restocks once on a full refund and refuses a partial restock or a repeat', async () => {
    expect((await refund(json({ amount: 5, restock: true }), ctx('1'))).status).toBe(400);
    expect(createRefund).not.toHaveBeenCalled();

    const res = await refund(json({ restock: true }), ctx('1'));
    expect(((await res.json()) as { data: { restockedUnits: number } }).data.restockedUnits).toBe(2);
    expect(rows('SELECT stock_qty FROM products WHERE id = 900')[0].stock_qty).toBe(5);
    expect(rows(`SELECT delta, reason FROM stock_movements WHERE reason = 'refund:1'`)).toEqual([
      { delta: 2, reason: 'refund:1' },
    ]);

    // a second order of the same shape that was already restored by cancellation
    sqlite.exec(`
      INSERT INTO orders (id, customer_id, status, total_amount, stripe_payment_intent_id) VALUES (3, 1, 'pending', 10, 'pi_3');
      INSERT INTO stock_movements (product_id, delta, reason, order_id) VALUES (900, -1, 'order:3', 3), (900, 1, 'cancel:3', 3);
    `);
    expect((await refund(json({ restock: true }), ctx('3'))).status).toBe(409);
  });

  it('changes nothing when Stripe refuses', async () => {
    createRefund.mockRejectedValue(new Error('Stripe 400: nope'));
    const res = await refund(json({ restock: true }), ctx('1'));
    expect(res.status).toBe(502);
    expect(order()).toMatchObject({ status: 'pending', refunded_amount: 0 });
    expect(rows('SELECT stock_qty FROM products WHERE id = 900')[0].stock_qty).toBe(3);
    expect(sendStatusUpdate).not.toHaveBeenCalled();
  });

  it('rejects unpaid orders, orders without a payment, missing orders and bad amounts', async () => {
    expect((await refund(json({}), ctx('2'))).status).toBe(409);
    sqlite.exec(`INSERT INTO orders (id, customer_id, status, total_amount) VALUES (4, 1, 'pending', 10)`);
    expect((await refund(json({}), ctx('4'))).status).toBe(409);
    expect((await refund(json({}), ctx('99'))).status).toBe(404);
    for (const amount of [0, -1, 'ten', 31]) {
      expect((await refund(json({ amount }), ctx('1'))).status).toBe(400);
    }
    expect(createRefund).not.toHaveBeenCalled();
  });

  it('allows status refunded by hand once a refund is recorded (dashboard refund)', async () => {
    sqlite.exec(`UPDATE orders SET refunded_amount = 30 WHERE id = 1`);
    const res = await patchOrder(json({ status: 'refunded' }), ctx('1'));
    expect(res.status).toBe(200);
    expect(order().status).toBe('refunded');
  });
});

describe('order age helpers', () => {
  const now = Date.parse('2026-02-01T00:00:00Z');
  it('counts whole days from a SQLite UTC timestamp', () => {
    expect(ageInDays('2026-01-01 00:00:00', now)).toBe(31);
    expect(ageInDays('garbage', now)).toBe(0);
  });
  it('flags only paid, unshipped orders at 21 days', () => {
    expect(delayNoticeDue('processing', '2026-01-11 00:00:00', now)).toBe(true);
    expect(delayNoticeDue('processing', '2026-01-12 00:00:00', now)).toBe(false);
    expect(delayNoticeDue('shipped', '2025-12-01 00:00:00', now)).toBe(false);
    expect(delayNoticeDue('refunded', '2025-12-01 00:00:00', now)).toBe(false);
  });
});

describe('refunded status email', () => {
  it('says the order was refunded and keeps the Returns link', () => {
    const e = statusUpdate({
      customer: { name: 'A', email: 'a@x.com' },
      order: { id: 5, trackingCarrier: null, trackingNumber: null },
      newStatus: 'refunded',
      trackingUrl: 'https://example.com/orders/5',
    });
    expect(e.subject).toContain('refunded');
    expect(e.text).toContain('Returns: ');
  });
});

describe('privacy requests', () => {
  it('computes the 45-day due date from the day the request arrived', () => {
    expect(dueDate('2026-01-01')).toBe('2026-02-15');
    const now = Date.parse('2026-02-10T12:00:00Z');
    expect(daysLeft('2026-01-01', now)).toBe(5);
    expect(daysLeft('2025-12-01', now)).toBeLessThan(0);
  });

  it('logs a request (normalized email, default date) and marks it done once', async () => {
    const res = await createRequest(json({ email: ' Bob@X.com ', type: 'export', details: ' please ' }));
    expect(res.status).toBe(201);
    const row = rows('SELECT * FROM privacy_requests')[0];
    expect(row).toMatchObject({ email: 'bob@x.com', request_type: 'export', details: 'please', status: 'open' });
    expect(row.received_at).toBe(new Date().toISOString().slice(0, 10));

    const done = await completeRequest(json({ note: 'sent copy' }), ctx(String(row.id)));
    expect(done.status).toBe(200);
    expect(rows('SELECT status, completed_note FROM privacy_requests')[0]).toEqual({ status: 'done', completed_note: 'sent copy' });
    expect((await completeRequest(json({}), ctx(String(row.id)))).status).toBe(404);
  });

  it('rejects a bad email, type, or a future/invalid received date', async () => {
    const db = d1(sqlite);
    const now = Date.parse('2026-02-01T00:00:00Z');
    for (const bad of [
      { email: 'nope', type: 'export' },
      { email: 'a@b.co', type: 'sell' },
      { email: 'a@b.co', type: 'delete', receivedAt: '2026-03-01' },
      { email: 'a@b.co', type: 'delete', receivedAt: '2026-02-30' },
      { email: 'a@b.co', type: 'delete', details: 'x'.repeat(2001) },
    ]) {
      expect((await createPrivacyRequest(db, bad, now)).ok).toBe(false);
    }
    expect(rows('SELECT * FROM privacy_requests')).toEqual([]);
    const ok = await createPrivacyRequest(db, { email: 'a@b.co', type: 'delete', receivedAt: '2026-01-05' }, now);
    expect(ok.ok).toBe(true);
  });
});
