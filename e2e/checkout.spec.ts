// Real checkouts on staging with Stripe sandbox cards, the webhook marking them paid, and the
// maker fulfilling them in the admin. Buyers use example.com addresses (never delivered); the maker
// alert still goes to the address in staging Settings.
import { expect, test, type Page } from '@playwright/test';
import { ADMIN_STATE, fixture, stagingSql } from './staging';
import { buyerEmail, payWithCard, stripeField, waitPaid } from './pay';

test.describe.configure({ mode: 'serial' });

async function addFixtureToCart(page: Page, qty = 1) {
  const { slug } = fixture();
  await page.goto(`/piece/${slug}`);
  for (let i = 1; i < qty; i++) await page.getByRole('button', { name: 'One more' }).click();
  await page.getByRole('button', { name: 'Add to cart' }).click();
  await expect(page.getByText('Added to your cart.')).toBeVisible();
}

const remaining = () => stagingSql<{ stock_qty: number }>(`SELECT stock_qty FROM products WHERE id = ${fixture().pieceId}`)[0].stock_qty;

let shippedOrder = 0;
let pickupOrder = 0;

test('ship: pay with a card, see the receipt page, webhook marks it paid, stock goes down', async ({ page }) => {
  const before = remaining();
  await addFixtureToCart(page, 2);
  await page.goto('/cart');
  await page.getByRole('radio', { name: /Ship it/ }).check();
  await page.getByRole('link', { name: 'Checkout' }).click();
  await expect(page.getByRole('heading', { name: 'Shipping address' })).toBeVisible();

  await (await stripeField(page, 'textbox', 'Full name')).fill('E2E Test');
  const address = await stripeField(page, 'combobox', /Address/);
  // Typed, not filled: Stripe only opens the City/State/ZIP fields after real keystrokes.
  await address.click();
  await address.pressSequentially('742 Evergreen Terrace', { delay: 30 });
  await page.waitForTimeout(1500);
  await address.press('Escape');
  await (await stripeField(page, 'textbox', 'City')).fill('Chico');
  await (await stripeField(page, 'combobox', 'State')).selectOption({ label: 'California' });
  await (await stripeField(page, 'textbox', /ZIP/)).fill('95926');

  shippedOrder = await payWithCard(page, buyerEmail('ship'));
  await expect(page.getByText(`Order #${shippedOrder}`)).toBeVisible();
  await waitPaid(shippedOrder);
  expect(remaining()).toBe(before - 2);
});

test('pickup: pay with a card and no address', async ({ page }) => {
  await addFixtureToCart(page);
  await page.goto('/checkout?f=pickup');
  await page.locator('#co-name').fill('E2E Pickup');
  await expect(page.getByRole('heading', { name: 'Shipping address' })).toHaveCount(0);
  pickupOrder = await payWithCard(page, buyerEmail('pickup'));
  const row = await waitPaid(pickupOrder);
  expect(row.status).toBe('pending');
  const [o] = stagingSql<{ fulfillment: string; shipping_amount: number }>(`SELECT fulfillment, shipping_amount FROM orders WHERE id = ${pickupOrder}`);
  expect(o).toEqual({ fulfillment: 'pickup', shipping_amount: 0 });
});

test('a discount code from a share link: 10% off, kept on the order, and Stripe charges the rest', async ({ page }) => {
  const code = `E2E${Date.now() % 1_000_000}`;
  stagingSql(`INSERT INTO discount_codes (code, kind, value, note) VALUES ('${code}', 'percent', 10, 'e2e')`);
  await page.goto(`/?code=${code.toLowerCase()}`);
  await addFixtureToCart(page);
  await page.goto('/checkout?f=pickup');
  await expect(page.getByText(`Code ${code}: 10% off`)).toBeVisible();
  await page.locator('#co-name').fill('E2E Code');
  const orderId = await payWithCard(page, buyerEmail('code'));
  await waitPaid(orderId);
  const { price } = fixture();
  const off = Math.round(price * 100 * 0.1) / 100;
  const [o] = stagingSql<{ discount_code: string; discount_amount: number; total_amount: number; tax_amount: number }>(
    `SELECT discount_code, discount_amount, total_amount, tax_amount FROM orders WHERE id = ${orderId}`
  );
  expect(o.discount_code).toBe(code);
  expect(o.discount_amount).toBeCloseTo(off, 2);
  expect(o.total_amount).toBeCloseTo(price - off + (o.tax_amount ?? 0), 2);
});

test.describe('admin fulfils the orders', () => {
  test.use({ storageState: ADMIN_STATE });

  async function setStatus(page: Page, orderId: number, status: string, extra?: (p: Page) => Promise<void>) {
    await page.goto(`/admin/orders/${orderId}`);
    await expect(page.getByRole('heading', { name: `Order #${orderId}` })).toBeVisible();
    await page.locator('#o-status').selectOption(status);
    if (extra) await extra(page);
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText(/^Saved\./)).toBeVisible();
    const [row] = stagingSql<{ status: string }>(`SELECT status FROM orders WHERE id = ${orderId}`);
    expect(row.status).toBe(status);
  }

  test('a shipped order needs a carrier and tracking number', async ({ page }) => {
    test.skip(!shippedOrder, 'the ship checkout failed');
    await page.goto(`/admin/orders/${shippedOrder}`);
    await page.locator('#o-status').selectOption('shipped');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Shipped orders need a carrier and a tracking number')).toBeVisible();
    await setStatus(page, shippedOrder, 'shipped', async (p) => {
      await p.locator('#o-carrier').fill('USPS');
      await p.locator('#o-tracking').fill('9400100000000000000000');
    });
  });

  test('a pickup order can be marked ready for pickup, not shipped', async ({ page }) => {
    test.skip(!pickupOrder, 'the pickup checkout failed');
    await page.goto(`/admin/orders/${pickupOrder}`);
    await expect(page.locator('#o-status option[value="shipped"]')).toHaveCount(0);
    await setStatus(page, pickupOrder, 'ready_for_pickup');
  });
});

