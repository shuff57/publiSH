// The Guest Book on staging: a sandbox pickup order is paid, marked delivered, reviewed through its
// private link (stars per piece, overall stars, a quotable comment), and the review then shows on the
// piece page, the menu card and the home page. The entry is deleted at the end.
import { expect, test } from '@playwright/test';
import { ADMIN_STATE, fixture, stagingSql } from './staging';
import { buyerEmail, payWithCard, waitPaid } from './pay';

test.describe.configure({ mode: 'serial' });

let orderId = 0;
const comment = `Lovely piece, E2E ${Date.now()}`;

test.afterAll(() => {
  if (!orderId) return;
  stagingSql(`DELETE FROM piece_ratings WHERE entry_id IN (SELECT id FROM guest_book WHERE order_id = ${orderId})`);
  stagingSql(`DELETE FROM guest_book WHERE order_id = ${orderId}`);
});

test('a delivered order is reviewed through its private link and shows on the shop', async ({ page, browser, baseURL }) => {
  test.setTimeout(240_000);
  const { slug, name } = fixture();
  await page.goto(`/piece/${slug}`);
  await page.getByRole('button', { name: 'Add to cart' }).click();
  await page.goto('/checkout?f=pickup');
  await page.locator('#co-name').fill('Robin Guest');
  orderId = await payWithCard(page, buyerEmail('guestbook'));
  await waitPaid(orderId);

  const admin = await browser.newContext({ storageState: ADMIN_STATE });
  const res = await admin.request.patch(`/api/admin/orders/${orderId}`, { headers: { Origin: new URL(baseURL!).origin }, data: { status: 'delivered' } });
  expect(res.status(), await res.text()).toBe(200);
  await admin.close();

  // The email would carry this link 7 days later; the test makes the token directly.
  stagingSql(`UPDATE orders SET review_token = 'e2e-review-${orderId}-abcdefghijkl' WHERE id = ${orderId}`);
  await page.goto(`/review/e2e-review-${orderId}-abcdefghijkl`);
  await expect(page.getByRole('heading', { level: 1, name: 'How was it?' })).toBeVisible();
  await expect(page.getByText('Robin G.', { exact: true })).toBeVisible();
  await page.getByRole('group', { name }).getByRole('radio', { name: /^5 stars/ }).check();
  await page.getByRole('group', { name: 'Your experience with 3D4U' }).getByRole('radio', { name: /^5 stars/ }).check();
  await page.locator('#rv-comment').fill(comment);
  await page.getByRole('checkbox', { name: /You may quote me/ }).check();
  await page.getByRole('button', { name: 'Add to the Guest Book' }).click();
  await expect(page.getByRole('heading', { name: 'Thank you.' })).toBeVisible();

  await page.goto(`/piece/${slug}`);
  await expect(page.getByRole('img', { name: /out of 5 stars, \d+ review/ }).first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'From the guest book' })).toBeVisible();
  await expect(page.getByText('Robin G.').first()).toBeVisible();

  // The anonymous home page is edge-cached for up to a minute (lib/edge-cache.ts).
  const guest = page.locator('section', { has: page.getByRole('heading', { name: 'From the guest book' }) });
  await expect
    .poll(async () => {
      await page.goto('/');
      return guest.getByText(comment).count();
    }, { timeout: 80_000, intervals: [5_000] })
    .toBe(1);
  await expect(guest.getByText('Robin G., verified buyer')).toBeVisible();
});
