import { describe, it, expect, beforeEach } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { upsertCustomerByEmail } from '@/lib/customers';
import { aggregateQtyByProduct, buildCheckoutRollback } from '@/lib/checkout/stock';

// node:sqlite (Node >= 22.5), loaded via require with a local type because
// the installed @types/node predates it.
type SqliteStmt = {
  all(...args: unknown[]): Record<string, unknown>[];
  run(...args: unknown[]): { changes: number | bigint };
};
type DatabaseSync = { exec(sql: string): void; prepare(sql: string): SqliteStmt };
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as {
  DatabaseSync: new (path: string) => DatabaseSync;
};

// Minimal D1-shaped adapter over node:sqlite so the real SQL runs, including
// meta.changes (needed for the stock-decrement check).
type Stmt = { sql: string; args: unknown[] };
function exec(sqlite: DatabaseSync, s: Stmt) {
  const st = sqlite.prepare(s.sql);
  if (/^\s*SELECT|RETURNING/i.test(s.sql)) {
    const rows = st.all(...s.args);
    return { results: rows, meta: { changes: rows.length } };
  }
  const r = st.run(...s.args);
  return { results: [], meta: { changes: Number(r.changes) } };
}
function d1(sqlite: DatabaseSync) {
  return {
    prepare(sql: string) {
      const stmt = {
        sql,
        args: [] as unknown[],
        bind(...args: unknown[]) {
          stmt.args = args;
          return stmt;
        },
        async first() {
          return exec(sqlite, stmt).results[0] ?? null;
        },
        async all() {
          return exec(sqlite, stmt);
        },
        async run() {
          return exec(sqlite, stmt);
        },
      };
      return stmt;
    },
    async batch(stmts: Stmt[]) {
      sqlite.exec('BEGIN');
      try {
        const out = stmts.map((s) => exec(sqlite, s));
        sqlite.exec('COMMIT');
        return out;
      } catch (e) {
        sqlite.exec('ROLLBACK');
        throw e;
      }
    },
  };
}

const SCHEMA = `
PRAGMA foreign_keys = ON;
CREATE TABLE customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL,
  phone TEXT, address TEXT
);
CREATE TABLE products (id INTEGER PRIMARY KEY, name TEXT, stock_qty INTEGER NOT NULL);
CREATE TABLE orders (id INTEGER PRIMARY KEY AUTOINCREMENT, customer_id INTEGER, status TEXT);
CREATE TABLE order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id INTEGER, quantity INTEGER NOT NULL
);
CREATE TABLE stock_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER NOT NULL REFERENCES products(id),
  delta INTEGER NOT NULL, reason TEXT,
  order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL
);
`;

let sqlite: DatabaseSync;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let db: any;
beforeEach(() => {
  sqlite = new DatabaseSync(':memory:');
  sqlite.exec(SCHEMA);
  db = d1(sqlite);
});
const rows = (sql: string, ...args: unknown[]) => sqlite.prepare(sql).all(...args);

describe('aggregateQtyByProduct', () => {
  it('sums duplicate lines for one product', () => {
    const m = aggregateQtyByProduct([
      { productId: 1, qty: 2 },
      { productId: 2, qty: 1 },
      { productId: 1, qty: 3 },
    ]);
    expect(m.get(1)).toBe(5);
    expect(m.get(2)).toBe(1);
    // e.g. stock 4: each line alone (2, 3) would pass; the sum (5) must not.
    expect(4 < (m.get(1) ?? 0)).toBe(true);
  });
});

describe('checkout stock rollback (real SQL)', () => {
  it('restores every applied decrement, keeps audit rows, drops phantom ones', async () => {
    sqlite.exec(`INSERT INTO products (id, name, stock_qty) VALUES (1,'A',5),(2,'B',1),(3,'C',4);
                 INSERT INTO orders (id, status) VALUES (7, 'pending_payment');
                 INSERT INTO order_items (order_id, product_id, quantity) VALUES (7,1,3),(7,2,2),(7,3,1);`);
    // Same shape as the checkout batch: conditional decrement + movement per product.
    const decs = [
      { productId: 1, qty: 3 },
      { productId: 2, qty: 2 }, // only 1 in stock -> UPDATE changes 0
      { productId: 3, qty: 1 }, // AFTER the failing one; must still be restored
    ];
    const stmts = decs.flatMap((d) => [
      db
        .prepare('UPDATE products SET stock_qty = stock_qty - ? WHERE id = ? AND stock_qty >= ?')
        .bind(d.qty, d.productId, d.qty),
      db
        .prepare('INSERT INTO stock_movements (product_id, delta, reason, order_id) VALUES (?, ?, ?, ?)')
        .bind(d.productId, -d.qty, 'order:7', 7),
    ]);
    const results = await db.batch(stmts);
    const applied = decs.map((d, k) => ({ ...d, applied: results[k * 2].meta.changes === 1 }));
    expect(applied.map((a) => a.applied)).toEqual([true, false, true]);

    await db.batch(buildCheckoutRollback(db, 7, applied));

    expect(rows('SELECT id, stock_qty FROM products ORDER BY id')).toEqual([
      { id: 1, stock_qty: 5 },
      { id: 2, stock_qty: 1 },
      { id: 3, stock_qty: 4 },
    ]);
    expect(rows('SELECT COUNT(*) AS n FROM orders')[0].n).toBe(0);
    expect(rows('SELECT COUNT(*) AS n FROM order_items')[0].n).toBe(0);
    // Applied lines keep their -qty row plus a compensating +qty row (order_id
    // SET NULL by the FK); the phantom decrement for product 2 is gone.
    expect(
      rows('SELECT product_id, delta, reason, order_id FROM stock_movements ORDER BY product_id, id')
    ).toEqual([
      { product_id: 1, delta: -3, reason: 'order:7', order_id: null },
      { product_id: 1, delta: 3, reason: 'rollback:order:7', order_id: null },
      { product_id: 3, delta: -1, reason: 'order:7', order_id: null },
      { product_id: 3, delta: 1, reason: 'rollback:order:7', order_id: null },
    ]);
  });
});

describe('checkout batch throws (real SQL)', () => {
  it('nothing applied, cleanup removes the pending order and leaves stock alone', async () => {
    sqlite.exec(`INSERT INTO products (id, name, stock_qty) VALUES (1,'A',5);
                 INSERT INTO orders (id, status) VALUES (8, 'pending_payment');`);
    const failing = [
      db.prepare('UPDATE products SET stock_qty = stock_qty - ? WHERE id = ? AND stock_qty >= ?').bind(2, 1, 2),
      // quantity NOT NULL -> throws, whole batch rolls back
      db.prepare('INSERT INTO order_items (order_id, product_id, quantity) VALUES (?, ?, ?)').bind(8, 1, null),
    ];
    await expect(db.batch(failing)).rejects.toThrow();
    await db.batch(buildCheckoutRollback(db, 8, [{ productId: 1, qty: 2, applied: false }]));
    expect(rows('SELECT stock_qty FROM products WHERE id = 1')).toEqual([{ stock_qty: 5 }]);
    expect(rows('SELECT COUNT(*) AS n FROM orders')[0].n).toBe(0);
    expect(rows('SELECT COUNT(*) AS n FROM stock_movements')[0].n).toBe(0);
  });
});

describe('upsertCustomerByEmail (real SQL)', () => {
  it('normalises and creates a new customer', async () => {
    const r = await upsertCustomerByEmail(db, { name: 'N', email: '  Foo@Example.COM ' });
    expect(r).toEqual({ id: 1, existed: false });
    expect(rows('SELECT email FROM customers')).toEqual([{ email: 'foo@example.com' }]);
  });

  it('prefers the exact-lowercase row over an older mixed-case legacy row', async () => {
    sqlite.exec(`INSERT INTO customers (id, name, email) VALUES (1,'legacy','Foo@Example.com'),
                                                          (2,'real','foo@example.com');`);
    const r = await upsertCustomerByEmail(db, { name: 'x', email: 'FOO@example.com' });
    expect(r).toEqual({ id: 2, existed: true });
  });

  it('matches a legacy mixed-case row instead of creating a duplicate', async () => {
    sqlite.exec(`INSERT INTO customers (id, name, email) VALUES (5,'legacy','Foo@Example.com');`);
    const r = await upsertCustomerByEmail(db, { name: 'x', email: 'foo@example.com' });
    expect(r).toEqual({ id: 5, existed: true });
    expect(rows('SELECT COUNT(*) AS n FROM customers')[0].n).toBe(1);
  });

  it('ON CONFLICT path returns the existing id instead of throwing', async () => {
    sqlite.exec(`INSERT INTO customers (id, name, email) VALUES (9,'first','race@example.com');`);
    // Simulate losing the race: skip the SELECT and go straight to the insert.
    const ins = await db
      .prepare(
        `INSERT INTO customers (name, email, phone, address) VALUES (?, ?, ?, ?)
         ON CONFLICT(email) DO UPDATE SET email = excluded.email RETURNING id`
      )
      .bind('second', 'race@example.com', null, null)
      .first();
    expect(ins).toEqual({ id: 9 });
    expect(rows('SELECT name FROM customers WHERE id = 9')).toEqual([{ name: 'first' }]);
  });
});

describe('migration 0028_normalize_customer_emails', () => {
  it('lowercases non-colliding rows, leaves collisions, adds the index', () => {
    sqlite.exec(`INSERT INTO customers (id, name, email) VALUES
      (1,'a',' Solo@X.com'), (2,'b','Dup@X.com'), (3,'c','dup@x.com'), (4,'d','ok@x.com');`);
    const sql = readFileSync(
      path.resolve(__dirname, '../../migrations/0028_normalize_customer_emails.sql'),
      'utf8'
    );
    sqlite.exec(sql);
    expect(rows('SELECT id, email FROM customers ORDER BY id')).toEqual([
      { id: 1, email: 'solo@x.com' },
      { id: 2, email: 'Dup@X.com' }, // collides with id 3 -> manual merge
      { id: 3, email: 'dup@x.com' },
      { id: 4, email: 'ok@x.com' },
    ]);
    expect(
      rows(`SELECT name FROM sqlite_master WHERE type='index' AND name='idx_customers_email_lower'`)
    ).toHaveLength(1);
  });
});
