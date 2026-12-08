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

test('make a page, publish it, put it in the menu, move it, delete it', async ({ browser }) => {
  test.setTimeout(180_000);
  const admin = await browser.newContext({ storageState: ADMIN_STATE });
  const page = await admin.newPage();
  const visitor = await (await browser.newContext()).newPage();

  // Make the page.
  await page.goto('/admin/pages');
  await page.getByRole('button', { name: 'New page' }).click();
  await page.getByLabel('Name').fill(name);
  await expect(page.getByLabel('Address')).toHaveValue(`/${slug}`);
  await page.getByRole('button', { name: 'Make the page' }).click();
  await page.waitForURL(/\/admin\/pages\/c-[a-z0-9]+$/);
  await expect(page.getByText('Not published yet')).toBeVisible();
  expect((await visitor.goto(`/${slug}`))?.status()).toBe(404);

  // Write something and publish.
  await page.getByRole('button', { name: name, exact: true }).click();
  await page.getByRole('region', { name: 'Content' }).getByLabel('Text', { exact: true }).fill(`Visitors read this. ${ts}`);
  await page.getByRole('button', { name: 'Publish' }).click();
  await expect(page.locator('[role="status"][aria-live="polite"]')).toContainText('Published', { timeout: 15_000 });
  await visitor.goto(`/${slug}`);
  await expect(visitor.getByRole('heading', { level: 1, name })).toBeVisible();
  await expect(visitor.getByText(`Visitors read this. ${ts}`)).toBeVisible();
  await expect(visitor).toHaveTitle(`${name} | 4U3D`);

  // Put it in the header menu (the editor's Menus panel).
  await page.goto('/admin/pages/home?panel=menus');
  const header = page.getByRole('group', { name: 'Header menu' });
  await header.getByRole('button', { name: 'Add a link' }).click();
  // Each link is two boxes: the words, then where it goes (a box with page suggestions).
  const boxes = header.locator('input');
  const n = await boxes.count();
  await boxes.nth(n - 2).fill('E2E link');
  await boxes.nth(n - 1).fill(`/${slug}`);
  await page.getByRole('button', { name: 'Save menus' }).click();
  await expect(page.getByText(/^Saved\./)).toBeVisible();
  await expect.poll(() => headerHref(visitor, 'E2E link'), { timeout: 40_000, intervals: [3_000] }).toBe(`/${slug}`);

  // Move it: the menu follows. The editor's Pages panel opens it, and has its settings.
  await page.getByRole('button', { name: 'Pages', exact: true }).click();
  await page.getByRole('link', { name: new RegExp(name) }).click();
  await page.waitForURL(/\/admin\/pages\/c-[a-z0-9]+\?panel=pages$/);
  await page.getByRole('button', { name: 'Page settings' }).click();
  await page.getByLabel('Address').fill(moved);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  expect((await visitor.goto(`/${moved}`))?.status()).toBe(200);
  expect((await visitor.goto(`/${slug}`))?.status()).toBe(404);
  await expect.poll(() => headerHref(visitor, 'E2E link'), { timeout: 40_000, intervals: [3_000] }).toBe(`/${moved}`);

  // Delete it: the address is gone and so is the menu link.
  await page.getByRole('button', { name: 'Page settings' }).click();
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Delete page' }).click();
  await page.waitForURL(/\/admin\/pages$/);
  expect((await visitor.goto(`/${moved}`))?.status()).toBe(404);
  await expect.poll(() => headerHref(visitor, 'E2E link'), { timeout: 40_000, intervals: [3_000] }).toBeNull();
  await admin.close();
});

test('a page can never take a shop address', async ({ browser }) => {
  const admin = await browser.newContext({ storageState: ADMIN_STATE });
  const page = await admin.newPage();
  await page.goto('/admin/pages');
  await page.getByRole('button', { name: 'New page' }).click();
  await page.getByLabel('Name').fill('Cart');
  await page.getByRole('button', { name: 'Make the page' }).click();
  await expect(page.getByText('/cart is already used by the shop')).toBeVisible();
  await admin.close();
});
