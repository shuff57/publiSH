// Sales tax on staging against the Stripe sandbox (head office and a CA registration set up in the
// sandbox only). Turns tax on, places a shipped order to Chico, checks the tax shows before paying,
// lands on the order and is recorded in Stripe Tax once paid; then turns tax back off.
import { expect, test } from '@playwright/test';
import { ADMIN_STATE, fixture, stagingSql } from './staging';
import { buyerEmail, payWithCard, stripeField, waitPaid } from './pay';

test.describe.configure({ mode: 'serial' });

test.afterAll(() => {
  stagingSql('UPDATE shop_settings SET tax_enabled = 0 WHERE id = 1');
});

test('tax shows at checkout, is charged, and is recorded in Stripe Tax', async ({ browser, page, baseURL }) => {
  const admin = await browser.newContext({ storageState: ADMIN_STATE });
  const res = await admin.request.put('/api/admin/tax', {
    headers: { Origin: new URL(baseURL!).origin },
    data: { enabled: true, pickupAddress: { line1: '100 Main St', city: 'Chico', state: 'CA', postal_code: '95926' } },
  });
  expect(res.status(), await res.text()).toBe(200);
  await admin.close();

  await page.goto(`/piece/${fixture().slug}`);
  await page.getByRole('button', { name: 'Add to cart' }).click();
  await page.goto('/checkout?f=ship');
  const summary = page.getByRole('complementary', { name: 'Order summary' });
  await expect(summary.getByText('After your address')).toBeVisible();

  await (await stripeField(page, 'textbox', 'Full name')).fill('E2E Tax');
  const address = await stripeField(page, 'combobox', /Address/);
  await address.click();
  await address.pressSequentially('742 Evergreen Terrace', { delay: 30 });
  await page.waitForTimeout(1500);
  await address.press('Escape');
  await (await stripeField(page, 'textbox', 'City')).fill('Chico');
  await (await stripeField(page, 'combobox', 'State')).selectOption({ label: 'California' });
  await (await stripeField(page, 'textbox', /ZIP/)).fill('95926');

  // $1 piece + $9 shipping; California taxes the piece, not the shipping: 9.25% of $1 is $0.09.
  const taxRow = summary.locator('div', { has: page.getByText('Sales tax', { exact: true }) });
  await expect(taxRow.locator('dd')).toHaveText(/^\$0\.\d\d$/, { timeout: 20_000 });
  const shown = Number((await taxRow.locator('dd').textContent())!.replace('$', ''));
  expect(shown).toBeGreaterThan(0);

  const orderId = await payWithCard(page, buyerEmail('tax'));
  await expect(page.getByText('Sales tax')).toBeVisible();
  await waitPaid(orderId);

  // The webhook marks it paid; the tax transaction is written in the same step.
  let row: { tax_amount: number; tax_calculation_id: string | null; tax_transaction_id: string | null } | undefined;
  for (let i = 0; i < 15; i++) {
    [row] = stagingSql(`SELECT tax_amount, tax_calculation_id, tax_transaction_id FROM orders WHERE id = ${orderId}`);
    if (row?.tax_transaction_id) break;
    await new Promise((r) => setTimeout(r, 2000));
  }
  expect(row!.tax_amount).toBeCloseTo(shown, 2);
  expect(row!.tax_calculation_id).toMatch(/^taxcalc_/);
  expect(row!.tax_transaction_id).toMatch(/^tax_/);
});
