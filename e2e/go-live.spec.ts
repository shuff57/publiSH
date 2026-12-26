// The Go Live switch on staging: the admin takes the shop offline, a visitor is sent to /offline but
// can still use the request form, the admin still sees the shop, checkout refuses orders, and the
// admin brings it back. The shop is always switched back live at the end, even on failure.
import { expect, test, type APIRequestContext, type Browser } from '@playwright/test';
import { ADMIN_STATE, fixture, stagingSql } from './staging';

test.describe.configure({ mode: 'serial' });

// Each Worker isolate caches the flag for 10 seconds, so wait for the change to reach this visitor.
async function untilRedirect(browser: Browser, expectOffline: boolean) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  for (let i = 0; i < 20; i++) {
    await page.goto(`/?t=${Date.now()}`);
    if (new URL(page.url()).pathname === (expectOffline ? '/offline' : '/')) break;
    await page.waitForTimeout(1500);
  }
  return { ctx, page };
}

async function setLive(request: APIRequestContext, baseURL: string, live: boolean) {
  const res = await request.put('/api/admin/live', { headers: { Origin: new URL(baseURL).origin }, data: { live } });
  expect(res.status(), await res.text()).toBe(200);
}

test.afterAll(async () => {
  stagingSql('UPDATE shop_settings SET live = 1 WHERE id = 1');
  // Every Worker isolate caches the flag for 10 seconds: let them all see "live" before the next spec.
  await new Promise((r) => setTimeout(r, 11_000));
});

test('offline: visitors see /offline and can still ask about a bespoke piece; checkout refuses', async ({ browser, baseURL }) => {
  const admin = await browser.newContext({ storageState: ADMIN_STATE });
  await setLive(admin.request, baseURL!, false);

  const { ctx, page } = await untilRedirect(browser, true);
  await expect(page).toHaveURL(/\/offline$/);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  await page.getByRole('link', { name: 'Ask about a bespoke piece' }).click();
  await expect(page).toHaveURL(/\/custom$/);
  // Another Worker isolate may still hold the cached flag for up to 10 seconds.
  await expect
    .poll(async () => {
      await page.goto(`/piece/${fixture().slug}?t=${Date.now()}`);
      return new URL(page.url()).pathname;
    }, { timeout: 30_000, intervals: [1500] })
    .toBe('/offline');

  const res = await page.request.post('/api/checkout/session', {
    headers: { Origin: new URL(baseURL!).origin },
    data: { items: [{ productId: fixture().pieceId, qty: 1 }], fulfillment: 'pickup', customer: { name: 'E2E', email: 'e2e-offline@example.com' } },
  });
  expect(res.status()).toBe(503);
  await ctx.close();

  // The admin still sees the whole shop, and the admin header says Site offline.
  const adminPage = await admin.newPage();
  await adminPage.goto(`/piece/${fixture().slug}`);
  await expect(adminPage).toHaveURL(new RegExp(`/piece/${fixture().slug}$`));
  await adminPage.goto('/admin/settings');
  await expect(adminPage.getByRole('link', { name: /^Site offline/ }).first()).toBeVisible();
  await expect(adminPage.getByRole('heading', { name: 'Your shop is offline' })).toBeVisible();

  // Back live from the Settings card (confirm dialog accepted).
  adminPage.once('dialog', (d) => d.accept());
  await adminPage.getByRole('button', { name: 'Go live' }).click();
  await expect(adminPage.getByRole('heading', { name: 'Your shop is live' })).toBeVisible();
  // The header has nothing to warn about any more: its link is the way to the site.
  await expect(adminPage.getByRole('link', { name: /^Site offline/ })).toHaveCount(0);
  await expect(adminPage.getByRole('link', { name: 'See my site' }).first()).toBeVisible();
  await admin.close();

  const back = await untilRedirect(browser, false);
  // Either straight to the shop, or via /offline, which sends visitors home once the shop is live.
  expect(new URL(back.page.url()).pathname).toBe('/');
  await back.ctx.close();
});
