// Site style on staging: try a light palette on the live preview, see an unreadable accent refused
// with a suggestion, save, check a visitor gets it (and the admin does not), then go back to the
// original look. Whatever look staging had before is put back at the end.
import { expect, test, type Page } from '@playwright/test';
import { ADMIN_STATE, stagingSql } from './staging';

let before: { data: string } | undefined;
const q = (v: string) => `'${v.replace(/'/g, "''")}'`;

test.beforeAll(() => {
  before = stagingSql<{ data: string }>('SELECT data FROM site_theme WHERE id = 1')[0];
});
test.afterAll(() => {
  stagingSql('DELETE FROM site_theme');
  if (before) stagingSql(`INSERT INTO site_theme (id, data) VALUES (1, ${q(before.data)})`);
});

const bg = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);

test('try a palette, save it, visitors see it, then back to the original look', async ({ browser }) => {
  test.setTimeout(150_000);
  const admin = await browser.newContext({ storageState: ADMIN_STATE });
  const page = await admin.newPage();
  await page.goto('/admin/pages');
  await page.getByRole('link', { name: /Site style/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Site style' })).toBeVisible();
  const preview = page.frameLocator('iframe');
  await expect(preview.locator('main')).toBeVisible();

  // Ivory turns the preview light; the admin around it stays dark.
  await page.getByRole('radio', { name: /Ivory/ }).check();
  await expect.poll(() => preview.locator('body').evaluate((b) => getComputedStyle(b).backgroundColor)).toBe('rgb(246, 241, 231)');
  expect(await bg(page)).not.toBe('rgb(246, 241, 231)');

  // Bronze is too light for buttons with light text on Ivory: refused, with a darker one offered.
  await page.getByRole('checkbox', { name: 'Use my own accent colour' }).check();
  await page.getByRole('textbox', { name: 'Accent colour code' }).fill('#A9744A');
  await expect(page.getByText(/Too hard to read on Ivory/)).toBeVisible();
  await page.getByRole('button', { name: /^Use #[0-9A-F]{6}$/ }).click();
  await expect(page.getByText('Buttons and links stay easy to read on Ivory.')).toBeVisible();

  await page.getByRole('radio', { name: /Pill/ }).check();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(/^Saved\./)).toBeVisible();

  // A visitor gets the new look (each Worker isolate re-reads it within 15 seconds).
  const visitor = await (await browser.newContext()).newPage();
  await expect
    .poll(async () => {
      await visitor.goto(`/maker?t=${Date.now()}`);
      return bg(visitor);
    }, { timeout: 40_000, intervals: [3_000] })
    .toBe('rgb(246, 241, 231)');
  expect(await visitor.locator('.btn').first().evaluate((b) => getComputedStyle(b).borderRadius)).toBe('999px');

  // The admin keeps its own look.
  await page.goto('/admin/pages');
  expect(await bg(page)).toBe('rgb(13, 12, 11)');

  // Back to the original.
  await page.goto('/admin/pages/style');
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Original look' }).click();
  await expect(page.getByText(/^Back to the original look/)).toBeVisible();
  await expect
    .poll(async () => {
      await visitor.goto(`/maker?t=${Date.now()}`);
      return bg(visitor);
    }, { timeout: 40_000, intervals: [3_000] })
    .toBe('rgb(13, 12, 11)');
  await admin.close();
});
