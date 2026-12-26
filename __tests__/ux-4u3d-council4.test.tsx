// UX council run 6 on 4U3D: pickup orders read as pickups (buyer page, status email, owner form), the Artist's Pick
// admin count no longer collides with its help line, and the current collection's page is not "Past menus".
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

const { default: OrderPage } = await import('@/app/orders/[id]/page');
const { default: AdminOrderPage } = await import('@/app/(admin)/admin/orders/[id]/page');
const { default: FulfilmentForm } = await import('@/app/(admin)/admin/orders/[id]/FulfilmentForm');
const { PATCH: patchOrder } = await import('@/app/api/admin/orders/[id]/route');
const { buyerSteps } = await import('@/lib/order-labels');
const { statusUpdate } = await import('@/lib/email/templates/status-update');
const { navLinkActive } = await import('@/lib/nav-active');

const read = (f: string) => readFileSync(path.join(process.cwd(), f), 'utf8');
const html = (el: unknown) => renderToStaticMarkup(el as React.ReactElement);
const page = async (id: number) => html(await OrderPage({ params: Promise.resolve({ id: String(id) }), searchParams: Promise.resolve({}) }));
/** The timeline's step labels, in order, with their state. */
const steps = (out: string) =>
  [...out.matchAll(/data-state="(\w+)"><span[^>]*><\/span><span[^>]*>([^<]+)<\/span>/g)].map((m) => `${m[2]}:${m[1]}`);
const patch = (id: number, body: unknown) =>
  patchOrder(new Request('http://x', { method: 'PATCH', headers: { origin: 'http://localhost' }, body: JSON.stringify(body) }), { params: Promise.resolve({ id: String(id) }) });

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  sqlite.exec(`
    INSERT INTO customers (id, name, email, password_hash, salt) VALUES (1, 'Ann', 'ann@x.com', 'h', 's');
    INSERT INTO orders (id, customer_id, status, total_amount, created_at, stripe_payment_intent_id, shipping_address, fulfillment) VALUES
      (1, 1, 'delivered', 30, '2026-01-03 00:00:00', 'pi_1', 'Local pickup\nAnn\n555-0100', 'pickup'),
      (2, 1, 'ready_for_pickup', 30, '2026-01-03 00:00:00', 'pi_2', 'Local pickup\nAnn\n555-0100', 'pickup'),
      (3, 1, 'out_for_delivery', 30, '2026-01-03 00:00:00', 'pi_3', '1 Test Lane\nSpringfield', 'ship'),
      (4, 1, 'processing', 30, '2026-01-03 00:00:00', 'pi_4', 'Local pickup\nAnn\n555-0100', 'pickup'),
      (5, 1, 'processing', 30, '2026-01-03 00:00:00', 'pi_5', '1 Test Lane\nSpringfield', 'ship');
  `);
  session = { user: { id: '1', role: 'customer', customerId: 1, email: 'ann@x.com' } };
  sendStatusUpdate.mockReset();
  sendStatusUpdate.mockResolvedValue({ success: true });
});

describe('a pickup order on the buyer’s order page', () => {
  it('shows the pickup road, not a shipping journey that never happened', async () => {
    const out = await page(1);
    expect(steps(out)).toEqual(['Order placed:done', 'Being made:done', 'Ready for pickup:done', 'Picked up:done']);
    expect(out).not.toContain('Shipped');
    expect(out).not.toContain('Out for Delivery');
    expect(out).toContain('Status: Picked up.');
    // The how-it-works text doesn't talk about carriers on a pickup order.
    expect(out).not.toContain('carrier');
  });

  it('shows the timeline while the order waits to be picked up (it showed none before)', async () => {
    expect(steps(await page(2))).toEqual(['Order placed:done', 'Being made:done', 'Ready for pickup:current', 'Picked up:upcoming']);
  });

  it('keeps a shipped order exactly as it was', async () => {
    const out = await page(3);
    expect(steps(out)).toEqual(['Order Placed:done', 'Being made:done', 'Shipped:done', 'Out for Delivery:current', 'Delivered:upcoming']);
    expect(out).toContain('Status: Out for Delivery.');
    expect(out).toContain('Nothing here follows the carrier');
  });

  it('maps the stored statuses without new ones', () => {
    expect(buyerSteps('pending', true)).toBeNull();
    expect(buyerSteps('shipped', true)).toBeNull();
    expect(buyerSteps('delivered', false)!.map((s) => s.label)).toEqual(['Order Placed', 'Being made', 'Shipped', 'Out for Delivery', 'Delivered']);
  });
});

describe('the status email for a pickup order', () => {
  const base = { customer: { name: 'Ann Lee', email: 'ann@x.com' }, order: { id: 1, trackingCarrier: null, trackingNumber: null }, trackingUrl: 'https://x/orders/1' };

  it('says picked up, not delivered, as the order page does', () => {
    const r = statusUpdate({ ...base, newStatus: 'delivered', pickup: true });
    expect(r.subject).toBe('Order #1: Picked up');
    expect(r.text).not.toContain('delivered');
    expect(statusUpdate({ ...base, newStatus: 'delivered' }).subject).toBe('Order #1: Delivered');
  });

  it('is sent with the pickup flag when the owner marks a pickup order done, with no carrier or tracking', async () => {
    session = { user: { role: 'admin' } };
    const res = await patch(4, { status: 'delivered', carrier: '', tracking: '' });
    expect(res.status).toBe(200);
    expect(sendStatusUpdate).toHaveBeenCalledWith(expect.objectContaining({ newStatus: 'delivered', pickup: true }));
    // A shipped order's email is unchanged.
    sendStatusUpdate.mockClear();
    expect((await patch(5, { status: 'delivered', carrier: '', tracking: '' })).status).toBe(200);
    expect(sendStatusUpdate.mock.calls[0][0]).not.toHaveProperty('pickup');
  });

  it('still needs a carrier and tracking number to mark a shipped order Shipped', async () => {
    session = { user: { role: 'admin' } };
    expect((await patch(5, { status: 'shipped', carrier: '', tracking: '' })).status).toBe(400);
    expect((await patch(4, { status: 'shipped', carrier: 'USPS', tracking: '1Z' })).status).toBe(400);
  });
});

describe('carrier and tracking on the owner’s order page', () => {
  const props = { orderId: 1, carrier: '', tracking: '' };
  it('are not shown on a pickup order', () => {
    for (const status of ['processing', 'ready_for_pickup', 'delivered']) {
      const out = html(<FulfilmentForm {...props} status={status} fulfillment="pickup" />);
      expect(out).not.toContain('o-carrier');
      expect(out).not.toContain('o-tracking');
    }
  });

  it('requires carrier and tracking when marking Shipped, and keeps existing tracking editable', () => {
    const shipped = html(<FulfilmentForm {...props} status="shipped" fulfillment="ship" />);
    expect(shipped).toMatch(/<details[^>]* open[^>]*><summary>Shipping details \(required\)<\/summary>/);
    expect(shipped).toMatch(/<label[^>]*for="o-carrier"[^>]*>Carrier<\/label>/);
    expect(shipped).toMatch(/<input(?=[^>]*id="o-carrier")[^>]*required=""/);
    expect(shipped).toMatch(/<input(?=[^>]*id="o-tracking")[^>]*required=""/);

    const later = html(<FulfilmentForm {...props} carrier="USPS" tracking="9400" status="delivered" fulfillment="ship" />);
    expect(later).toMatch(/<details[^>]* open[^>]*><summary>Shipping details<\/summary>/);
    expect(later).toMatch(/<input(?=[^>]*id="o-tracking")[^>]*value="9400"/);
    expect(later).not.toMatch(/<input(?=[^>]*id="o-tracking")[^>]*(required|disabled)=""/);
  });

  it('keeps optional shipping fields behind a closed disclosure when no tracking is saved', () => {
    for (const status of ['processing', 'out_for_delivery', 'delivered']) {
      const output = html(<FulfilmentForm {...props} status={status} fulfillment="ship" />);
      expect(output).toMatch(/<details><summary>Shipping details<\/summary>/);
      expect(output).toContain('id="o-tracking"');
      expect(output).not.toMatch(/<input(?=[^>]*id="o-tracking")[^>]*required=""/);
    }
  });

  it('guides an older pickup order to Ready for pickup without asking for shipping details', async () => {
    session = { user: { role: 'admin' } };
    sqlite.exec("UPDATE orders SET fulfillment = 'ship', tracking_carrier = 'USPS', tracking_number = '9400' WHERE id = 4");
    const output = html(await AdminOrderPage({
      params: Promise.resolve({ id: '4' }),
      searchParams: Promise.resolve({ task: 'update' }),
    }));
    expect(output).toContain('Choose Ready for pickup when the order is ready.');
    expect(output).toMatch(/<input[^>]*value="ready_for_pickup"[^>]*\/><span>Ready for pickup<small[^>]*>Saving will email the customer/);
    expect(output).not.toContain('Shipping details');
    expect(output).not.toContain('id="o-carrier"');
    expect(output).not.toContain('id="o-tracking"');
  });
});

describe('the Artist’s Pick admin pieces card', () => {
  const css = read('app/(admin)/admin/menus/[id]/artist-pick/ArtistPick.module.css');
  it('cancels the shared help line’s upward pull, which drew it over the count', () => {
    // admin-ui .sectionHelp is margin-top -12px; inside the 6px-gap head that overlapped the "4 of 4 chosen" line.
    expect(read('app/(admin)/admin/admin-ui.module.css')).toMatch(/\.sectionHelp \{ margin: -12px/);
    expect(css).toMatch(/\.piecesHead > p \{ margin: 0; \}/);
  });
  it('draws the sticky save bar solid, so the list passes under it instead of showing through', () => {
    const bar = css.match(/\.saveBar \{[^}]*\}/)![0];
    expect(bar).toContain('position: sticky');
    expect(bar).toContain('background: var(--bg-secondary);');
    expect(bar).not.toContain('transparent');
  });
});

describe('the current collection’s page in the shop header', () => {
  const nav = [{ href: '/' }, { href: '/menus' }, { href: '/maker' }, { href: '/custom' }];
  const current = { slug: 'after-the-rain', shopHref: '/#menu', nav };

  it('underlines Menu, not Past menus, on the current collection’s Artist’s Pick page', () => {
    expect(navLinkActive('/', '/menus/after-the-rain/artist-pick', current)).toBe(true);
    expect(navLinkActive('/menus', '/menus/after-the-rain/artist-pick', current)).toBe(false);
  });

  it('keeps Past menus for a retired collection and the past menus list', () => {
    expect(navLinkActive('/menus', '/menus/harvest/artist-pick', current)).toBe(true);
    expect(navLinkActive('/menus', '/menus/harvest', current)).toBe(true);
    expect(navLinkActive('/menus', '/menus', current)).toBe(true);
    expect(navLinkActive('/', '/menus/harvest', current)).toBe(false);
  });

  it('picks the exact "The menu" link when the header has one, so Home is not underlined too', () => {
    const both = { ...current, nav: [{ href: '/' }, { href: '/#menu' }, { href: '/menus' }] };
    expect(navLinkActive('/#menu', '/menus/after-the-rain/artist-pick', both)).toBe(true);
    expect(navLinkActive('/', '/menus/after-the-rain/artist-pick', both)).toBe(false);
  });

  it('works as before with no current collection', () => {
    expect(navLinkActive('/menus', '/menus/after-the-rain/artist-pick', { ...current, slug: null })).toBe(true);
    expect(navLinkActive('/', '/', undefined)).toBe(true);
    expect(navLinkActive('/maker', '/maker', undefined)).toBe(true);
  });

  it('is wired from the layout’s current-menu lookup into the header', () => {
    expect(read('app/layout.tsx')).toContain("SELECT slug FROM menus WHERE status = 'current'");
    expect(read('app/layout.tsx')).toContain('currentMenu={currentMenu}');
    expect(read('components/Header.tsx')).toContain('navLinkActive(href, pathname, { slug: currentMenu, shopHref: shopWords(brand).backHref, nav })');
  });

  it('sets the serif on the collection page’s own words, as on the menus and piece pages', () => {
    const pick = read('app/menus/[slug]/artist-pick/pick.module.css');
    for (const cls of ['intro', 'fact', 'tileName']) {
      expect(pick.match(new RegExp(`^\\.${cls} \\{[^}]*\\}`, 'm'))![0]).toContain('font-family: var(--font-display)');
    }
  });
});
