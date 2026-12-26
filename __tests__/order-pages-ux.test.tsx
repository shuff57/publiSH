// What a buyer reads on their order page and account page. Made-up customer, in-memory database.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { openMemoryDb, d1, type DatabaseSync } from './helpers/sqlite-d1';

let sqlite: DatabaseSync;
const session: unknown = { user: { id: '1', role: 'customer', customerId: 1, email: 'ann@x.com' } };

vi.mock('@/lib/db', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/db')>()), getD1: () => d1(sqlite) }));
vi.mock('@/lib/auth/config', () => ({ auth: async () => session }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => {} }),
  notFound: () => { throw new Error('NEXT_NOT_FOUND'); },
  redirect: () => { throw new Error('NEXT_REDIRECT'); },
}));

const { default: OrderPage } = await import('@/app/orders/[id]/page');
const read = (f: string) => readFileSync(path.join(process.cwd(), f), 'utf8');
const html = (el: unknown) => renderToStaticMarkup(el as React.ReactElement);

beforeEach(() => {
  sqlite = openMemoryDb();
  const dir = path.join(process.cwd(), 'migrations');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) sqlite.exec(readFileSync(path.join(dir, f), 'utf8'));
  sqlite.exec(`
    INSERT INTO customers (id, name, email, password_hash, salt) VALUES (1, 'Ann', 'ann@x.com', 'h', 's');
    INSERT INTO orders (id, customer_id, status, total_amount, created_at, stripe_payment_intent_id) VALUES (1, 1, 'shipped', 30, '2026-01-03 00:00:00', 'pi_1');
  `);
});

describe('the buyer’s order page', () => {
  it('says in one line that they are emailed, and keeps the long how-it-works text behind a control', async () => {
    const out = html(await OrderPage({ params: Promise.resolve({ id: '1' }), searchParams: Promise.resolve({}) }));
    expect(out).toContain('We email you each time your order moves.');
    expect(out).toMatch(/<details[^>]*>\s*<summary>How updates work<\/summary>/);
    // The long rules are still there, just folded.
    expect(out).toContain('Nothing here follows the carrier');
    expect(out.indexOf('We email you each time')).toBeLessThan(out.indexOf('How updates work'));
  });

  it('keeps Back to Account as the one button for an ordinary order', async () => {
    const out = html(await OrderPage({ params: Promise.resolve({ id: '1' }), searchParams: Promise.resolve({}) }));
    expect(out).toMatch(/<a[^>]*class="btn"[^>]*href="\/account"[^>]*>\s*Back to Account/);
    expect(out).not.toContain('My collection');
  });
});

describe('Artist’s Pick order page and the account page (source checks: they need a lot of seed data to render)', () => {
  const order = read('app/orders/[id]/page.tsx');
  const account = read('app/account/page.tsx');

  it('leads an Artist’s Pick order to the shelf, with going back as the quieter choice, and explains Proud to Pay', () => {
    expect(order).toMatch(/artistPick \? \(\s*<>\s*<Link href="\/account\/collection" className="btn">\s*My collection/);
    expect(order).toMatch(/<Link href="\/account" className="btn-outline">\s*Back to account/);
    expect(order).toContain('(your extra for the artist)');
  });

  it('makes each order on the account page a link, and My collection the main button', () => {
    expect(account).toContain('href={`/orders/${order.id}`}');
    expect(account).toContain('View order and its status');
    expect(account).toContain('<Link href="/account/collection" className="btn">My collection</Link>');
    expect(account).toContain('<SignOutButton className="btn-outline" />');
  });

  it('marks a finished step with a check, not colour alone', () => {
    const css = read('app/orders/[id]/orders.module.css');
    expect(css).toMatch(/\.step\[data-state='done'\] \.dot::after/);
  });
});

describe('pickup wording and back links on the buyer pages', () => {
  const page = async (id: number) => html(await OrderPage({ params: Promise.resolve({ id: String(id) }), searchParams: Promise.resolve({}) }));
  beforeEach(() => {
    sqlite.exec(`
      INSERT INTO orders (id, customer_id, status, total_amount, created_at, stripe_payment_intent_id, shipping_address, fulfillment) VALUES
        (2, 1, 'ready_for_pickup', 30, '2026-01-03 00:00:00', 'pi_2', 'Local pickup\nAnn\n555-0100', 'pickup'),
        (3, 1, 'shipped', 30, '2026-01-03 00:00:00', 'pi_3', '1 Test Lane\nSpringfield', 'ship');
    `);
  });

  it('heads a pickup order\'s block "Pickup", and only a shipped one "Ship to"', async () => {
    const pickup = await page(2);
    expect(pickup).toMatch(/<p class="form-label[^"]*">Pickup<\/p>/);
    expect(pickup).not.toContain('Ship to');
    const shipped = await page(3);
    expect(shipped).toMatch(/<p class="form-label[^"]*">Ship to<\/p>/);
    expect(shipped).not.toMatch(/>Pickup</);
  });

  it('leads back to the account with the arrow eyebrow, as on the cart and checkout', async () => {
    const out = await page(3);
    expect(out).toMatch(/<a[^>]*href="\/account"[^>]*><svg[^>]*aria-hidden="true"[^>]*>.*?<\/svg> Account<\/a>/);
    const shelf = read('app/account/collection/page.tsx');
    expect(shelf).not.toContain('Back to account');
    expect(shelf).toMatch(/<Link href="\/account" className=\{account\.back\}>\s*<ArrowLeft size=\{14\} weight="light" aria-hidden="true" \/> Account/);
    expect(read('app/account/account.module.css')).toMatch(/\.back \{[^}]*text-transform: uppercase/);
  });
});
