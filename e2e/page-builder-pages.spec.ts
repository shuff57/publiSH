// Pages the owner makes, and the menus, on staging: make a page, publish it, add it to the header
// menu, move it to a new address (the menu follows), delete it (the menu link goes, the address 404s).
// The menus are put back as they were and any test pages are deleted at the end.
import { expect, test, type Page } from '@playwright/test';
import { ADMIN_STATE, stagingSql } from './staging';

test.describe.configure({ mode: 'serial' });

const ts = Date.now();
const name = `E2E Notes ${ts}`;
const slug = `e2e-notes-${ts}`;
const moved = `e2e-moved-${ts}`;
type MenuRow = { key: string; data: string; updated_at: string };
let menusBefore: MenuRow[] = [];
const q = (v: string) => `'${v.replace(/'/g, "''")}'`;

test.beforeAll(() => {
  menusBefore = stagingSql<MenuRow>('SELECT key, data, updated_at FROM site_menus');
});

test.afterAll(() => {
  stagingSql(`DELETE FROM site_page_versions WHERE page_key IN (SELECT key FROM site_pages WHERE slug LIKE 'e2e-%')`);
  stagingSql(`DELETE FROM site_pages WHERE slug LIKE 'e2e-%'`);
  stagingSql('DELETE FROM site_menus');
  for (const m of menusBefore) stagingSql(`INSERT INTO site_menus (key, data, updated_at) VALUES (${q(m.key)}, ${q(m.data)}, ${q(m.updated_at)})`);
});

/** The header link as a visitor sees it. Menus are cached per Worker isolate for 15 seconds. */
async function headerHref(page: Page, label: string) {
  await page.goto(`/menus?t=${Date.now()}`);
  const link = page.getByRole('navigation', { name: 'Main', exact: true }).getByRole('link', { name: label });
  return (await link.count()) ? link.getAttribute('href') : null;
}

/** Publish from the page editor: its button, then the one question. */
async function publish(page: Page) {
  await page.locator('[data-publish]').click();
  await page.getByRole('dialog', { name: 'Publish your changes?' }).getByRole('button', { name: /^(Yes, publish|Publish anyway)$/ }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Published! Your site is up to date' })).toBeVisible({ timeout: 15_000 });
}

test('make a page, publish it, put it in the menu, move it, delete it', async ({ browser }) => {
  test.setTimeout(180_000);
  const admin = await browser.newContext({ storageState: ADMIN_STATE });
  const page = await admin.newPage();
  const visitor = await (await browser.newContext()).newPage();

  // Make the page.
  await page.goto('/admin/pages');
  await page.getByText('Edit another page').click();
  await page.getByRole('button', { name: 'New page' }).click();
  await page.getByLabel('Name').fill(name);
  await expect(page.getByLabel('Address')).toHaveValue(`/${slug}`);
  await page.getByRole('button', { name: 'Make the page' }).click();
  await page.waitForURL(/\/admin\/pages\/c-[a-z0-9]+$/);
  const frame = page.frameLocator('iframe').first();
  await expect(frame.getByRole('heading', { level: 1, name })).toBeVisible();
  await expect(page.locator('[data-publish]')).toHaveText('Publish to my site');
  expect((await visitor.goto(`/${slug}`))?.status()).toBe(404);

  // Write something and publish.
  await frame.getByRole('heading', { level: 1, name }).click();
  await page.keyboard.press('Escape');
  await frame.locator('[data-bar]').getByRole('button', { name: /^Edit / }).click();
  const settings = page.getByRole('complementary', { name: 'Section settings' });
  // The last section can be hidden, but publishing an empty page needs a warning.
  const hide = settings.getByRole('button', { name: 'Hide it' });
  await hide.click();
  await expect(hide).toHaveCount(0);
  await expect(settings.getByRole('button', { name: 'Show it' })).toBeVisible();
  await page.locator('[data-publish]').click();
  const ask = page.getByRole('dialog', { name: 'Publish your changes?' });
  await expect(ask).toContainText('The page is empty. Visitors would see a blank page.');
  await expect(ask.getByRole('button', { name: 'Publish anyway' })).toBeVisible();
  await ask.getByRole('button', { name: 'Keep editing' }).click();
  await page.locator('header').getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(hide).toBeVisible();
  await settings.getByRole('textbox', { name: 'Text', exact: true }).fill(`Visitors read this. ${ts}`);
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(frame.getByText(`Visitors read this. ${ts}`)).toBeVisible();
  await expect(frame.locator('[contenteditable]')).toHaveCount(0);
  await publish(page);
  await visitor.goto(`/${slug}`);
  await expect(visitor.getByRole('heading', { level: 1, name })).toBeVisible();
  await expect(visitor.getByText(`Visitors read this. ${ts}`)).toBeVisible();
  await expect(visitor).toHaveTitle(`${name} | 4U3D`);

  // Put it in the header menu (the editor's Menus panel).
  await page.goto('/admin/pages/home?panel=menus');
  const menus = page.getByRole('complementary', { name: 'Menus' });
  await expect(menus.getByRole('heading', { name: 'Menu and footer' })).toBeVisible();
  await menus.getByText('Top links', { exact: true }).click();
  await page.getByRole('button', { name: 'Add a link' }).click();
  await expect(menus.getByRole('button', { name: 'Home', exact: true })).toBeVisible();
  // A short list of pages has no search box.
  const find = menus.getByRole('searchbox', { name: 'Find pages' });
  if (await find.count()) await find.fill(name);
  await menus.getByRole('button', { name, exact: true }).click();
  await page.getByLabel('Link text').fill('E2E link');
  await menus.getByRole('button', { name: 'Done', exact: true }).last().click();
  await menus.getByRole('button', { name: 'Save menus' }).click();
  await expect(menus.getByText(/^Saved\./)).toBeVisible();
  await expect.poll(() => headerHref(visitor, 'E2E link'), { timeout: 40_000, intervals: [3_000] }).toBe(`/${slug}`);

  // Move it: the menu follows. The editor's Pages panel opens it, and has its settings.
  await page.getByRole('button', { name: /change to another page/i }).click();
  await page.getByRole('link', { name: new RegExp(name) }).click();
  await page.waitForURL(/\/admin\/pages\/c-[a-z0-9]+\?panel=pages$/);
  await page.getByRole('button', { name: 'Page settings' }).click();
  await page.getByLabel('Address').fill(moved);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  expect((await visitor.goto(`/${moved}`))?.status()).toBe(200);
  // The old address keeps working: a 301 to the new one (lib/redirects.ts), the visitor's query going along.
  const old = await visitor.goto(`/${slug}?from=e2e`);
  expect(old?.request().redirectedFrom()?.url()).toMatch(new RegExp(`/${slug}\\?from=e2e$`));
  expect(new URL(old!.url()).pathname + new URL(old!.url()).search).toBe(`/${moved}?from=e2e`);
  await expect.poll(() => headerHref(visitor, 'E2E link'), { timeout: 40_000, intervals: [3_000] }).toBe(`/${moved}`);

  // Delete it, sending its visitors nowhere: both addresses are gone and so is the menu link.
  await page.getByRole('button', { name: 'Page settings' }).click();
  await page.getByRole('button', { name: 'Delete page' }).click();
  await expect(page.locator('#ps-sendto button')).toContainText('See “Page not found”');
  await page.getByRole('button', { name: 'Delete page' }).click();
  await page.waitForURL(/\/admin\/pages$/);
  expect((await visitor.goto(`/${moved}`))?.status()).toBe(404);
  expect((await visitor.goto(`/${slug}`))?.status()).toBe(404);
  await expect.poll(() => headerHref(visitor, 'E2E link'), { timeout: 40_000, intervals: [3_000] }).toBeNull();
  await admin.close();
});

test('a page can never take a shop address', async ({ browser }) => {
  const admin = await browser.newContext({ storageState: ADMIN_STATE });
  const page = await admin.newPage();
  await page.goto('/admin/pages');
  await page.getByText('Edit another page').click();
  await page.getByRole('button', { name: 'New page' }).click();
  await page.getByLabel('Name').fill('Cart');
  await page.getByRole('button', { name: 'Make the page' }).click();
  await expect(page.getByText('/cart is already used by the shop')).toBeVisible();
  await admin.close();
});
