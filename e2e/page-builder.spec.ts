// The page builder on staging: the admin types straight onto the maker page preview, adds a section
// and publishes; a visitor sees it only after Publish. On a phone, the editor's parts are tabs.
// The maker page (its draft, published copy and history) is put back exactly as it was at the end.
import { expect, test } from '@playwright/test';
import { pickEditorView } from './editor-view';
import { ADMIN_STATE, stagingSql } from './staging';

test.describe.configure({ mode: 'serial' });

const stamp = `E2E ${Date.now()}`;
type Row = { draft: string | null; published: string | null; draft_updated_at: string | null; published_at: string | null };
let before: Row | null = null;
let maxVersion = 0;

const q = (v: string | null) => (v == null ? 'NULL' : `'${v.replace(/'/g, "''")}'`);

test.beforeAll(() => {
  before = stagingSql<Row>(`SELECT draft, published, draft_updated_at, published_at FROM site_pages WHERE key = 'maker'`)[0] ?? null;
  maxVersion = Number(stagingSql<{ n: number | null }>(`SELECT MAX(id) AS n FROM site_page_versions`)[0]?.n ?? 0);
});

test.afterAll(() => {
  stagingSql(`DELETE FROM site_page_versions WHERE page_key = 'maker' AND id > ${maxVersion}`);
  if (!before) stagingSql(`DELETE FROM site_pages WHERE key = 'maker'`);
  else
    stagingSql(
      `UPDATE site_pages SET draft = ${q(before.draft)}, published = ${q(before.published)}, draft_updated_at = ${q(before.draft_updated_at)}, published_at = ${q(before.published_at)} WHERE key = 'maker'`
    );
});

test('type on the page, add a section, publish; visitors see it only after Publish', async ({ browser }) => {
  test.setTimeout(150_000);
  const admin = await browser.newContext({ storageState: ADMIN_STATE });
  await pickEditorView(admin, 'guided');
  const page = await admin.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/admin/pages/maker');
  await page.getByRole('button', { name: 'Advanced' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /The maker/ })).toBeVisible();
  const frame = page.frameLocator('iframe');
  // The editor's save line (the drag-and-drop helper has a hidden status region of its own).
  const status = page.locator('[role="status"][aria-live="polite"]');

  // Click the opening line on the page and type.
  const lede = frame.locator('[data-sid] p[contenteditable]').first();
  await lede.click();
  await page.keyboard.press('End');
  await page.keyboard.type(` ${stamp}`);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('region', { name: 'Content' }).getByLabel('Opening line')).toHaveValue(new RegExp(stamp));
  await expect(status).toContainText('Draft saved', { timeout: 15_000 });

  // A visitor does not see a draft.
  const visitor = await browser.newContext();
  const v = await visitor.newPage();
  await v.goto('/maker');
  await expect(v.getByText(stamp)).toHaveCount(0);

  // Add a Questions section after it (Add in the editor's rail) and give it a heading in the side panel.
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByPlaceholder('Find sections to add').fill('Questions');
  await page.getByRole('button', { name: /^Questions/ }).click();
  await page.getByRole('region', { name: 'Content' }).getByLabel('Heading').fill(`Questions ${stamp}`);
  await expect(frame.getByRole('heading', { name: `Questions ${stamp}` })).toBeVisible();

  await page.getByRole('button', { name: 'Preview & publish' }).click();
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^Publish/ }).click();
  await expect(status).toContainText('Published', { timeout: 15_000 });
  await expect(page.getByRole('button', { name: 'Publish', exact: true })).toHaveCount(0);

  await v.goto('/maker');
  await expect(v.getByText(stamp).first()).toBeVisible();
  await expect(v.getByRole('heading', { level: 2, name: `Questions ${stamp}` })).toBeVisible();
  await expect(v.getByRole('heading', { level: 1, name: 'The maker' })).toBeVisible();

  // The preview goes back to the advanced editor with its history intact.
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('button', { name: 'Tools', exact: true }).click();
  await page.getByRole('button', { name: 'History' }).click();
  await page.getByRole('button', { name: 'Previous versions' }).click();
  await expect(page.getByText('(live now)')).toBeVisible();
  expect(errors).toEqual([]);
  await visitor.close();
  await admin.close();
});

test('on a phone the editor shows one part at a time', async ({ browser }) => {
  const phone = await browser.newContext({ storageState: ADMIN_STATE, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await pickEditorView(phone, 'advanced');
  const page = await phone.newPage();
  await page.goto('/admin/pages/home');
  const editorNav = page.getByRole('navigation', { name: 'Editor parts' });
  await expect(page.frameLocator('iframe').locator('[data-sid]').first()).toBeAttached();
  await editorNav.getByRole('button', { name: /^Sections/ }).click();
  await page.getByRole('searchbox', { name: 'Find sections', exact: true }).fill('What 4U3D');
  await page.getByRole('button', { name: 'What 4U3D is for', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Layout' }).getByRole('button', { name: /^Columns.*Change/ })).toBeVisible();
  // The admin's own bar gives its room to the editor.
  await expect(page.getByRole('navigation', { name: /^Admin( sections)?$/ }).filter({ visible: true })).toHaveCount(0);
  await editorNav.getByRole('button', { name: /^Tools/ }).click();
  await page.getByRole('button', { name: 'Website links' }).click();
  await expect(page.getByText('Top links', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Editor tools', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Website links' })).toBeFocused();
  const [scroll, client] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  expect(scroll, 'page scrolls sideways').toBeLessThanOrEqual(client);
  await phone.close();
});
