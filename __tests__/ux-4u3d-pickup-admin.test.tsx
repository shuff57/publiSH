// 4U3D pickup orders on the owner's screens: the badge, the status list, the orders list and the bulk action say
// "Picked up" where a pickup order is delivered, and an older pickup order (no saved delivery method, only the
// "Local pickup" address) reads as a pickup everywhere, its status email included. One rule: isPickupOrder.
// Made-up customer, in-memory database.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { openMemoryDb, d1, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
let session: unknown;
const sendStatusUpdate = vi.fn();

vi.mock('@/lib/db', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));
vi.mock('@/lib/email/send', () => ({ sendStatusUpdate: (...a: unknown[]) => sendStatusUpdate(...a) }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => {} }),
  notFound: () => { throw new Error('NEXT_NOT_FOUND'); },
  redirect: () => { throw new Error('NEXT_REDIRECT'); },
}));

const { default: BuyerOrderPage } = await import('@/app/orders/[id]/page');
const { default: AdminOrderPage } = await import('@/app/(admin)/admin/orders/[id]/page');
const { default: AdminOrdersPage } = await import('@/app/(admin)/admin/orders/page');
const { default: FulfilmentForm } = await import('@/app/(admin)/admin/orders/[id]/FulfilmentForm');
const { PATCH: patchOrder } = await import('@/app/api/admin/orders/[id]/route');
const { bulkMarkDelivered } = await import('@/lib/admin-orders');
const { adminStatusLabel, isPickupOrder, orderStatusLabel, PICKUP_ADDRESS } = await import('@/lib/order-labels');
const { PICKUP_ADDRESS: QUOTE_PICKUP_ADDRESS } = await import('@/lib/quote-pay');

const read = (f: string) => readFileSync(path.join(process.cwd(), f), 'utf8');
const html = (el: unknown) => renderToStaticMarkup(el as React.ReactElement);
const adminPage = async (id: number) => html(await AdminOrderPage({ params: Promise.resolve({ id: String(id) }) } as never));
const buyerPage = async (id: number) => html(await BuyerOrderPage({ params: Promise.resolve({ id: String(id) }), searchParams: Promise.resolve({}) }));
const patch = (id: number, body: unknown) =>
  patchOrder(new Request('http://x', { method: 'PATCH', headers: { origin: 'http://localhost' }, body: JSON.stringify(body) }), { params: Promise.resolve({ id: String(id) }) });
/** Read all radio groups, including the alternatives under More statuses. */
const options = (out: string) => [...out.matchAll(/<input [^>]*name="status"[^>]*value="(\w+)"[^>]*\/><span>([^<]+)/g)].map((m) => `${m[1]}=${m[2]}`);
/** One row of the admin orders list, from its "#id" to the next row. */
const row = (out: string, id: number) => {
  const at = out.indexOf(`>#${id}</span>`);
  expect(at).toBeGreaterThan(-1);
  const next = out.indexOf('>#', at + 3);
  return out.slice(at, next === -1 ? undefined : next);
};

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  // Orders 2, 3 and 6 are older pickups: no delivery method was saved, so the column holds its default, 'ship'.
  sqlite.exec(`
    INSERT INTO customers (id, name, email, password_hash, salt) VALUES (1, 'Ann', 'ann@x.com', 'h', 's');
    INSERT INTO orders (id, customer_id, status, total_amount, created_at, delivered_at, stripe_payment_intent_id, shipping_address, fulfillment) VALUES
      (1, 1, 'delivered', 30, '2026-01-03 00:00:00', '2026-01-09 00:00:00', 'pi_1', 'Local pickup\nAnn\n555-0100', 'pickup'),
      (4, 1, 'delivered', 30, '2026-01-03 00:00:00', '2026-01-09 00:00:00', 'pi_4', '1 Test Lane\nSpringfield', 'ship'),
      (5, 1, 'processing', 30, '2026-01-03 00:00:00', NULL, 'pi_5', '1 Test Lane\nSpringfield', 'ship');
    INSERT INTO orders (id, customer_id, status, total_amount, created_at, delivered_at, stripe_payment_intent_id, shipping_address) VALUES
      (2, 1, 'processing', 30, '2026-01-03 00:00:00', NULL, 'pi_2', 'Local pickup\nAnn\n555-0100'),
      (3, 1, 'delivered', 30, '2026-01-03 00:00:00', '2026-01-09 00:00:00', 'pi_3', 'Local pickup\nAnn\n555-0100'),
      (6, 1, 'ready_for_pickup', 30, '2026-01-03 00:00:00', NULL, 'pi_6', 'Local pickup\nAnn');
  `);
  session = { user: { role: 'admin' } };
  sendStatusUpdate.mockReset();
  sendStatusUpdate.mockResolvedValue({ success: true });
});

describe('the one pickup rule', () => {
  it('is a pickup when the method was saved as pickup, or the address starts "Local pickup"', () => {
    expect(isPickupOrder('pickup', null)).toBe(true);
    expect(isPickupOrder('pickup', '1 Test Lane')).toBe(true);
    expect(isPickupOrder('ship', 'Local pickup\nAnn')).toBe(true);
    expect(isPickupOrder(null, 'Local pickup')).toBe(true);
    expect(isPickupOrder(undefined, undefined)).toBe(false);
    expect(isPickupOrder('ship', '1 Test Lane\nSpringfield')).toBe(false);
    // Only the start of the address counts: a street that mentions it is still shipped to.
    expect(isPickupOrder('ship', 'Ann\n2 Local pickup Rd')).toBe(false);
  });

  it('is the one the older order really has: migration 0042 saved older orders as ship', () => {
    expect((sqlite.prepare('SELECT fulfillment FROM orders WHERE id = 3').all() as { fulfillment: string }[])[0].fulfillment).toBe('ship');
  });

  it('shares its "Local pickup" words with the quote checkout that saves them', () => {
    expect(QUOTE_PICKUP_ADDRESS).toBe(PICKUP_ADDRESS);
  });

  it('is the buyer’s page’s rule too, so the three places can’t drift apart', () => {
    expect(read('app/orders/[id]/page.tsx')).toContain('const pickup = isPickupOrder(charges?.fulfillment, order.shippingAddress);');
    expect(read('app/(admin)/admin/orders/[id]/page.tsx')).toContain('const pickup = isPickupOrder(extra?.fulfillment, order.shippingAddress);');
    expect(read('lib/admin-orders.ts')).toContain('const pickup = isPickupOrder(row.fulfillment, row.shipping_address);');
  });

  it('words only a delivered pickup order differently on the owner’s screens', () => {
    expect(adminStatusLabel('delivered', true)).toBe('Picked up');
    expect(adminStatusLabel('delivered', false)).toBe('Delivered');
    for (const s of ['pending', 'processing', 'ready_for_pickup', 'refunded']) expect(adminStatusLabel(s, true)).toBe(orderStatusLabel(s));
  });
});

describe('the owner’s order page for a pickup order', () => {
  it('shows the pickup date and share returned on a partially refunded sale together', async () => {
    sqlite.exec(`
      UPDATE orders SET fee_basis_cents = 3000, fee_charge_cents = 3000, fee_cents = 120,
          refunded_amount = 15, fee_refunded_basis_cents = 1500, fee_refunded_cents = 60 WHERE id = 1;
      INSERT INTO shop_fee_refunds (refund_id, order_id, amount_cents, target_cents, reason)
          VALUES ('fr_pickup', 1, 60, 60, 'refund');
    `);
    const out = await adminPage(1);
    expect(out).toContain('Picked up Jan 9, 2026');
    expect(out).toContain('share of this sale:</strong> $1.20');
    expect(out).toContain('$0.60 given back');
    expect(out).not.toContain('more is due back');
    expect(out).not.toContain('Delivered');
    expect(await adminPage(3)).not.toContain('share of this sale');
  });

  it('says Picked up in the badge, the date line and the status list', async () => {
    for (const id of [1, 3]) {
      const out = await adminPage(id);
      expect(out).toMatch(/<span class="[^"]*">Picked up<\/span>/);
      expect(out).toContain('Picked up Jan 9, 2026');
      expect(out).not.toContain('Delivered');
      expect(out).toContain('counts from the pickup date');
      expect(options(out)).toEqual(['delivered=Picked up', 'pending=New', 'processing=Getting ready', 'ready_for_pickup=Ready for pickup']);
    }
  });

  it('treats an older pickup order as one: its pickup name, not a "Ship to" address', async () => {
    const out = await adminPage(3);
    expect(out).toContain('<strong>Local pickup:</strong> Ann\n555-0100');
    expect(out).not.toContain('Ship to:');
  });

  it('keeps a shipped order’s words', async () => {
    const out = await adminPage(4);
    expect(out).toMatch(/<span class="[^"]*">Delivered<\/span>/);
    expect(out).toContain('Delivered Jan 9, 2026');
    expect(out).toContain('counts from the delivery date');
    expect(out).toContain('<strong>Ship to:</strong>');
    expect(options(out)).toEqual(['delivered=Delivered', 'pending=New', 'processing=Getting ready', 'shipped=Shipped', 'out_for_delivery=Out for delivery']);
  });

  it('the status list on its own: Picked up for pickup, Delivered for shipped', () => {
    const props = { orderId: 1, carrier: '', tracking: '', status: 'ready_for_pickup' };
    expect(options(html(<FulfilmentForm {...props} fulfillment="pickup" />))).toContain('delivered=Picked up');
    expect(options(html(<FulfilmentForm {...props} status="shipped" fulfillment="ship" />))).toContain('delivered=Delivered');
  });
});

describe('the owner’s orders list', () => {
  it('gives each pickup order Picked up and the Pickup badge, older ones included', async () => {
    const out = html(await AdminOrdersPage({ searchParams: Promise.resolve({ filter: 'all' }) }));
    for (const id of [1, 3]) {
      expect(row(out, id)).toContain('>Picked up<');
      expect(row(out, id)).toContain('>Pickup<');
      expect(row(out, id)).not.toContain('Delivered');
    }
    expect(row(out, 6)).toContain('>Pickup<');
    expect(row(out, 4)).toContain('>Delivered<');
    expect(row(out, 4)).not.toContain('Pickup');
  });

  it('names both kinds on the filter that holds both', async () => {
    const out = html(await AdminOrdersPage({ searchParams: Promise.resolve({ filter: 'all' }) }));
    expect(out).toContain('Delivered or picked up');
    expect(read('app/(admin)/admin/orders/page.tsx')).toContain("value === 'delivered' ? 'Delivered or picked up'");
  });
});

describe('bulk "Mark delivered"', () => {
  it('says why it left a picked-up order alone in the owner’s words', async () => {
    const res = await bulkMarkDelivered(d1(sqlite), [1, 3, 4]);
    expect(res.ok && res.skipped).toEqual([
      { id: 1, reason: 'Already picked up', alreadyComplete: true },
      { id: 3, reason: 'Already picked up', alreadyComplete: true },
      { id: 4, reason: 'Already delivered', alreadyComplete: true },
    ]);
  });

  it('still closes an older pickup order waiting for its buyer, and sends nothing', async () => {
    const res = await bulkMarkDelivered(d1(sqlite), [6]);
    expect(res.ok && res.closed).toEqual([6]);
    expect(sendStatusUpdate).not.toHaveBeenCalled();
  });
});

describe('an older pickup order’s status changes', () => {
  it('can be marked Ready for pickup (it was refused as "This order ships")', async () => {
    const res = await patch(2, { status: 'ready_for_pickup' });
    expect(res.status).toBe(200);
    expect(sendStatusUpdate).toHaveBeenCalledWith(expect.objectContaining({ newStatus: 'ready_for_pickup' }));
  });

  it('can’t be marked Shipped, as a pickup order never ships', async () => {
    expect((await patch(2, { status: 'shipped', carrier: 'USPS', tracking: '1Z' })).status).toBe(400);
  });

  it('gets the "Picked up" email, not "Delivered", when the owner marks it done', async () => {
    expect((await patch(6, { status: 'delivered' })).status).toBe(200);
    expect(sendStatusUpdate).toHaveBeenCalledWith(expect.objectContaining({ newStatus: 'delivered', pickup: true }));
  });

  it('leaves a shipped order’s email as it was', async () => {
    expect((await patch(5, { status: 'delivered' })).status).toBe(200);
    expect(sendStatusUpdate.mock.calls[0][0]).not.toHaveProperty('pickup');
  });
});

describe('the buyer’s side of an older pickup order', () => {
  it('reads Picked up on its order page, with a pickup line for the charge', async () => {
    session = { user: { id: '1', role: 'customer', customerId: 1, email: 'ann@x.com' } };
    const out = await buyerPage(3);
    expect(out).toContain('Status: Picked up.');
    expect(out).not.toContain('<span>Shipping</span>');
  });

  it('reads Picked up in the account’s past orders too, and a shipped order keeps Delivered', () => {
    const src = read('app/account/page.tsx');
    expect(src).toContain('pickup: isPickupOrder(row.fulfillment as string | null, row.shipping_address as string | null)');
    expect(src).toContain("{pickup && order.status === 'delivered' ? 'Picked up' : formatStatus(order.status)}");
  });

  it('tells the owner to set Picked up when the buyer collects it', () => {
    expect(read('app/(admin)/admin/help/page.tsx')).toContain('When they collect it, choose <strong>Picked up</strong>.');
  });
});
