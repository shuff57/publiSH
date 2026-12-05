import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { openMemoryDb, d1, type DatabaseSync } from '../helpers/sqlite-d1';
import { ORDER_ITEMS_WITH_NAMES_SQL, toOrderItemWithProduct, finalSaleProductIds } from '@/lib/orders';

// order_items with its FKs, then the real 0029
// migration file is applied on top.
const SCHEMA = `
PRAGMA foreign_keys = ON;
CREATE TABLE products (id INTEGER PRIMARY KEY, name TEXT, slug TEXT);
CREATE TABLE orders (id INTEGER PRIMARY KEY, status TEXT NOT NULL);
CREATE TABLE order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id INTEGER REFERENCES products(id),
  quantity INTEGER NOT NULL,
  unit_price REAL NOT NULL
);
`;

let sqlite: DatabaseSync;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let db: any;
beforeEach(() => {
  sqlite = openMemoryDb();
  sqlite.exec(SCHEMA);
  // Pre-existing row from before the migration must survive with size NULL.
  sqlite.exec(`INSERT INTO products (id, name, slug) VALUES (1, 'Vest', 'vest');
               INSERT INTO orders VALUES (1, 'pending');
               INSERT INTO order_items (order_id, product_id, quantity, unit_price) VALUES (1, 1, 1, 50);`);
  sqlite.exec(
    readFileSync(path.resolve(__dirname, '../../migrations/0029_order_items_size.sql'), 'utf8')
  );
  sqlite.exec(
    readFileSync(path.resolve(__dirname, '../../migrations/0032_product_info.sql'), 'utf8')
  );
  db = d1(sqlite);
});

async function items(orderId: number) {
  const { results } = await db.prepare(ORDER_ITEMS_WITH_NAMES_SQL).bind(orderId).all();
  return results.map(toOrderItemWithProduct);
}

describe('migration 0029 + order_items.size', () => {
  it('keeps legacy rows (size NULL)', async () => {
    expect((await items(1))[0]).toMatchObject({ productName: 'Vest', size: null });
  });
});

describe('ORDER_ITEMS_WITH_NAMES_SQL (LEFT JOIN)', () => {
  beforeEach(() => {
    sqlite.exec(`
      INSERT INTO products (id, name, slug) VALUES (2, 'Hoodie', 'hoodie');
      INSERT INTO orders VALUES (5, 'pending');
      INSERT INTO order_items (order_id, product_id, quantity, unit_price, size) VALUES (5, 2, 2, 40, 'M');
    `);
  });

  it('returns each line with its size, product name and slug', async () => {
    const rows = await items(5);
    expect(rows.map((r: { productName: string; size: string | null; quantity: number }) => [r.productName, r.size, r.quantity])).toEqual([
      ['Hoodie', 'M', 2],
    ]);
    expect(rows[0].productSlug).toBe('hoodie');
  });

  it('names a line whose product row is gone', async () => {
    sqlite.exec(`PRAGMA foreign_keys = OFF; DELETE FROM products WHERE id = 2;`);
    const [row] = await items(5);
    expect(row.productName).toBe('(deleted product)');
  });
});

describe('final sale flag (migration 0032)', () => {
  it('order lines read cleanly without the column; flags come from finalSaleProductIds', async () => {
    sqlite.exec(`INSERT INTO products (id, name, slug, final_sale) VALUES (3, 'Jacket', 'jacket', 1);`);
    expect(await finalSaleProductIds(db, [1, 3])).toEqual(new Set([3]));
    expect(await finalSaleProductIds(db, [])).toEqual(new Set());
    // Pre-0032 database: no column -> nothing flagged, no throw.
    const old = openMemoryDb();
    old.exec(`CREATE TABLE products (id INTEGER PRIMARY KEY, name TEXT, slug TEXT);`);
    expect(await finalSaleProductIds(d1(old), [1])).toEqual(new Set());
    // The shared order query never references the new column.
    expect(ORDER_ITEMS_WITH_NAMES_SQL).not.toMatch(/final_sale/);
  });

  it('order_items.final_sale snapshot survives a later change to the product flag', () => {
    sqlite.exec(`INSERT INTO products (id, name, slug, final_sale) VALUES (4, 'Vest', 'vest', 1);
      INSERT INTO order_items (order_id, product_id, quantity, unit_price, final_sale)
        VALUES (1, 4, 1, 20, COALESCE((SELECT final_sale FROM products WHERE id = 4), 0));
      UPDATE products SET final_sale = 0 WHERE id = 4;`);
    const rows = sqlite.prepare(ORDER_ITEMS_WITH_NAMES_SQL).all(1);
    const line = rows.find((r: Record<string, unknown>) => r.product_id === 4) as Record<string, unknown>;
    expect(line.final_sale).toBe(1);
  });
});
