// Layouts on staging: the piece layout gets a section of the owner's own, published, and shows on a
// real piece page; a policy page keeps its locked text while a note is added above it. The piece and
// privacy layouts (draft, published copy, history) are put back exactly as they were at the end.
import { expect, test } from '@playwright/test';
import { ADMIN_STATE, fixture, stagingSql } from './staging';

test.describe.configure({ mode: 'serial' });

const stamp = `E2E ${Date.now()}`;
const KEYS = ['piece', 'privacy'];
type Row = { key: string; draft: string | null; published: string | null; draft_updated_at: string | null; published_at: string | null };
let before: Row[] = [];
let maxVersion = 0;
const q = (v: string | null) => (v == null ? 'NULL' : `'${v.replace(/'/g, "''")}'`);

test.beforeAll(() => {
  before = stagingSql<Row>(`SELECT key, draft, published, draft_updated_at, published_at FROM site_pages WHERE key IN ('piece', 'privacy')`);
  maxVersion = Number(stagingSql<{ n: number | null }>('SELECT MAX(id) AS n FROM site_page_versions')[0]?.n ?? 0);
});

test.afterAll(() => {
  stagingSql(`DELETE FROM site_page_versions WHERE page_key IN ('piece', 'privacy') AND id > ${maxVersion}`);
  for (const key of KEYS) {
    const b = before.find((r) => r.key === key);
    if (!b) stagingSql(`DELETE FROM site_pages WHERE key = '${key}'`);
    else
      stagingSql(
        `UPDATE site_pages SET draft = ${q(b.draft)}, published = ${q(b.published)}, draft_updated_at = ${q(b.draft_updated_at)}, published_at = ${q(b.published_at)} WHERE key = '${key}'`
      );
  }
});

test('the piece layout gets a section of its own, shown on every piece page', async ({ browser }) => {
  test.setTimeout(120_000);
  const admin = await browser.newContext({ storageState: ADMIN_STATE });
  const page = await admin.newPage();
  await page.goto('/admin/pages');
  await page.getByRole('link', { name: /Piece pages/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: /Piece pages/ })).toBeVisible();
  const status = page.locator('[role="status"][aria-live="polite"]');

  // The photos and Add to cart are locked: no hide, no delete.
  await page.getByRole('button', { name: 'Photos and Add to cart', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Delete section' })).toBeDisabled();
  await expect(page.getByText(/This is the page’s own part/)).toBeVisible();

  // Add a call to action after it, and give it this run's heading.
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  // Only sections that fit a piece page are offered: not another Photos and Add to cart, not the Bespoke form.
  const add = page.getByRole('region', { name: 'Add a section' });
  await expect(add.getByRole('button', { name: /^Request form/ })).toHaveCount(1);
  await expect(add.getByRole('button', { name: /^Photos and Add to cart/ })).toHaveCount(0);
  await add.getByRole('button', { name: /^Call to action/ }).click();
  await page.getByRole('region', { name: 'Content' }).getByLabel('Heading').fill(`Want it in another colour? ${stamp}`);
  await page.getByRole('button', { name: 'Publish' }).click();
  await expect(status).toContainText('Published', { timeout: 15_000 });

  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto(`/piece/${fixture().slug}`);
  await expect(visitor.getByRole('heading', { level: 1, name: fixture().name })).toBeVisible();
  await expect(visitor.getByRole('heading', { level: 2, name: `Want it in another colour? ${stamp}` })).toBeVisible();
  await expect(visitor.getByRole('button', { name: 'Add to cart' })).toBeVisible();
  await admin.close();
});

test('a policy page keeps its text while a note is added above it', async ({ browser }) => {
  test.setTimeout(120_000);
  const admin = await browser.newContext({ storageState: ADMIN_STATE });
  const page = await admin.newPage();
  await page.goto('/admin/pages/privacy');
  await expect(page.frameLocator('iframe').getByText(/The privacy policy\. It stays as it is/)).toBeVisible();
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: /^Text A heading/ }).click();
  await page.getByRole('region', { name: 'Content' }).getByLabel('Heading').fill(`Questions about privacy? ${stamp}`);
  // Move the note above the policy.
  await page.getByRole('button', { name: 'Move up' }).click();
  await page.getByRole('button', { name: 'Publish' }).click();
  await expect(page.locator('[role="status"][aria-live="polite"]')).toContainText('Published', { timeout: 15_000 });

  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto('/privacy');
  const note = visitor.getByRole('heading', { level: 2, name: `Questions about privacy? ${stamp}` });
  const title = visitor.getByRole('heading', { level: 1, name: 'Privacy' });
  await expect(note).toBeVisible();
  await expect(title).toBeVisible();
  expect((await note.boundingBox())!.y).toBeLessThan((await title.boundingBox())!.y);
  await expect(visitor.getByText(/We do not\s+sell or share your personal information/)).toBeVisible();
  await admin.close();
});
