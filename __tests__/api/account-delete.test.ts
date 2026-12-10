import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { openMemoryDb, d1, type DatabaseSync } from '../helpers/sqlite-d1';

let sqlite: DatabaseSync;
let session: unknown;

vi.mock('@/lib/db', () => ({ getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));

import { deleteCustomerAccount } from '@/lib/account-deletion';
import { POST } from '@/app/api/account/delete/route';

const rows = (sql: string) => sqlite.prepare(sql).all();

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  }
  sqlite.exec(`
    INSERT INTO customers (id, name, email, phone, address, password_hash, salt, google_sub)
      VALUES (1, 'Ann Lee', 'ann@x.com', '555', '1 Main', 'h', 's', 'g1'),
             (2, 'Bob', 'bob@x.com', '777', NULL, 'h', 's', NULL);
    INSERT INTO products (id, slug, name, price, stock_qty) VALUES (900, 'p900', 'Tee', 10, 5);
    INSERT INTO orders (id, customer_id, status, shipping_address, notes, view_token, total_amount) VALUES
      (10, 1, 'delivered', '1 Main St', 'leave at door', 'tok', 20),
      (11, 1, 'cancelled', '1 Main St', NULL, 'tok2', 5),
      (12, 2, 'delivered', '2 Oak St', 'bob note', 'tok3', 9);
    INSERT INTO order_items (order_id, product_id, quantity, unit_price) VALUES (10, 900, 2, 10);
    INSERT INTO product_reviews (product_id, customer_id, rating, body) VALUES (900, 1, 5, 'call me 555'), (900, 2, 4, 'ok');
    INSERT INTO stock_notifications (product_id, email) VALUES (900, 'ann@x.com'), (900, 'bob@x.com');
    INSERT INTO contact_messages (name, email, message) VALUES ('Ann', 'ANN@x.com', 'hi'), ('Bob', 'bob@x.com', 'yo');
    INSERT INTO email_log (kind, to_email, success) VALUES ('welcome', 'ann@x.com', 1), ('welcome', 'bob@x.com', 1);
  `);
});

describe('deleteCustomerAccount', () => {
  it('anonymizes the customer and deletes personal data, keeping orders', async () => {
    const r = await deleteCustomerAccount(d1(sqlite), 1);
    expect(r).toEqual({ ok: true });

    const c = rows('SELECT * FROM customers WHERE id = 1')[0];
    expect(c).toMatchObject({ name: 'Deleted customer', email: 'deleted-1@deleted.invalid', phone: null, address: null, password_hash: null, salt: null, google_sub: null });
    expect(c.password_changed_at).toBeTruthy();

    // orders and items stay; notes and view token scrubbed; address kept only on placed orders
    expect(rows('SELECT * FROM orders WHERE id = 10')[0]).toMatchObject({ customer_id: 1, total_amount: 20, notes: null, view_token: null, shipping_address: '1 Main St' }); // recent delivered order: held 30 days
    expect(rows('SELECT * FROM orders WHERE id = 11')[0]).toMatchObject({ shipping_address: null });
    expect(rows('SELECT * FROM order_items WHERE order_id = 10')).toHaveLength(1);

    expect(rows('SELECT * FROM product_reviews WHERE customer_id = 1')).toHaveLength(0);
    expect(rows("SELECT * FROM stock_notifications WHERE email = 'ann@x.com'")).toHaveLength(0);
    expect(rows("SELECT * FROM contact_messages WHERE lower(email) = 'ann@x.com'")).toHaveLength(0);
    expect(rows("SELECT * FROM email_log WHERE to_email = 'ann@x.com'")).toHaveLength(0);
  });

  it('leaves other customers untouched', async () => {
    await deleteCustomerAccount(d1(sqlite), 1);
    expect(rows('SELECT * FROM customers WHERE id = 2')[0]).toMatchObject({ name: 'Bob', email: 'bob@x.com', phone: '777' });
    expect(rows('SELECT * FROM orders WHERE id = 12')[0]).toMatchObject({ notes: 'bob note', view_token: 'tok3' });
    expect(rows('SELECT * FROM product_reviews WHERE customer_id = 2')).toHaveLength(1);
    expect(rows("SELECT * FROM stock_notifications WHERE email = 'bob@x.com'")).toHaveLength(1);
  });

  it('refuses while an order is in progress and changes nothing', async () => {
    sqlite.exec("UPDATE orders SET status = 'processing' WHERE id = 10");
    expect(await deleteCustomerAccount(d1(sqlite), 1)).toEqual({ ok: false, reason: 'open_orders' });
    expect(rows('SELECT * FROM customers WHERE id = 1')[0]).toMatchObject({ email: 'ann@x.com' });
  });

  it('is idempotent and reports unknown ids', async () => {
    expect(await deleteCustomerAccount(d1(sqlite), 1)).toEqual({ ok: true });
    expect(await deleteCustomerAccount(d1(sqlite), 1)).toEqual({ ok: true });
    expect(await deleteCustomerAccount(d1(sqlite), 99)).toEqual({ ok: false, reason: 'not_found' });
  });
});

describe('deleteCustomerAccount: edge cases', () => {
  it('deletes review replies, votes and reset tokens', async () => {
    sqlite.exec(`
      INSERT INTO review_replies (review_id, customer_id, body) VALUES (2, 1, 'reply by ann'), (1, 2, 'bob under ann review');
      INSERT INTO review_votes (review_id, customer_id, value) VALUES (2, 1, 1);
      INSERT INTO password_reset_tokens (token, email, expires_at) VALUES ('t1', 'ann@x.com', '2999-01-01');`);
    await deleteCustomerAccount(d1(sqlite), 1);
    expect(rows('SELECT * FROM review_replies')).toHaveLength(0);
    expect(rows('SELECT * FROM review_votes')).toHaveLength(0);
    expect(rows('SELECT * FROM password_reset_tokens')).toHaveLength(0);
  });

  it('refuses out_for_delivery orders', async () => {
    sqlite.exec("UPDATE orders SET status = 'out_for_delivery' WHERE id = 10");
    expect(await deleteCustomerAccount(d1(sqlite), 1)).toEqual({ ok: false, reason: 'open_orders' });
  });

  it('refuses while a recent checkout awaits payment, so a late payment keeps its address', async () => {
    sqlite.exec("INSERT INTO orders (id, customer_id, status, shipping_address, total_amount) VALUES (13, 1, 'pending_payment', '1 Main St', 5)");
    expect(await deleteCustomerAccount(d1(sqlite), 1)).toEqual({ ok: false, reason: 'open_orders' });
    expect(rows('SELECT shipping_address FROM orders WHERE id = 13')[0].shipping_address).toBe('1 Main St');
  });

  it('scrubs the address of an abandoned unpaid order', async () => {
    sqlite.exec("INSERT INTO orders (id, customer_id, status, shipping_address, total_amount, created_at) VALUES (13, 1, 'pending_payment', '1 Main St', 5, datetime('now', '-3 days'))");
    expect(await deleteCustomerAccount(d1(sqlite), 1)).toEqual({ ok: true });
    expect(rows('SELECT shipping_address FROM orders WHERE id = 13')[0].shipping_address).toBeNull();
  });

  it('moves password_changed_at forward so existing sessions are invalidated', async () => {
    sqlite.exec("UPDATE customers SET password_changed_at = '2000-01-01 00:00:00.000' WHERE id = 1");
    await deleteCustomerAccount(d1(sqlite), 1);
    expect(String(rows('SELECT password_changed_at AS p FROM customers WHERE id = 1')[0].p) > '2020').toBe(true);
  });
});

describe('address hold on deleted accounts', () => {
  it('clears the address at deletion on orders older than the hold', async () => {
    sqlite.exec("UPDATE orders SET updated_at = datetime('now', '-31 days') WHERE id = 10");
    await deleteCustomerAccount(d1(sqlite), 1);
    expect(rows('SELECT shipping_address FROM orders WHERE id = 10')[0].shipping_address).toBeNull();
  });
});

describe('privacy page matches the code', () => {
  const page = readFileSync(path.join(process.cwd(), 'components/policies/PrivacyBody.tsx'), 'utf8').replace(/\s+/g, ' ');
  const form = readFileSync(path.join(process.cwd(), 'components/DeleteAccountForm.tsx'), 'utf8').replace(/\s+/g, ' ');

  it('discloses the retained address, Resend and the unpaid-checkout block', () => {
    expect(page).toMatch(/shipping address is free text/);
    expect(page).toMatch(/30 days after the order&rsquo;s last update/);
    expect(page).toMatch(/full IP address of the request/);
    expect(page).toMatch(/runs automatically once a day/);
    expect(page).toMatch(/Cloudflare\) keeps its own record/);
    expect(page).toMatch(/awaiting payment \(started in the last 48 hours\)/);
    expect(page).toMatch(/45 days/);
  });

  it('warns in the form about the kept address', () => {
    expect(form).toMatch(/shipping address you typed at checkout stays on recent orders until 30 days/);
  });

  it('asks for the email to be retyped, never a password, and says the LeftHandDev account stays', () => {
    expect(form).toMatch(/Type <strong>\{email\}<\/strong> to confirm/);
    expect(form).toContain('type="email"');
    expect(form).not.toMatch(/type="password"/);
    expect(form).toMatch(/LeftHandDev account is not deleted/);
  });
});

describe('POST /api/account/delete', () => {
  const req = (body: unknown, origin: string | null = 'http://localhost:3000') =>
    new Request('http://localhost:3000/api/account/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(origin ? { origin } : {}) },
      body: JSON.stringify(body),
    });
  const customer = { user: { role: 'customer', customerId: 1, email: 'ann@x.com' } };

  it('rejects a cross-origin or originless request', async () => {
    session = customer;
    expect((await POST(req({ confirmEmail: 'ann@x.com' }, 'https://evil.example'))).status).toBe(403);
    expect((await POST(req({ confirmEmail: 'ann@x.com' }, null))).status).toBe(403);
  });

  it('requires a customer session', async () => {
    session = null;
    expect((await POST(req({ confirmEmail: 'ann@x.com' }))).status).toBe(401);
    session = { user: { role: 'admin', email: 'a@x.com' } };
    expect((await POST(req({ confirmEmail: 'a@x.com' }))).status).toBe(401);
  });

  it('requires the email confirmation', async () => {
    session = customer;
    expect((await POST(req({ confirmEmail: 'other@x.com' }))).status).toBe(400);
    expect((await POST(req({}))).status).toBe(400);
    expect(rows('SELECT email FROM customers WHERE id = 1')[0].email).toBe('ann@x.com');
  });

  it('deletes the session customer only', async () => {
    session = customer;
    const res = await POST(req({ confirmEmail: ' ANN@x.com ' }));
    expect(res.status).toBe(200);
    expect(rows('SELECT email FROM customers WHERE id = 1')[0].email).toBe('deleted-1@deleted.invalid');
    expect(rows('SELECT email FROM customers WHERE id = 2')[0].email).toBe('bob@x.com');
  });

  it('deletes a LeftHandDev customer (no password, no Google) on the retyped email alone', async () => {
    sqlite.exec("INSERT INTO customers (id, name, email, email_verified_at) VALUES (5, 'Lee', 'lee@x.com', '2026-12-01 10:00:00')");
    session = { user: { role: 'customer', customerId: 5, email: 'lee@x.com' } };
    const res = await POST(req({ confirmEmail: 'Lee@X.com', password: 'ignored' }));
    expect(res.status).toBe(200);
    expect(rows('SELECT email FROM customers WHERE id = 5')[0].email).toBe('deleted-5@deleted.invalid');
  });

  it('checks the retyped email against the signed-in account, not against anything in the request', async () => {
    session = customer;
    expect((await POST(req({ confirmEmail: 'bob@x.com' }))).status).toBe(400); // another customer's address
    expect((await POST(req({ confirmEmail: 'ann@x.com ', customerId: 2 }))).status).toBe(200);
    expect(rows('SELECT email FROM customers WHERE id = 2')[0].email).toBe('bob@x.com');
  });

  it('returns 409 when blocked', async () => {
    session = customer;
    sqlite.exec("UPDATE orders SET status = 'shipped' WHERE id = 10");
    expect((await POST(req({ confirmEmail: 'ann@x.com' }))).status).toBe(409);
  });
});

describe('same-origin guard', () => {
  it('accepts a missing Origin only with Sec-Fetch-Site same-origin', async () => {
    const { isSameOrigin } = await import('@/lib/same-origin');
    expect(isSameOrigin(new Request('http://x/', { method: 'POST' }))).toBe(false);
    expect(isSameOrigin(new Request('http://x/', { method: 'POST', headers: { 'sec-fetch-site': 'same-origin' } }))).toBe(true);
    expect(isSameOrigin(new Request('http://x/', { method: 'POST', headers: { 'sec-fetch-site': 'cross-site' } }))).toBe(false);
  });
});
