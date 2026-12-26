// The page editor everyone gets (Admin → Pages → a page), on a computer and on a phone: type a heading on the page, look
// at the photos and close them again, add Questions, move it up, undo, preview, publish. Until Publish a visitor sees
// none of it. Each run makes a page of its own and deletes it at the end, so no page of the shop is touched.
import { expect, test, type Page } from '@playwright/test';
import { axeViolations } from './a11y';
import { ADMIN_STATE, stagingSql } from './staging';

test.use({ storageState: ADMIN_STATE });

const PHOTO = '/placeholders/orange-vase.jpg';
/** Own addresses only: other specs clean up theirs by `e2e-`. */
const PREFIX = 'editor-check-';

interface Mine { key: string; slug: string; name: string; stamp: string }
let mine: Mine;

/** A published page with a heading and a photo with words beside it, made the way the admin makes one. */
test.beforeEach(async ({ page, baseURL }, info) => {
  const stamp = `${info.project.name} ${Date.now()}`;
  const slug = PREFIX + stamp.replace(' ', '-');
  const name = `Editor check ${stamp}`;
  const headers = { Origin: new URL(baseURL!).origin };
  const made = await page.request.post('/api/admin/pages', { headers, data: { title: name, slug } });
  expect(made.status(), await made.text()).toBe(200);
  const { key } = (await made.json()).data as { key: string };
  mine = { key, slug, name, stamp };
  const { draft, editRevision: revision } = (await (await page.request.get(`/api/admin/pages/${key}`)).json()).data;
  const photo = {
    id: 'e2e-photo', type: 'imageText',
    content: { title: 'The workshop', lede: '', body: 'Where it is made.', link: { label: '', href: '' }, image: PHOTO, imageAlt: 'An orange vase' },
    layout: { imageSide: 'left', ratio: 'portrait', valign: 'center', tone: 'plain', spacing: 'M' },
  };
  const live = await page.request.post(`/api/admin/pages/${key}`, { headers, data: { doc: { ...draft, sections: [...draft.sections, photo] }, revision } });
  expect(live.status(), await live.text()).toBe(200);
});

test.afterEach(() => {
  if (!mine) return;
  stagingSql(`DELETE FROM site_page_versions WHERE page_key = '${mine.key}'; DELETE FROM site_pages WHERE key = '${mine.key}'`);
});

/** The page as a visitor gets it: really this page (its address and heading), with these headings under it. */
async function visitorHeadings(visitor: Page) {
  const res = await visitor.goto(`/${mine.slug}?t=${Date.now()}`);
  expect(res?.status()).toBe(200);
  await expect(visitor).toHaveURL(new RegExp(`/${mine.slug}\\?`));
  await expect(visitor.getByRole('heading', { level: 1, name: mine.name })).toBeVisible();
  return visitor.locator('main').getByRole('heading', { level: 2 }).allTextContents();
}

test('type, look at the photos, add, move, undo and preview; visitors see it only after Publish', async ({ page, browser, isMobile }) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const visitor = await (await browser.newContext({ storageState: { cookies: [], origins: [] } })).newPage();
  expect(await visitorHeadings(visitor)).toEqual(['The workshop']);

  await page.goto(`/admin/pages/${mine.key}`);
  const bar = page.locator('header').filter({ has: page.locator('[data-designer-status]') });
  const rail = page.getByRole('navigation', { name: 'Change your page' });
  const status = page.locator('[data-designer-status]');
  const saved = () => expect(status).toHaveText('Saved. Only you can see it', { timeout: 15_000 });
  const frame = page.frameLocator('iframe').first();
  const headings = frame.locator('[data-canvas-section] [data-part=title]');
  await expect(rail).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: new RegExp(mine.name) })).toBeVisible();
  await expect(headings).toHaveText([mine.name, 'The workshop']);
  // On a phone the word gives way to the arrow, and the button is named by its tip.
  const undo = bar.getByRole('button', { name: /^Undo/ });
  // Nothing to undo yet: there is no room on a phone for a button that does nothing.
  if (isMobile) await expect(undo).toBeHidden();
  else await expect(undo).toBeDisabled();

  // Type a heading where it stands.
  const typed = `The workshop ${mine.stamp}`;
  await headings.nth(1).click();
  await expect(headings.nth(1)).toBeFocused();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type(` ${mine.stamp}`);
  await page.keyboard.press('Escape');
  await expect(headings.nth(1)).toHaveText(typed);
  await saved();
  expect(await visitorHeadings(visitor)).toEqual(['The workshop']);

  // A photo opens the photos to pick from; closing them changes nothing.
  const photo = frame.locator('[data-canvas-section]').nth(1).locator('img').first();
  const src = await photo.getAttribute('src');
  expect(decodeURIComponent(src!)).toContain(PHOTO);
  const photos = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: /^(Close|Cancel)$/ }) });
  await photo.click();
  await expect(photos).toBeVisible();
  await photos.getByRole('button', { name: /^(Close|Cancel)$/ }).first().click();
  await expect(photos).toHaveCount(0);
  await expect(photo).toHaveAttribute('src', src!);
  await expect(headings).toHaveText([mine.name, typed]);

  // Add Questions, found by typing. It goes after the part that was picked.
  await rail.getByRole('button', { name: 'Add', exact: true }).click();
  const add = page.getByRole('region', { name: 'Add a part' });
  await expect(add.getByText(/^Goes after “The workshop/)).toBeVisible();
  await add.getByRole('searchbox', { name: 'Search things to add' }).fill('question');
  await add.getByRole('button', { name: /^Questions/ }).click();
  await expect(headings).toHaveText([mine.name, typed, 'Questions']);
  await expect(page.locator('[data-toast]')).toContainText('Added.');

  // One more question, from the button under the last one: the typing goes straight into it.
  const questions = frame.locator('[data-section=faq] details');
  const had = await questions.count();
  const more = frame.getByRole('button', { name: 'Add a question', exact: true });
  // The page glides to the new part first: a tap while it moves lands beside the button.
  let was = NaN;
  await expect.poll(async () => { const y = (await more.boundingBox())!.y; const still = y === was; was = y; return still; }, { intervals: [250] }).toBe(true);
  await more.click();
  await expect(questions).toHaveCount(had + 1);
  const [question, answer] = [0, 1].map(n => questions.last().locator('[contenteditable], [role=textbox]').nth(n));
  await expect(question).toBeFocused();
  await page.keyboard.type('Can I bring a friend?');
  await answer.click();
  await page.keyboard.type('Yes, please do.');
  await page.keyboard.press('Escape');
  await expect(questions.last()).toContainText('Can I bring a friend?');

  // Move it up with the buttons on the page itself, then take that back.
  const up = frame.locator('[data-bar]').getByRole('button', { name: /^Move .*Questions.* up$/ });
  await up.click();
  await expect(headings).toHaveText([mine.name, 'Questions', typed]);
  await undo.click();
  await expect(headings).toHaveText([mine.name, typed, 'Questions']);
  // Moved again for good. A phone's bar has room for Undo but not for Redo.
  const redo = bar.getByRole('button', { name: 'Redo' });
  if (isMobile) await expect(redo).toBeHidden();
  await (isMobile ? up : redo).click();
  await expect(headings).toHaveText([mine.name, 'Questions', typed]);
  await saved();
  if (isMobile) expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'page scrolls sideways').toBeLessThanOrEqual(0);
  expect(await axeViolations(page)).toEqual([]);

  // Preview is the page alone: nothing to type in, no buttons of the editor's.
  await bar.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(page.getByText('This is how your page will look')).toBeAttached();
  await expect(rail).toBeHidden();
  await expect(frame.getByRole('heading', { level: 2 })).toHaveText(['Questions', typed]);
  await expect(frame.locator('[contenteditable], [data-bar], [data-canvas-section], [data-picture-tools]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to editing', exact: true }).click();
  await expect(rail).toBeVisible();

  // Kept, but still only here: the draft is there after a reload, and the page visitors get is the old one.
  await page.reload();
  await expect(headings).toHaveText([mine.name, 'Questions', typed]);
  await expect(status).toHaveText('Saved. Only you can see it');
  expect(await visitorHeadings(visitor)).toEqual(['The workshop']);

  await bar.getByRole('button', { name: 'Publish to my site', exact: true }).click();
  const ask = page.getByRole('dialog', { name: 'Publish your changes?' });
  await ask.getByRole('button', { name: 'Keep editing' }).click();
  await expect(ask).toHaveCount(0);
  expect(await visitorHeadings(visitor)).toEqual(['The workshop']);
  await bar.getByRole('button', { name: 'Publish to my site', exact: true }).click();
  await ask.getByRole('button', { name: 'Yes, publish', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Published! Your site is up to date' })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Keep editing' }).click();
  await expect(status).toHaveText('Saved. On your site');
  expect(await visitorHeadings(visitor)).toEqual(['Questions', typed]);
  await expect(visitor.getByText('Can I bring a friend?', { exact: true })).toHaveCount(1);
  expect(errors).toEqual([]);
  await visitor.context().close();
});
