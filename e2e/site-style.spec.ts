// Site style on staging, in the page editor's Style panel: try a light palette on the live preview,
// see an unreadable accent refused with a suggestion, publish, check a visitor gets it (and the admin
// does not), then go back to the original look. Whatever look staging had before is put back at the end.
// The Maker page is the one published (page-builder.spec publishes it too).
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

/** Publish from the page editor: its button, then the one question. */
async function publish(page: Page) {
  await page.locator('[data-publish]').click();
  // A look goes to the whole site, and the question says so.
  await expect(page.getByRole('dialog')).toContainText('Your new colors show on every page.');
  await page.getByRole('dialog', { name: 'Publish your changes?' }).getByRole('button', { name: /^(Yes, publish|Publish anyway)$/ }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Published! Your site is up to date' })).toBeVisible({ timeout: 15_000 });
}

const bg = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);

test('try a palette, publish it, visitors see it, then back to the original look', async ({ browser }) => {
  test.setTimeout(150_000);
  const admin = await browser.newContext({ storageState: ADMIN_STATE });
  const page = await admin.newPage();
  // Admin → Pages → Site style opens the editor's Style panel.
  await page.goto('/admin/pages?view=more');
  await expect(page.getByRole('link', { name: /Site style/ })).toHaveAttribute('href', '/admin/pages/home?panel=looks');
  await page.goto('/admin/pages/maker?panel=style');
  await expect(page.getByRole('complementary').getByRole('heading', { level: 2, name: 'Colors and style' })).toBeVisible();
  const preview = page.frameLocator('iframe');
  await expect(preview.locator('main')).toBeVisible();

  // Ivory turns the preview light; the admin around it stays dark.
  await page.getByRole('button', { name: 'More colors' }).click();
  await page.getByRole('radio', { name: /Ivory/ }).check();
  await expect.poll(() => preview.locator('body').evaluate((b) => getComputedStyle(b).backgroundColor)).toBe('rgb(246, 241, 231)');
  expect(await bg(page)).not.toBe('rgb(246, 241, 231)');

  // Bronze is too light for buttons with light text on Ivory: refused, with a darker one offered.
  await page.getByRole('checkbox', { name: 'Use my own accent color' }).check();
  await page.getByRole('textbox', { name: 'Accent color code' }).fill('#A9744A');
  await expect(page.getByText(/Too hard to read on Ivory/)).toBeVisible();
  await page.getByRole('button', { name: /^Use #[0-9A-F]{6}$/ }).click();
  await expect(page.getByText('Buttons and links stay easy to read on Ivory.')).toBeVisible();

  await page.getByRole('button', { name: 'Buttons', exact: true }).click();
  await page.getByRole('radio', { name: /Pill/ }).check();
  // The new style is in the draft until Publish.
  await expect(page.getByText('This draft changes the site style.')).toBeVisible();
  await publish(page);

  // A visitor gets the new look (each Worker isolate re-reads it within 15 seconds).
  const visitor = await (await browser.newContext()).newPage();
  await expect
    .poll(async () => {
      await visitor.goto(`/maker?t=${Date.now()}`);
      return bg(visitor);
    }, { timeout: 40_000, intervals: [3_000] })
    .toBe('rgb(246, 241, 231)');
  expect(await visitor.locator('.btn').first().evaluate((b) => getComputedStyle(b).borderRadius)).toBe('999px');

  // The admin keeps its own look: publiSH's, the same on every site (light here).
  await page.goto('/admin/pages');
  expect(await bg(page)).toBe('rgb(244, 244, 241)');

  // Back to the original: the old address still lands in the Style panel.
  await page.goto('/admin/pages/style');
  await page.waitForURL(/\/admin\/pages\/home\?panel=style$/);
  await page.goto('/admin/pages/maker?panel=style');
  await expect(page.getByRole('radio', { name: /Ivory/ })).toBeChecked();
  await page.getByText('Advanced style options', { exact: true }).click();
  await page.getByRole('button', { name: 'Original look' }).click();
  await publish(page);
  await expect
    .poll(async () => {
      await visitor.goto(`/maker?t=${Date.now()}`);
      return bg(visitor);
    }, { timeout: 40_000, intervals: [3_000] })
    .toBe('rgb(13, 12, 11)');
  await admin.close();
});
