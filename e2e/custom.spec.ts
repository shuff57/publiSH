// Private listings on staging: the admin makes one in Admin → Custom, a visitor with the link adds it
// to the normal cart and pays (Stripe sandbox), the link then says Paid, and it can't be bought twice.
// The listing is deleted at the end.
import { expect, test } from '@playwright/test';
import { ADMIN_STATE, stagingSql } from './staging';
import { buyerEmail, payWithCard, waitPaid } from './pay';

test.describe.configure({ mode: 'serial' });

let listingId = 0;
let token = '';

test.afterAll(() => {
  if (listingId) stagingSql(`UPDATE products SET archived_at = CURRENT_TIMESTAMP, visible = 0 WHERE id = ${listingId}`);
});

test('the admin makes a private listing and gets a link to send', async ({ browser }) => {
  const admin = await browser.newContext({ storageState: ADMIN_STATE });
  const page = await admin.newPage();
  await page.goto('/admin/custom');
  await expect(page.getByRole('heading', { level: 1, name: 'Custom' })).toBeVisible();
  await page.goto('/admin/custom/new');
  await page.locator('#cf-name').fill(`E2E custom print ${Date.now()}`);
  await page.locator('#cf-price').fill('2');
  await page.locator('#cf-story').fill('Made by the e2e tests.');
  await page.getByRole('button', { name: 'Buyer' }).click();
  await page.locator('#cf-for').fill('E2E buyer');
  await expect(page.locator('#cf-exp')).not.toHaveValue(''); // 30 days by default
  await page.getByRole('button', { name: 'Create link' }).click();
  await page.waitForURL(/\/admin\/custom\/\d+$/);
  listingId = Number(page.url().split('/').pop());
  const url = (await page.locator('[translate="no"]').textContent())!.trim();
  expect(url).toMatch(/^https:\/\/.+\/p\/[A-Za-z0-9_-]{24}$/);
  token = url.split('/p/')[1];
  await admin.close();
});

test('a visitor with the link pays through the normal cart; then it shows Paid', async ({ page }) => {
  test.skip(!token, 'listing not created');
  await page.goto(`/p/${token}`);
  await expect(page.getByText('Your bespoke piece')).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  await page.getByRole('button', { name: 'Add to cart' }).click();
  await expect(page.getByText('Added to your cart.')).toBeVisible();

  await page.goto('/cart');
  const line = page.locator(`a[href="/p/${token}"]`).filter({ hasText: /E2E custom print/ });
  await expect(line).toBeVisible();
  await page.goto('/checkout?f=pickup');
  await page.locator('#co-name').fill('E2E Custom');
  const orderId = await payWithCard(page, buyerEmail('custom'));
  await waitPaid(orderId);

  await page.goto(`/p/${token}`);
  await expect(page.getByText(/^Paid\. Thank you/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add to cart' })).toHaveCount(0);
});

test('a wrong link is a 404', async ({ page }) => {
  const res = await page.goto('/p/AAAAAAAAAAAAAAAAAAAAAAAA');
  expect(res?.status()).toBe(404);
});
