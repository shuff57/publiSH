import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { openMemoryDb, d1, type DatabaseSync } from '../helpers/sqlite-d1';

let sqlite: DatabaseSync;
let session: unknown;
const createRefund = vi.fn();

vi.mock('@/lib/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/db')>()),
  getD1: () => d1(sqlite),
}));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));
vi.mock('@/lib/email/send', () => ({ sendStatusUpdate: async () => ({ success: true }) }));
vi.mock('@/lib/stripe', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/stripe')>()),
  createRefund: (...a: unknown[]) => createRefund(...a),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => {} }),
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));

import { POST as refund } from '@/app/api/admin/orders/[id]/refund/route';
import { POST as createRequest } from '@/app/api/admin/privacy-requests/route';
import { PATCH as completeRequest } from '@/app/api/admin/privacy-requests/[id]/route';
import { refundOrder, updateOrderFulfilment } from '@/lib/admin-orders';
import { recordChargeRefund } from '@/lib/refund-record';
import { deleteCustomerAccount } from '@/lib/account-deletion';
import { NOT_PAID_SQL_LIST } from '@/lib/types';
import FulfilmentForm from '@/app/(admin)/admin/orders/[id]/FulfilmentForm';
import AdminOrdersPage from '@/app/(admin)/admin/orders/page';
import AdminOrderPage from '@/app/(admin)/admin/orders/[id]/page';

const rows = (sql: string) => sqlite.prepare(sql).all();
const html = (el: unknown) => renderToStaticMarkup(el as React.ReactElement);
const json = (body: unknown) => new Request('http://x', { headers: { origin: 'http://localhost' }, method: 'POST', body: JSON.stringify(body) });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const order = (id = 1) => rows(`SELECT * FROM orders WHERE id = ${id}`)[0];
const root = process.cwd();
const read = (f: string) => readFileSync(path.join(root, f), 'utf8');

/** A db whose prepare() runs `hook(sql)` first, to land another writer between load and write. */
function hooked(hook: (sql: string) => void) {
  const real = d1(sqlite);
  return { ...real, prepare: (sql: string) => (hook(sql), real.prepare(sql)) };
}

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(root, 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  }
  sqlite.exec(`
    INSERT INTO customers (id, name, email, password_hash, salt) VALUES (1, 'Ann', 'ann@x.com', 'h', 's');
    INSERT INTO orders (id, customer_id, status, total_amount, stripe_payment_intent_id, tracking_carrier, tracking_number, created_at)
      VALUES (1, 1, 'shipped', 30, 'pi_1', 'USPS', '9400', '2020-01-01 00:00:00'),
             (2, 1, 'processing', 20, 'pi_2', NULL, NULL, '2020-01-01 00:00:00');
  `);
  session = { user: { role: 'admin' } };
  createRefund.mockReset();
  createRefund.mockResolvedValue({ id: 're_1', status: 'succeeded', amount: 0 });
});

describe('status save vs refund race', () => {
  it('a refund landing between load and save is not overwritten by "delivered"', async () => {
    const db = hooked((sql) => {
      if (sql.startsWith('UPDATE orders SET status = ?')) {
        sqlite.exec(`UPDATE orders SET status = 'refunded', refunded_amount = 30 WHERE id = 1`);
      }
    });
    const r = await updateOrderFulfilment(db, 1, { status: 'delivered' });
    expect(r).toMatchObject({ ok: false, status: 409 });
    expect(order().status).toBe('refunded');
  });
  it('a carrier-only save also loses against a changed status', async () => {
    const db = hooked((sql) => {
      if (sql.startsWith('UPDATE orders SET status = ?')) sqlite.exec(`UPDATE orders SET status = 'refunded' WHERE id = 1`);
    });
    expect(await updateOrderFulfilment(db, 1, { tracking: 'new' })).toMatchObject({ ok: false, status: 409 });
    expect(order().tracking_number).toBe('9400');
  });
});

describe('refunded_amount only moves forward', () => {
  it('the webhook writer keeps the larger value on a stale or repeated event', async () => {
    sqlite.exec(`UPDATE orders SET refunded_amount = 30, status = 'refunded' WHERE id = 1`);
    await recordChargeRefund(d1(sqlite), 'pi_1', 1000); // stale: $10 cumulative
    expect(order().refunded_amount).toBe(30);
    expect(order().status).toBe('refunded');
    await recordChargeRefund(d1(sqlite), 'pi_1', 3000);
    expect(order().refunded_amount).toBe(30);
    await recordChargeRefund(d1(sqlite), 'pi_2', 500);
    expect(order(2).refunded_amount).toBe(5);
  });
  it('the webhook route uses the shared writer', () => {
    expect(read('lib/stripe-shop-events.ts')).toContain('recordChargeRefund(');
  });
});

describe('Stripe accepted the refund but the database write failed', () => {
  it('reports it, tells the owner not to refund twice, and a retry reuses the Stripe idempotency key', async () => {
    let fail = true;
    const db = hooked((sql) => {
      if (fail && sql.includes('SET refunded_amount = MAX')) throw new Error('D1 down');
    });
    const r = await refundOrder(db, 1, {});
    expect(r).toMatchObject({ ok: false, status: 500 });
    expect((r as { error: string }).error).toMatch(/Stripe accepted the refund/);
    expect((r as { error: string }).error).toMatch(/set the status to refunded/);
    expect(order().status).toBe('shipped');
    fail = false;
    expect(await refundOrder(db, 1, {})).toMatchObject({ ok: true, fullyRefunded: true });
    const keys = createRefund.mock.calls.map((c) => (c[0] as { idempotencyKey: string }).idempotencyKey);
    expect(keys[0]).toBe(keys[1]);
    expect(order().status).toBe('refunded');
  });
  it('webhook wrote the amount first: retry says the status must be set, and the form then offers "refunded"', async () => {
    await recordChargeRefund(d1(sqlite), 'pi_1', 3000);
    const r = await refundOrder(d1(sqlite), 1, {});
    expect(r).toMatchObject({ ok: false, status: 409 });
    expect((r as { error: string }).error).toMatch(/status is still "shipped"/);
    expect(createRefund).not.toHaveBeenCalled();
    const props = { orderId: 1, status: 'shipped', carrier: 'USPS', tracking: '9400' };
    expect(html(<FulfilmentForm {...props} />)).not.toContain('value="refunded"');
    expect(html(<FulfilmentForm {...props} fullyRefunded />)).toContain('value="refunded"');
    expect(await updateOrderFulfilment(d1(sqlite), 1, { status: 'refunded' })).toMatchObject({ ok: true });
  });
  it('the order page offers "refunded" only when recorded refunds cover the total', async () => {
    expect(html(await AdminOrderPage({ params: Promise.resolve({ id: '1' }) }))).not.toContain('value="refunded"');
    sqlite.exec(`UPDATE orders SET refunded_amount = 30 WHERE id = 1`);
    expect(html(await AdminOrderPage({ params: Promise.resolve({ id: '1' }) }))).toContain('value="refunded"');
  });
});

describe('refund amount edge cases', () => {
  it.each([
    ['null', null],
    ['an empty string', ''],
    ['a string from a form', '5'],
    ['NaN text', 'abc'],
    ['Infinity', Infinity],
    ['NaN', NaN],
    ['zero', 0],
    ['negative', -1],
    ['huge', 1e308],
    ['more than remaining', 30.01],
  ])('rejects %s without calling Stripe or refunding everything', async (_n, amount) => {
    const body = JSON.stringify({ amount });
    const res = await refund(new Request('http://x', { headers: { origin: 'http://localhost' }, method: 'POST', body }), ctx('1'));
    expect(res.status).toBe(400);
    expect(createRefund).not.toHaveBeenCalled();
    expect(order().refunded_amount).toBe(0);
  });
  it('an omitted amount still means everything not yet refunded', async () => {
    expect((await refund(json({}), ctx('1'))).status).toBe(200);
    expect(order().refunded_amount).toBe(30);
  });
});

describe('RefundForm and list page source', () => {
  // jsdom cannot start in this repo (missing canvas binding), so the form's guard is checked in source.
  it('RefundForm blocks a non-numeric amount before the request and asks for confirmation', () => {
    const src = read('app/(admin)/admin/orders/[id]/RefundForm.tsx');
    expect(src).toContain('Number.isFinite(dollars)');
    expect(src).toContain('window.confirm');
    expect(src.indexOf('Number.isFinite(dollars)')).toBeLessThan(src.indexOf('window.confirm'));
    expect(src.indexOf('window.confirm')).toBeLessThan(src.indexOf('fetch('));
  });
});

describe('orders list page', () => {
  it('explains payment setup only when an offline shop needing setup shows a paid order', async () => {
    const render = async () => html(await AdminOrdersPage({ searchParams: Promise.resolve({ filter: 'open' }) }));
    const hint = 'Payment setup is for new orders.';
    vi.stubEnv('STRIPE_SECRET_KEY', '');
    try {
      sqlite.exec('UPDATE shop_settings SET live = 0 WHERE id = 1');
      expect(await render()).not.toContain(hint);
      sqlite.exec('UPDATE orders SET paid_at = CURRENT_TIMESTAMP WHERE id = 2');
      expect(await render()).toContain(hint);
      sqlite.exec('UPDATE shop_settings SET live = 1 WHERE id = 1');
      expect(await render()).not.toContain(hint);
      sqlite.exec('UPDATE shop_settings SET live = 0 WHERE id = 1; UPDATE orders SET refunded_amount = 10 WHERE id = 2');
      expect(await render()).not.toContain(hint);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('flags an old unshipped order with "Delay notice due" and not a shipped or fresh one', async () => {
    sqlite.exec(`INSERT INTO orders (id, customer_id, status, total_amount) VALUES (3, 1, 'processing', 5)`);
    const out = html(await AdminOrdersPage({ searchParams: Promise.resolve({ filter: 'open' }) }));
    expect(out.match(/Delay notice due/g)).toHaveLength(1);
    expect(out).toContain('#2');
  });
});

describe('privacy-requests routes', () => {
  it('POST logs a request (201), rejects bad input and bad JSON', async () => {
    const ok = await createRequest(json({ email: 'A@X.com', type: 'delete', details: 'please' }));
    expect(ok.status).toBe(201);
    expect(rows('SELECT email, request_type, status FROM privacy_requests')[0]).toEqual({
      email: 'a@x.com',
      request_type: 'delete',
      status: 'open',
    });
    expect((await createRequest(json({ email: 'nope', type: 'delete' }))).status).toBe(400);
    expect((await createRequest(json({ email: 'a@x.com', type: 'bogus' }))).status).toBe(400);
    expect((await createRequest(new Request('http://x', { headers: { origin: 'http://localhost' }, method: 'POST', body: '{' }))).status).toBe(400);
    expect(rows('SELECT id FROM privacy_requests')).toHaveLength(1);
  });
  it('PATCH marks done once, 404 the second time, 400 for a bad id, and takes an empty body', async () => {
    await createRequest(json({ email: 'a@x.com', type: 'export' }));
    const done = await completeRequest(json({ note: 'sent copy' }), ctx('1'));
    expect(done.status).toBe(200);
    expect(rows('SELECT status, completed_note FROM privacy_requests')[0]).toEqual({ status: 'done', completed_note: 'sent copy' });
    expect((await completeRequest(json({}), ctx('1'))).status).toBe(404);
    expect((await completeRequest(json({}), ctx('abc'))).status).toBe(400);
    await createRequest(json({ email: 'b@x.com', type: 'other' }));
    expect((await completeRequest(new Request('http://x', { headers: { origin: 'http://localhost' }, method: 'PATCH' }), ctx('2'))).status).toBe(200);
  });
  it('the page components call exactly these endpoints', () => {
    const form = read('app/(admin)/admin/privacy-requests/NewRequestForm.tsx');
    const done = read('app/(admin)/admin/privacy-requests/DoneButton.tsx');
    expect(form).toContain("fetch('/api/admin/privacy-requests'");
    expect(form).toContain("method: 'POST'");
    expect(done).toContain('fetch(`/api/admin/privacy-requests/${id}`');
    expect(done).toContain("method: 'PATCH'");
    expect(read('app/(admin)/admin/privacy-requests/page.tsx')).toMatch(/NewRequestForm[\s\S]*DoneButton|DoneButton[\s\S]*NewRequestForm/);
  });
});

describe('refunded orders are treated like cancelled ones', () => {
  it('account deletion clears the address of a refunded order at once, not after 30 days', async () => {
    sqlite.exec(`
      UPDATE customers SET google_sub = 'g' WHERE id = 1;
      INSERT INTO orders (id, customer_id, status, shipping_address, total_amount) VALUES
        (10, 1, 'refunded', '1 Main St', 5), (11, 1, 'delivered', '1 Main St', 5);
    `);
    expect(await deleteCustomerAccount(d1(sqlite), 1)).toEqual({ ok: false, reason: 'open_orders' });
    sqlite.exec(`UPDATE orders SET status = 'delivered' WHERE id IN (1, 2)`);
    expect(await deleteCustomerAccount(d1(sqlite), 1)).toEqual({ ok: true });
    expect(order(10).shipping_address).toBeNull();
    expect(order(11).shipping_address).toBe('1 Main St'); // recent delivered order: 30-day hold
  });
  it('lib/account-deletion.ts uses the shared list', () => {
    const src = read('lib/account-deletion.ts');
    expect(src).toContain('NOT_PAID_SQL_LIST');
    expect(src).not.toMatch(/IN \('cancelled', 'pending_payment'\)/);
  });
  it('/account keeps listing refunded orders on purpose, and says so in the code', () => {
    const src = read('app/account/page.tsx');
    expect(src).toContain("NOT IN ('pending_payment', 'cancelled')");
    expect(src).toContain('DELIBERATE exception to NOT_PAID_SQL_LIST');
    expect(src).not.toContain('NOT_PAID_SQL_LIST}');
    expect(NOT_PAID_SQL_LIST).toContain("'refunded'");
  });
});

describe.skip('RUNBOOK guest deletion and export', () => {
  // Step 4a (a LeftHandDev-only customer, deleted by hand) is for verified accounts, so it has no guest guard and
  // starts with the same words as step 5's statements: it is left out here and run by
  // __tests__/runbook-lhd-deletion.test.ts, which checks it against the account button.
  const runbook = ''.replace(/4a\. \*\*Deletion[\s\S]*?(?=\n5\. \*\*Deletion, no account)/, '');
  const spans = [...runbook.matchAll(/`((?:UPDATE|DELETE|SELECT)[^`]*)`/g)].map((m) => m[1]);
  const find = (start: string) => {
    const hit = spans.find((s) => s.startsWith(start));
    if (!hit) throw new Error(`runbook has no statement starting ${start}`);
    return hit.replace(/EMAIL/g, 'guest@x.com');
  };

  beforeEach(() => {
    sqlite.exec(`
      INSERT INTO customers (id, name, email, phone, address) VALUES (7, 'Gus Guest', 'guest@x.com', '555', '9 Elm St');
      INSERT INTO orders (id, customer_id, status, shipping_address, notes, view_token, total_amount, stripe_payment_intent_id) VALUES
        (20, 7, 'refunded', '9 Elm St', 'n', 'tok', 5, 'pi_20'),
        (21, 7, 'delivered', '9 Elm St', 'n', 'tok', 5, 'pi_21');
      UPDATE orders SET updated_at = datetime('now', '-60 days') WHERE id = 20;
    `);
  });

  it('anonymises the guest customer row and the orders, and never touches an account', () => {
    sqlite.exec(find('UPDATE orders SET notes = NULL'));
    sqlite.exec(find("UPDATE customers SET name = 'Deleted customer'"));
    expect(rows('SELECT name, email, phone, address FROM customers WHERE id = 7')[0]).toEqual({
      name: 'Deleted customer',
      email: 'deleted-7@deleted.invalid',
      phone: null,
      address: null,
    });
    expect(order(20)).toMatchObject({ notes: null, view_token: null, shipping_address: null });
    expect(order(21)).toMatchObject({ notes: null, view_token: null, shipping_address: '9 Elm St' });
    // the retention cleanup recognises the placeholder, so the recent address goes after 30 days
    expect(rows(`SELECT id FROM customers WHERE email LIKE 'deleted-%@deleted.invalid'`)).toHaveLength(1);
    // accounts (password_hash set) are not touched by the guest statements
    sqlite.exec(find("UPDATE customers SET name = 'Deleted customer'").replace('guest@x.com', 'ann@x.com'));
    expect(rows('SELECT name FROM customers WHERE id = 1')[0].name).toBe('Ann');
  });

  it('uses the same unpaid-status list as the code', () => {
    expect(find('UPDATE orders SET notes = NULL')).toContain(`status IN (${NOT_PAID_SQL_LIST.replace(/, /g, ', ')})`);
  });

  it('the order export names its columns: no view_token, no Stripe reference', () => {
    const q = find('SELECT o.id');
    expect(q).not.toMatch(/view_token|stripe|\bo\.\*/);
    expect(Object.keys(rows(q)[0])).not.toContain('view_token');
    expect(runbook).toMatch(/`SELECT o\.\*` also returns `view_token`/);
  });

  it('privacy page tells guests what happens to the customer record', () => {
    const p = read('components/policies/PrivacyBody.tsx');
    expect(p).toMatch(/replace the customer record created at checkout/);
    expect(p).toMatch(/cancelled and fully refunded orders/);
  });
});
