import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { openMemoryDb, d1, type DatabaseSync } from '../helpers/sqlite-d1';

let sqlite: DatabaseSync;
const createRefund = vi.fn();
const sendEmail = vi.fn();

vi.mock('@/lib/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/db')>()),
  getD1: () => d1(sqlite),
}));
vi.mock('@/lib/auth/config', () => ({ auth: async () => ({ user: { role: 'admin' } }) }));
vi.mock('@/lib/email/transport', () => ({ sendEmail: (...a: unknown[]) => sendEmail(...a) }));
vi.mock('@/lib/stripe', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/stripe')>()),
  createRefund: (...a: unknown[]) => createRefund(...a),
}));

import { refundOrder, emailStatusUpdate } from '@/lib/admin-orders';
import { recordChargeRefund } from '@/lib/refund-record';
import { orderViewUrl } from '@/lib/email/send';
import { POST as refund } from '@/app/api/admin/orders/[id]/refund/route';
import { PATCH as patchOrder } from '@/app/api/admin/orders/[id]/route';

const root = process.cwd();
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const req = (body: unknown) => new Request('http://x', { headers: { origin: 'http://localhost' }, method: 'POST', body: JSON.stringify(body) });

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(root, 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  }
  sqlite.exec(`
    INSERT INTO customers (id, name, email, password_hash, salt) VALUES (1, 'Ann', 'ann@x.com', 'h', 's');
    INSERT INTO orders (id, customer_id, status, total_amount, stripe_payment_intent_id, view_token, created_at)
      VALUES (1, 1, 'processing', 30, 'pi_1', 'tok123', '2020-01-01 00:00:00'),
             (2, 1, 'cancelled', 20, 'pi_2', 'tok2', '2020-01-01 00:00:00'),
             (3, 1, 'processing', 20, 'pi_3', NULL, '2020-01-01 00:00:00');
  `);
  createRefund.mockReset();
  createRefund.mockResolvedValue({ id: 're_1', status: 'succeeded', amount: 0 });
  sendEmail.mockReset();
  sendEmail.mockResolvedValue({ success: true });
});

describe('status email link works for guests', () => {
  it('orderViewUrl carries the view token, encoded, and falls back to the bare link', () => {
    expect(orderViewUrl(7, 'a b')).toMatch(/\/orders\/7\?view=a%20b$/);
    expect(orderViewUrl(7, null)).toMatch(/\/orders\/7$/);
  });
  it('the email sent for a status change contains ?view=<token>', async () => {
    expect(await emailStatusUpdate(1)).toEqual({ sent: true });
    expect(sendEmail.mock.calls[0][0].html).toContain('/orders/1?view=tok123');
  });
  it('an order with a cleared token still sends (bare link)', async () => {
    await emailStatusUpdate(3);
    expect(sendEmail.mock.calls[0][0].html).toContain('/orders/3"');
  });
});

describe('refund idempotency when the webhook lands after a failed save', () => {
  it('a stale screen (expectedRefunded differs from the database) is refused and Stripe is not called', async () => {
    // First press: Stripe accepted $10, saving failed; then the webhook recorded it.
    await recordChargeRefund(d1(sqlite), 'pi_1', 1000);
    const r = await refundOrder(d1(sqlite), 1, { amount: 10, expectedRefunded: 0 });
    expect(r).toMatchObject({ ok: false, status: 409 });
    expect((r as { error: string }).error).toMatch(/Nothing was sent to Stripe/);
    expect(createRefund).not.toHaveBeenCalled();
  });
  it('webhook has not landed: same figure, same amount reuses the same Stripe key', async () => {
    await refundOrder(d1(sqlite), 1, { amount: 10, expectedRefunded: 0 });
    sqlite.exec(`UPDATE orders SET refunded_amount = 0 WHERE id = 1`); // the save was lost
    await refundOrder(d1(sqlite), 1, { amount: 10, expectedRefunded: 0 });
    const keys = createRefund.mock.calls.map((c) => (c[0] as { idempotencyKey: string }).idempotencyKey);
    expect(keys[0]).toBe(keys[1]);
  });
  it('rejects a non-numeric expectedRefunded', async () => {
    expect(await refundOrder(d1(sqlite), 1, { expectedRefunded: 'x' })).toMatchObject({ ok: false, status: 400 });
  });
  it('RefundForm sends the figure it displayed', () => {
    expect(readFileSync(path.join(root, 'app/(admin)/admin/orders/[id]/RefundForm.tsx'), 'utf8')).toContain(
      'expectedRefunded: refunded'
    );
  });
});

describe('never-paid cancelled order', () => {
  it('has nothing to refund and Stripe is not called', async () => {
    const r = await refundOrder(d1(sqlite), 2, {});
    expect(r).toMatchObject({ ok: false, status: 409 });
    expect((r as { error: string }).error).toMatch(/never paid/);
    expect(createRefund).not.toHaveBeenCalled();
  });
});

describe('partial refund email and pending', () => {
  it('a partial refund through the button emails the amount and the running total', async () => {
    const res = await refund(req({ amount: 10 }), ctx('1'));
    const json = (await res.json()) as { data: { email: unknown } };
    expect(json.data.email).toEqual({ sent: true });
    const mail = sendEmail.mock.calls[0][0];
    expect(mail.subject).toMatch(/Partial refund issued/);
    expect(mail.html).toContain('$10.00');
    expect(mail.html).toContain('/orders/1?view=tok123');
  });
  it('a full refund still sends the "refunded" email', async () => {
    await refund(req({}), ctx('1'));
    expect(sendEmail.mock.calls[0][0].subject).toMatch(/Order refunded/);
  });
  it('moving a status back to pending saves but sends no email', async () => {
    const res = await patchOrder(
      new Request('http://x', { headers: { origin: 'http://localhost' }, method: 'PATCH', body: JSON.stringify({ status: 'pending' }) }),
      ctx('1')
    );
    expect(((await res.json()) as { data: unknown }).data).toMatchObject({ status: 'pending', email: null });
    expect(sendEmail).not.toHaveBeenCalled();
  });
});
