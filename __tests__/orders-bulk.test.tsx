import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { openMemoryDb, d1, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;

vi.mock('@/lib/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/db')>()),
  getD1: () => d1(sqlite),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => {} }),
  redirect: (to: string) => { throw new Error(`redirect:${to}`); },
}));
vi.mock('@/lib/email/send', () => ({ sendStatusUpdate: vi.fn(async () => ({ success: true })) }));
const guard = vi.hoisted(() => ({ ok: true as boolean }));
vi.mock('@/lib/auth/guards', () => ({ requireAdmin: async () => (guard.ok ? { ok: true } : { ok: false, res: new Response('no', { status: 401 }) }) }));

import AdminOrdersPage from '@/app/(admin)/admin/orders/page';
import OrdersList, { BulkBar } from '@/components/admin-ui/OrdersList';
import { bulkMarkDelivered, listOrders } from '@/lib/admin-orders';
import { itemsSummary } from '@/lib/order-labels';
import { POST } from '@/app/api/admin/orders/bulk/route';
import { sendStatusUpdate } from '@/lib/email/send';

const html = (el: unknown) => renderToStaticMarkup(el as React.ReactElement);
const status = (id: number) => (sqlite.prepare('SELECT status FROM orders WHERE id = ' + Number(id)).all() as { status: string }[])[0].status;

beforeEach(() => {
  vi.clearAllMocks();
  guard.ok = true;
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  sqlite.exec(`
    INSERT INTO customers (id, name, email, password_hash, salt) VALUES (1, 'Ann', 'ann@x.com', 'h', 's');
    INSERT INTO products (id, name, slug, price, stock_qty) VALUES (1, 'River Stone', 'river-stone', 20, 5), (2, 'Rainline', 'rainline', 30, 5), (3, 'Moon Dish', 'moon-dish', 12, 5);
    INSERT INTO orders (id, customer_id, status, total_amount, created_at, stripe_payment_intent_id) VALUES
      (1, 1, 'processing', 30, '2026-01-03 00:00:00', 'pi_1'),
      (3, 1, 'shipped', 20, '2026-01-02 00:00:00', 'pi_3'),
      (5, 1, 'delivered', 15, '2026-01-05 00:00:00', 'pi_5'),
      (6, 1, 'ready_for_pickup', 12, '2026-01-02 00:00:00', 'pi_6');
    INSERT INTO order_items (order_id, product_id, quantity, unit_price) VALUES
      (1, 1, 2, 10), (3, 2, 1, 20), (6, 1, 1, 10), (6, 2, 1, 10), (6, 3, 1, 12);
  `);
});

describe('item names in the orders list', () => {
  it('summarises what is in an order, two names then "and N more"', () => {
    expect(itemsSummary([])).toBe('');
    expect(itemsSummary([{ name: 'River Stone', quantity: 2 }])).toBe('River Stone ×2');
    expect(itemsSummary([{ name: 'A', quantity: 1 }, { name: null, quantity: 1 }, { name: 'C', quantity: 1 }, { name: 'D', quantity: 1 }])).toBe('A, Custom item and 2 more');
  });
  it('listOrders carries each order its items; the page prints them under the name', async () => {
    const rows = await listOrders(d1(sqlite), 'open');
    expect(rows.find((r) => r.id === 6)?.items.map((i) => i.name)).toEqual(['River Stone', 'Rainline', 'Moon Dish']);
    expect(rows.find((r) => r.id === 5)).toBeUndefined();
    const out = html(await AdminOrdersPage({ searchParams: Promise.resolve({ filter: 'open' }) }));
    expect(out).toContain('River Stone ×2');
    expect(out).toContain('River Stone, Rainline and 1 more');
  });
});

describe('search within the order queue', () => {
  const search = (q: string, filter = 'open') => listOrders(d1(sqlite), filter, q);
  const page = async (q: string, filter = 'open') => html(await AdminOrdersPage({ searchParams: Promise.resolve({ filter, q }) }));

  it('finds the exact order with or without #, preserving the current status and the items', async () => {
    sqlite.exec(`INSERT INTO orders (id, status, total_amount) VALUES (36, 'shipped', 15), (30, 'pending_payment', 5)`);
    for (const term of ['3', ' #3 ', '# 003']) {
      expect(await search(term)).toMatchObject([{ id: 3, items: [{ name: 'Rainline' }] }]);
    }
    expect(await search('#5')).toEqual([]);
    expect(await search('#5', 'all')).toMatchObject([{ id: 5 }]);
    expect(await search('30', 'all')).toEqual([]);
    expect(await search('30', 'pending_payment')).toEqual([]);
  });

  it('matches part of a name or email literally and keeps queue order', async () => {
    sqlite.exec("UPDATE customers SET name = 'Ann O''Neil', email = 'ann+shop_x@example.test' WHERE id = 1");
    for (const term of [" o'NEI ", '+SHOP_X@', 'ann', '_', '  ']) {
      expect((await search(term)).map(r => r.id)).toEqual([1, 3, 6]);
    }
    for (const term of ['%', 'shop_xx', "x' OR 1=1 --", 'shop%x']) expect(await search(term)).toEqual([]);
    expect((await search('ann', 'shipped')).map(r => r.id)).toEqual([3]);
  });

  it('searches before the 300-row limit, including the item lookup', async () => {
    sqlite.exec(`WITH RECURSIVE n(x) AS (SELECT 10 UNION ALL SELECT x + 1 FROM n WHERE x < 319)
      INSERT INTO orders (id, status, total_amount, created_at) SELECT x, 'processing', 4, '2025-01-01 00:00:00' FROM n`);
    expect((await search('')).some(r => r.id === 6)).toBe(false);
    expect((await search('ann@x.com')).find(r => r.id === 6)?.items.map(i => i.name)).toEqual(['River Stone', 'Rainline', 'Moon Dish']);
  });

  it('retains the query across filters, clears it within the same view and only offers matching bulk actions', async () => {
    const out = await page('#3');
    expect(out).toContain('role="search"');
    expect(out).toContain('Order number, name or email');
    expect(out).toContain('name="filter" value="open"');
    expect(out).toContain('href="/admin/orders?filter=delivered&amp;q=%233"');
    expect(out).toMatch(/href="\/admin\/orders\?filter=open"[^>]*>Clear search/);
    expect(out).toContain('Select order #3');
    expect(out).not.toContain('Select order #6');
    expect(out).toMatch(/<button[^>]*>Select order #3<\/button>/);
    expect(await page('a+b&c')).toContain('filter=all&amp;q=a%2Bb%26c');
  });

  it('offers an escape from an empty filtered search and keeps the ordinary empty state distinct', async () => {
    const empty = await page('#5');
    expect(empty).toContain('No matching orders');
    expect(empty).toContain('Search all orders');
    expect(empty).not.toContain('Select all');
    expect(await page('#4321', 'all')).not.toContain('Search all orders');
    expect(await page('', 'cancelled')).toContain('No orders in this view.');
  });
});

describe('bulk mark delivered', () => {
  it('lists a tick box only on orders that wait on the buyer or the carrier, plus one "select all" link', async () => {
    const out = html(await AdminOrdersPage({ searchParams: Promise.resolve({ filter: 'open' }) }));
    expect(out).toContain('Select order #3');
    expect(out).toContain('Select order #6');
    expect(out).not.toContain('Select order #1');
    expect(out).toContain('Select all 2 that are ready, shipped or on their way');
  });
  it('the list shows no tick boxes unless bulk is asked for', () => {
    const out = html(<OrdersList basePath="/x" filters={[{ value: 'open', label: 'Open' }]} selected="open"
      rows={[{ href: '/x/1', reference: '#1', title: 'Ann', badges: [], date: new Date(), dateLabel: 'today', total: '$1', selectable: true }]} />);
    expect(out).not.toContain('Select order');
  });
  it('marks the ready, shipped and out-for-delivery ones delivered and skips the rest, with no email', async () => {
    const res = await bulkMarkDelivered(d1(sqlite), [3, 6, 1, 99]);
    expect(res).toEqual({ ok: true, closed: [3, 6], skipped: [{ id: 1, reason: 'Already being made' }, { id: 99, reason: 'Not found' }] });
    expect([status(3), status(6), status(1)]).toEqual(['delivered', 'delivered', 'processing']);
    expect(sendStatusUpdate).not.toHaveBeenCalled();
  });
  it('identifies a batch retried after completion without rewriting the orders', async () => {
    const db = d1(sqlite);
    sqlite.exec("UPDATE orders SET fulfillment = 'ship' WHERE id = 3");
    sqlite.exec("UPDATE orders SET fulfillment = 'pickup' WHERE id = 6");
    const rows = () => sqlite.prepare('SELECT id, status, delivered_at, updated_at FROM orders ORDER BY id').all();
    await bulkMarkDelivered(db, [3, 6]);
    sqlite.exec("UPDATE orders SET updated_at = '2026-01-06 00:00:00' WHERE id IN (3, 6)");
    const completed = rows();
    expect(await bulkMarkDelivered(db, [3, 6, 1])).toEqual({
      ok: true, closed: [], skipped: [
        { id: 3, reason: 'Already delivered', alreadyComplete: true },
        { id: 6, reason: 'Already picked up', alreadyComplete: true },
        { id: 1, reason: 'Already being made' },
      ],
    });
    expect(rows()).toEqual(completed);
    expect(sendStatusUpdate).not.toHaveBeenCalled();
  });
  it.each(['delivered', 'refunded'])('preserves a concurrent change to %s during a batch', async (newStatus) => {
    const db = d1(sqlite);
    const prepare = db.prepare;
    let changed = false;
    db.prepare = (sql: string) => {
      if (!changed && sql.includes('FROM orders WHERE id = ?')) {
        changed = true;
        sqlite.prepare("UPDATE orders SET status = ?, updated_at = '2026-01-06 00:00:00' WHERE id = 3").run(newStatus);
      }
      return prepare(sql);
    };
    const result = await bulkMarkDelivered(db, [3]);
    expect(result).toMatchObject({
      ok: true, closed: [], skipped: [{
        id: 3, ...(newStatus === 'delivered' ? { alreadyComplete: true } : { reason: expect.stringMatching(/order changed/) }),
      }],
    });
    expect(status(3)).toBe(newStatus);
    expect(sqlite.prepare('SELECT updated_at FROM orders WHERE id = 3').all())
      .toEqual([{ updated_at: '2026-01-06 00:00:00' }]);
  });
  it('refuses an empty, oversized or malformed list', async () => {
    expect((await bulkMarkDelivered(d1(sqlite), [])).ok).toBe(false);
    expect((await bulkMarkDelivered(d1(sqlite), Array.from({ length: 51 }, (_, i) => i + 1))).ok).toBe(false);
    expect((await bulkMarkDelivered(d1(sqlite), ['3; DROP TABLE orders'])).ok).toBe(false);
    expect((await bulkMarkDelivered(d1(sqlite), 'x')).ok).toBe(false);
    expect(status(3)).toBe('shipped');
  });
  it('the route needs an admin and the site\'s own address, and answers with what changed', async () => {
    const post = (body: unknown, origin = 'http://localhost:3000') => POST(new Request('http://localhost:3000/api/admin/orders/bulk', {
      method: 'POST', headers: { 'Content-Type': 'application/json', origin, host: 'localhost:3000' }, body: JSON.stringify(body),
    }));
    guard.ok = false;
    expect((await post({ ids: [3] })).status).toBe(401);
    guard.ok = true;
    expect((await post({ ids: [3] }, 'https://evil.test')).status).toBe(403);
    expect(status(3)).toBe('shipped');
    const ok = await post({ ids: [3] });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { data: { closed: number[] } }).data.closed).toEqual([3]);
  });
});

describe('the bulk bar answers where the owner pressed', () => {
  const bar = (p: Partial<Parameters<typeof BulkBar>[0]>) => html(<BulkBar count={3} busy={false} slow={false} sending={3} message="" error=""
    onMark={() => {}} onClear={() => {}} onDismiss={() => {}} {...p} />);
  const src = readFileSync(path.join(process.cwd(), 'components/admin-ui/OrdersList.tsx'), 'utf8');

  it('a failure shows inside the bar with Try again, and the ticks stay', () => {
    const out = bar({ error: 'Could not confirm whether those orders were updated.' });
    expect(out).toContain('3 selected');
    expect(out).toMatch(/role="alert"[^>]*>Could not confirm whether those orders were updated\./);
    expect(out).toMatch(/<button[^>]*class="btn btn-sm"[^>]*>Try again<\/button>/);
    expect(out).not.toMatch(/<button[^>]*>Mark delivered<\/button>/);
    expect(out.indexOf('Could not confirm')).toBeLessThan(out.indexOf('Try again'));
    // Try again is the same button as Mark delivered, so it resends the ticked orders; the ticks are not cleared on a failure.
    const failure = src.slice(src.indexOf('catch {'), src.indexOf('finally'));
    expect(failure).not.toContain('setTicked');
  });

  it('no failure notice is printed above the list any more', () => {
    expect(src).not.toContain('bulkNote');
  });

  it('names the action while waiting, then gives the count after two seconds', () => {
    expect(bar({ busy: true })).toMatch(/<button[^>]*disabled=""[^>]*>Marking as delivered…<\/button>/);
    expect(bar({ busy: true, pickups: 3 })).toContain('Marking as picked up…');
    expect(bar({ busy: true, pickups: 2 })).toContain('Completing selected orders…');
    expect(bar({ busy: true })).not.toContain('Still updating');
    expect(bar({ busy: true, slow: true })).toContain('Still updating 3 orders…');
    expect(bar({ busy: true, slow: true, sending: 1 })).toContain('Still updating 1 order…');
    expect(src).toMatch(/setTimeout\(\(\) => setSlow\(true\), 2000\)/);
  });

  it('the success message shows in the bar, in the status region, with Dismiss', () => {
    const out = bar({ count: 0, message: '3 orders marked delivered. No emails were sent.' });
    expect(out).toMatch(/role="status"[^>]*>3 orders marked delivered\. No emails were sent\.<\/p>/);
    expect(out).toContain('Dismiss');
    expect(out).not.toContain('selected');
  });

  it('keeps one status region in the bar in every state, so screen readers hear the change', () => {
    for (const out of [bar({}), bar({ busy: true }), bar({ error: 'x' }), bar({ count: 0, message: 'y' })]) {
      expect(out.match(/role="status"/g)).toHaveLength(1);
    }
  });

  it('More statuses is a chip-sized control with a chevron', () => {
    const out = html(<OrdersList basePath="/x" selected="open" visibleFilters={1}
      filters={[{ value: 'open', label: 'Open' }, { value: 'cancelled', label: 'Cancelled' }]} rows={[]} />);
    expect(out).toMatch(/<summary>More statuses <svg[^>]*aria-hidden="true"/);
    const css = readFileSync(path.join(process.cwd(), 'components/admin-ui/OrdersList.module.css'), 'utf8');
    expect(css).toMatch(/\.more summary \{[^}]*min-height: 48px[^}]*border: 1px solid var\(--border-strong\)/);
    expect(css).toMatch(/\.more\[open\] \.moreCaret \{ transform: rotate\(180deg\); \}/);
  });
});
