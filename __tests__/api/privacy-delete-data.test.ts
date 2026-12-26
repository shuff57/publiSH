import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { openMemoryDb, d1, type DatabaseSync } from '../helpers/sqlite-d1';

let sqlite: DatabaseSync;
let session: unknown;
vi.mock('@/lib/db', () => ({ getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));

import { deleteDataByEmail } from '@/lib/account-deletion';
import { POST } from '@/app/api/admin/privacy-requests/[id]/delete-data/route';

const rows = (sql: string, ...a: unknown[]) => sqlite.prepare(sql).all(...a);
const db = () => d1(sqlite);
const call = (id: number | string) =>
  POST(new Request('http://localhost/x', { headers: { origin: 'http://localhost' }, method: 'POST' }), { params: Promise.resolve({ id: String(id) }) });

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  }
  session = { user: { role: 'admin' } };
  vi.spyOn(console, 'error').mockImplementation(() => {});
  sqlite.exec(`
    INSERT INTO customers (id, name, email, phone, address) VALUES (1, 'Gus Guest', 'gus@x.com', '555', '1 Main');
    INSERT INTO customers (id, name, email, password_hash, salt) VALUES (2, 'Acct', 'acct@x.com', 'h', 's');
    INSERT INTO orders (id, customer_id, status, shipping_address, notes, view_token, total_amount)
      VALUES (10, 1, 'delivered', '1 Main St', 'note', 'tok', 20);
    INSERT INTO contact_messages (name, email, message) VALUES ('Gus', 'GUS@x.com', 'hi'), ('Other', 'o@x.com', 'yo');
    INSERT INTO privacy_requests (id, email, request_type, details, received_at, source)
      VALUES (1, 'gus@x.com', 'delete', 'please', '2026-10-01', 'web'),
             (2, 'nobody@x.com', 'delete', NULL, '2026-10-01', 'web'),
             (3, 'gus@x.com', 'export', NULL, '2026-10-01', 'web'),
             (4, 'acct@x.com', 'delete', NULL, '2026-10-01', 'web');
    INSERT INTO privacy_request_confirmations (email, request_type, token_hash) VALUES ('gus@x.com', 'export', 'h1');
  `);
});

describe('deleteDataByEmail', () => {
  it('reuses the account deletion for a checkout-created customer row', async () => {
    expect(await deleteDataByEmail(db(), ' Gus@X.com ')).toEqual({ ok: true, kind: 'customer' });
    expect(rows('SELECT name, email, phone, address FROM customers WHERE id = 1')).toEqual([
      { name: 'Deleted customer', email: 'deleted-1@deleted.invalid', phone: null, address: null },
    ]);
    expect(rows('SELECT notes, view_token FROM orders WHERE id = 10')).toEqual([{ notes: null, view_token: null }]);
    expect(rows('SELECT email FROM contact_messages')).toEqual([{ email: 'o@x.com' }]);
    expect(rows('SELECT * FROM privacy_request_confirmations')).toHaveLength(0);
  });

  it('removes only email-keyed data for an address with no customer row', async () => {
    sqlite.exec(`INSERT INTO contact_messages (name, email, message) VALUES ('N', 'nobody@x.com', 'x')`);
    expect(await deleteDataByEmail(db(), 'nobody@x.com')).toEqual({ ok: true, kind: 'email_only' });
    expect(rows('SELECT email FROM contact_messages ORDER BY id').map((r) => r.email)).toEqual(['GUS@x.com', 'o@x.com']);
    expect(rows('SELECT email FROM privacy_requests WHERE id = 2')).toEqual([{ email: 'deleted@deleted.invalid' }]);
  });

  it('an order with no customer row cannot be tied to an address and does not block an email-only deletion', async () => {
    sqlite.exec(`INSERT INTO orders (id, customer_id, status, total_amount) VALUES (11, NULL, 'processing', 5)`);
    expect(await deleteDataByEmail(db(), 'nobody@x.com')).toEqual({ ok: true, kind: 'email_only' });
    expect(rows('SELECT status FROM orders WHERE id = 11')).toEqual([{ status: 'processing' }]);
  });

  it('refuses an address that signed in with LeftHandDev (a verified customer with no password), changing nothing', async () => {
    sqlite.exec(`INSERT INTO customers (id, name, email, email_verified_at) VALUES (3, 'Lee', 'lee@x.com', '2026-12-01 10:00:00');
      INSERT INTO contact_messages (name, email, message) VALUES ('Lee', 'lee@x.com', 'hi')`);
    expect(await deleteDataByEmail(db(), 'LEE@x.com')).toEqual({ ok: false, reason: 'has_account' });
    expect(rows('SELECT name, email FROM customers WHERE id = 3')).toEqual([{ name: 'Lee', email: 'lee@x.com' }]);
    expect(rows("SELECT * FROM contact_messages WHERE email = 'lee@x.com'")).toHaveLength(1);
  });

  it('refuses an address with a sign-in and an open order', async () => {
    expect(await deleteDataByEmail(db(), 'acct@x.com')).toEqual({ ok: false, reason: 'has_account' });
    sqlite.exec(`INSERT INTO orders (id, customer_id, status, total_amount) VALUES (11, 1, 'processing', 5)`);
    expect(await deleteDataByEmail(db(), 'gus@x.com')).toEqual({ ok: false, reason: 'open_orders' });
    expect(rows('SELECT email FROM customers WHERE id = 1')).toEqual([{ email: 'gus@x.com' }]);
    expect(rows('SELECT * FROM contact_messages')).toHaveLength(2);
  });
});

describe('POST /api/admin/privacy-requests/[id]/delete-data', () => {
  it('requires an admin', async () => {
    session = { user: { role: 'customer' } };
    expect((await call(1)).status).toBeGreaterThanOrEqual(401);
    expect(rows('SELECT * FROM contact_messages')).toHaveLength(2);
  });

  it('refuses while another request for the same address is still open', async () => {
    const res = await call(1);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toContain('#3 (export)');
    expect(rows('SELECT status FROM privacy_requests WHERE id = 1')).toEqual([{ status: 'open' }]);
    expect(rows('SELECT * FROM contact_messages')).toHaveLength(2);
  });

  it('deletes the data, then marks the request done and blanks the log row', async () => {
    sqlite.exec(`UPDATE privacy_requests SET status = 'done' WHERE id = 3`);
    expect((await call(1)).status).toBe(200);
    expect(rows('SELECT email FROM contact_messages')).toEqual([{ email: 'o@x.com' }]);
    const r = rows('SELECT email, details, status FROM privacy_requests WHERE id = 1')[0];
    expect(r).toEqual({ email: 'deleted@deleted.invalid', details: null, status: 'done' });
    expect((await call(1)).status).toBe(404);
  });

  it('only acts on open delete requests, and reports a refusal without changing anything', async () => {
    expect((await call(3)).status).toBe(400);
    expect((await call(999)).status).toBe(404);
    expect((await call('abc')).status).toBe(400);
    const res = await call(4);
    expect(res.status).toBe(409);
    expect(rows('SELECT status FROM privacy_requests WHERE id = 4')).toEqual([{ status: 'open' }]);
  });
});
