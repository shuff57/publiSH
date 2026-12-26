// Exercise the real rendered page using a private, intercepted draft. Never write to staging.
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { pickEditorView } from './editor-view';
import { ADMIN_STATE, SAVED } from './staging';

test.use({ storageState: ADMIN_STATE, reducedMotion: 'reduce' });

/** The views the owner can switch between, in order. The one everyone starts in comes first. */
const VIEWS = [/^Page editor.*Usual$/, /^Guided.*One section$/, /^Full canvas.*Type or move$/, /^Advanced.*All settings$/];

test.beforeEach(async ({ page }) => {
  // These are about the older views, which start from Guided. page-editor.spec has the one everyone gets.
  await pickEditorView(page, 'guided');
  await page.route('**/api/admin/**', route => {
    const request = route.request();
    if (['GET', 'HEAD'].includes(request.method())) return route.continue();
    if (request.method() === 'PUT' && new URL(request.url()).pathname === '/api/admin/pages/home')
      return route.fulfill({ json: SAVED });
    return route.abort();
  });
});

async function scene(page: Page, info: TestInfo, id: string) {
  const folder = process.env.ADMIN_VISUAL_DIR;
  if (folder) await page.screenshot({ path: folder + '/' + id + info.project.name + '.png', animations: 'disabled' });
}

/** Add a known first heading using the draft save intercepted above. */
async function addFirstHeading(page: Page) {
  await page.getByRole('button', { name: 'Add section', exact: true }).click();
  const add = page.getByRole('region', { name: 'Add a section' });
  await add.getByRole('button', { name: 'Change to top of page' }).click();
  await add.getByRole('searchbox', { name: 'Find sections to add' }).fill('Text');
  await add.getByRole('button', { name: /^Text A heading/ }).click();
}

async function openCanvas(page: Page, firstHeading = false) {
  await page.goto('/admin/pages');
  await page.getByRole('link', { name: /Edit home page|Resume home page/ }).first().click();
  const views = page.getByRole('group', { name: 'Editing view' });
  await expect(views.locator(':scope > *')).toHaveText(VIEWS);
  await expect(views.getByRole('button', { name: 'Page editor' })).toHaveAccessibleDescription('Usual');
  await expect(views.getByRole('button', { name: 'Full canvas' })).toHaveAccessibleDescription('Type or move');
  await expect(views.getByRole('button', { name: 'Advanced' })).toHaveAccessibleDescription('All settings');
  if (firstHeading) await addFirstHeading(page);
  await views.getByRole('button', { name: 'Full canvas' }).click();
  const frame = page.frameLocator('iframe').first();
  const rows = frame.locator('[data-canvas-section]');
  await expect(rows.first()).toBeVisible({ timeout: 30000 });
  await expect(rows.first()).not.toHaveAttribute('inert', '', { timeout: 30000 });
  const order = () => rows.evaluateAll(nodes => nodes.map(n => n.getAttribute('data-sid')));
  const ids = await order();
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids.length).toBeGreaterThan(2);
  return { frame, rows, ids, order };
}

async function box(el: Locator) {
  const bounds = await el.boundingBox();
  if (!bounds) throw new Error('Missing drag target');
  return bounds;
}

test('visual editing keeps the caret, moves sections by touch or keyboard and supports undo', async ({ page }, info) => {
  const { frame, rows, ids, order } = await openCanvas(page, true);
  const title = rows.first().locator('[contenteditable][data-part=title]').first();
  const toolbar = rows.first().locator('[data-bar]');
  const touch = info.project.use.hasTouch;
  if (touch) await title.tap();
  else await title.click();
  await expect(title).toBeFocused();
  // On narrow screens the heading wraps. End alone stops at the first line.
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type(' today');
  await expect(title).toHaveText(/ today$/);
  await expect(toolbar).toHaveCSS('opacity', '1');
  await expect(toolbar.getByRole('button', { name: 'Done typing' })).toBeVisible();
  await expect(page.locator('footer')).toContainText('Draft saved', { timeout: 15000 });
  await expect(page.getByRole('navigation', { name: 'Editor parts' })).toBeHidden();
  const typingUndo = toolbar.getByRole('button', { name: 'Undo', exact: true });
  const headerUndo = page.getByRole('button', { name: 'Undo', exact: true });
  // Scaled iframes report a fractional rounding error at the edge of a fully visible button.
  await expect(typingUndo).toBeInViewport({ ratio: 0.99999 });
  await expect(headerUndo).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Editing view' })).toBeVisible();
  await expect(toolbar.getByRole('button', { name: 'Edit heading' })).toBeHidden();
  await expect(page.locator('[data-preview-action]')).toBeInViewport({ ratio: 0.99 });
  await scene(page, info, 'V01');
  expect((await box(typingUndo)).height).toBeGreaterThanOrEqual(43.9);
  {
    if (touch) await typingUndo.tap();
    else await typingUndo.click();
    await expect(title).not.toHaveText(/ today$/);
    await title.click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type(' today');
    await expect(title).toHaveText(/ today$/);
  }
  const undoBeforeDone = await box(typingUndo);
  if (touch) await page.keyboard.press('Escape');
  else await toolbar.getByRole('button', { name: 'Done typing', exact: true }).click();
  await expect(title).not.toBeFocused();
  if (!touch) {
    await expect(typingUndo).toBeInViewport({ ratio: 0.99 });
    await expect(headerUndo).toHaveCount(0);
    const previewLabel = (await page.locator('[data-preview-action]').innerText()).trim();
    await expect(toolbar.getByRole('button', { name: previewLabel, exact: true })).toBeInViewport({ ratio: 0.99 });
    expect((await box(typingUndo)).x).toBeCloseTo(undoBeforeDone.x, 0);
  }
  await toolbar.getByRole('button', { name: 'Edit heading' }).click();
  await expect(title).toBeFocused();
  await toolbar.getByRole('button', { name: 'Done typing' }).click();
  await expect(title).not.toBeFocused();
  const move = toolbar.locator('[data-move=grip]');
  await expect(move).toHaveAttribute('aria-expanded', 'false');
  await expect(toolbar.locator('[data-move=down]')).toBeHidden();
  if (touch) await move.tap();
  else await move.click();
  await expect(move).toHaveAttribute('aria-expanded', 'true');
  await expect(toolbar.getByRole('button', { name: 'Edit heading' })).toBeHidden();
  // A toolbar inside the scaled desktop preview should still have finger-sized controls.
  const renderedSize = await toolbar.locator('[data-move=down]').evaluate(button => {
    const frame = window.frameElement!;
    const scale = frame.getBoundingClientRect().width / frame.clientWidth;
    const rect = button.getBoundingClientRect();
    return Math.min(rect.width, rect.height) * scale;
  });
  expect(renderedSize).toBeGreaterThanOrEqual(43.9);
  const down = toolbar.locator('[data-move=down]');
  if (touch) await down.tap();
  else await toolbar.locator('[data-move=grip]').press('ArrowDown');
  await expect.poll(order).toEqual([ids[1], ids[0], ...ids.slice(2)]);
  await expect(frame.getByRole('status').filter({ hasText: /moved to place 2/ })).toHaveCount(1);
  // The locator for rows.first() now points to the section above the one we moved.
  const movedToolbar = rows.nth(1).locator('[data-bar]');
  await expect(movedToolbar.locator('button[data-move]:visible:not([data-move=grip])')).toHaveCount(4);
  await expect(movedToolbar.getByRole('button', { name: 'Undo move' })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Undo move' })).toHaveCount(0);
  const previousPlus = rows.first().getByRole('button', { name: /^Add a part here, after / });
  await expect(previousPlus).toBeHidden();
  const drag = movedToolbar.locator('[data-move=grip]');
  const done = movedToolbar.getByRole('button', { name: 'Done moving section' });
  await expect(drag).toHaveAccessibleName(/^Drag /);
  await expect(drag).toContainText('2 of');
  await expect(done).toHaveText('Done moving');
  await expect(done).toBeInViewport({ ratio: 0.99999 });
  const upBox = await box(movedToolbar.locator('[data-move=up]'));
  const downBox = await box(movedToolbar.locator('[data-move=down]'));
  expect(Math.min(upBox.width, downBox.width, upBox.height, downBox.height)).toBeGreaterThanOrEqual(44);
  expect(downBox.x - upBox.x - upBox.width).toBeGreaterThanOrEqual(4);
  expect((await box(done)).height).toBeGreaterThanOrEqual(44);
  expect(Math.abs((await box(done)).y - (await box(drag)).y)).toBeLessThan(2);
  await drag.click();
  await expect(done).toBeVisible();
  await expect(movedToolbar.locator('b')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Editor parts' })).toBeHidden();
  await expect(page.locator('[data-preview-action]')).toBeInViewport({ ratio: 0.99 });
  await expect(page.locator('header').getByRole('button', { name: /Undo/ })).toHaveCount(0);
  const localUndo = movedToolbar.getByRole('button', { name: 'Undo move', exact: true });
  await expect(movedToolbar.getByText(/^Moved · After /).filter({ visible: true })).toBeVisible();
  expect((await box(localUndo)).y).toBeLessThan(upBox.y);
  await expect(localUndo).toBeInViewport({ ratio: 0.99999 });
  await scene(page, info, 'V02');
  if (touch) await localUndo.tap();
  else {
    // Pointerdown moves focus off the grip. Undo must not move before pointerup.
    const target = await box(localUndo);
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2);
    await page.mouse.down();
    try {
      expect(await box(localUndo)).toEqual(target);
    } finally {
      await page.mouse.up();
    }
  }
  await expect.poll(order).toEqual(ids);
  await expect(localUndo).toBeHidden();
  if (touch) await down.tap();
  else await down.click();
  await expect.poll(order).toEqual([ids[1], ids[0], ...ids.slice(2)]);
  await done.click();
  await expect(drag).toBeFocused();
  await expect(previousPlus).toBeVisible();
  await expect(movedToolbar.getByText(/Move section/)).toBeVisible();
  if ((page.viewportSize()?.width ?? 0) > 900) await expect(page.getByRole('navigation', { name: 'Editor parts' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Advanced', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(order).toEqual(ids);
  await expect(title).toHaveText(/ today$/);
  if ((page.viewportSize()?.width ?? 0) > 900) {
    const settings = page.getByRole('complementary', { name: 'Section settings' });
    const layout = settings.getByRole('region', { name: 'Layout', exact: true });
    await expect(layout).toBeHidden();
    await page.getByRole('button', { name: 'Advanced', exact: true }).click();
    await expect(layout).toBeVisible();
    const choices = page.getByRole('group', { name: 'Editing view' });
    await expect(choices.locator(':scope > *')).toHaveText(VIEWS);
    await expect(choices.locator('[aria-current=true]')).toBeFocused();
    await page.getByRole('group', { name: 'Editing view' }).getByRole('button', { name: 'Full canvas' }).click();
    await expect(layout).toBeHidden();
    await expect(title).toHaveText(/ today$/);
  }
  const views = page.getByRole('group', { name: 'Editing view' });
  const active = views.locator('[aria-current=true]');
  await expect(active).toHaveText(/^Full canvas/);
  await expect(views.locator(':scope > *')).toHaveText(VIEWS);
  await expect(views.getByRole('button')).toHaveCount(3);
  for (const view of await views.getByRole('button').all()) {
    await expect(view).toBeInViewport({ ratio: 1 });
    expect((await box(view)).height).toBeGreaterThanOrEqual(44);
    expect(await view.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
  const guided = views.getByRole('button', { name: 'Guided', exact: true });
  await guided.focus();
  await page.keyboard.press('Enter');
  await expect(active).toHaveText(/^Guided/);
  await expect(views.locator(':scope > *')).toHaveText(VIEWS);
  await expect(active).toBeFocused();
  await expect(page.getByRole('textbox', { name: 'Heading', exact: true }).first()).toHaveValue(/ today$/);
});

test('a section drop marks the exact gap and a new section lands only there', async ({ page }, info) => {
  test.skip((page.viewportSize()?.width ?? 0) < 901, 'The phone uses the move buttons and section insertion points.');
  const { frame, rows, ids, order } = await openCanvas(page);
  const line = frame.locator('[data-drop-line]');
  const second = rows.nth(1);
  await second.evaluate(el => el.scrollIntoView({ block: 'start' }));
  const grip = second.locator('[data-move=grip]');
  await grip.hover();
  const a = await box(grip);
  const area = await box(page.locator('iframe').first());
  await page.mouse.move(a.x + 15, a.y + 15);
  await page.mouse.down();
  await page.mouse.move(area.x + 125, area.y + 10, { steps: 12 });
  await expect(line).toBeInViewport();
  await expect(line).toHaveAttribute('data-destination', /^Drop before/);
  await expect.poll(async () => (await box(rows.first())).y).toBeGreaterThan(area.y + 20);
  const carried = frame.locator('[data-drop-line] + div');
  // Fractional iframe scaling rounds intersection ratios. Check the actual edges too.
  await expect(carried).toBeInViewport({ ratio: 0.99999 });
  const tag = await box(carried);
  const boundary = await box(line);
  expect(tag.y).toBeGreaterThanOrEqual(boundary.y + boundary.height);
  expect(tag.x).toBeGreaterThan(area.x + area.width / 2);
  expect(tag.x + tag.width).toBeLessThanOrEqual(area.x + area.width);
  await scene(page, info, 'V03');
  await page.mouse.up();
  await expect.poll(order).toEqual([ids[1], ids[0], ...ids.slice(2)]);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(order).toEqual(ids);
  await page.getByRole('button', { name: 'Advanced', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Editor parts' })).toBeVisible();
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await second.evaluate(el => window.scrollTo(0, el.getBoundingClientRect().top + scrollY - innerHeight / 2));
  const add = page.getByRole('region', { name: 'Add a section' });
  const marker = frame.locator('[data-insert-mark]');
  await expect(marker).toHaveCount(1);
  const original = await marker.innerText();
  expect(original).toMatch(/^Add (before|at the end)/);
  await expect(add).toContainText(original);
  const textTile = add.getByRole('button', { name: /^Text A heading/ }).first();
  const dragLabel = textTile.getByText('Drag', { exact: true });
  await expect(dragLabel).toBeVisible();
  expect(await dragLabel.evaluate(el => {
    const style = getComputedStyle(el);
    return style.color !== style.backgroundColor;
  })).toBe(true);
  await textTile.scrollIntoViewIfNeeded();
  const tile = await box(textTile);
  // Down beside the page first, then across: near its top edge the page scrolls by itself while something is carried over
  // it. Beside it, it must stay where the owner left it.
  const over = async () => {
    const top = (await box(second)).y;
    await page.mouse.move(tile.x + 30, area.y + area.height / 2, { steps: 8 });
    await page.waitForTimeout(300);
    expect(Math.abs((await box(second)).y - top)).toBeLessThan(2);
    await page.mouse.move(area.x + 240, area.y + area.height / 2, { steps: 16 });
  };
  await page.mouse.move(tile.x + 30, tile.y + 30);
  await page.mouse.down();
  await over();
  await expect(line).toBeInViewport();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(line).toBeHidden();
  await expect(marker).toHaveText(original);
  await expect(add).toContainText(original);
  await expect.poll(order).toEqual(ids);
  await page.mouse.move(tile.x + 30, tile.y + 30);
  await page.mouse.down();
  await over();
  await expect(line).toBeInViewport();
  await expect.poll(async () => Math.abs((await box(line)).y - (await box(second)).y)).toBeLessThan(6);
  const placement = await line.getAttribute('data-destination');
  expect(placement).toMatch(/^Drop before/);
  await expect(line).toHaveAttribute('data-label', placement + ' · Esc to cancel');
  await expect(page.getByRole('region', { name: 'Add a section' })).toContainText(placement!);
  await scene(page, info, 'V04');
  await page.mouse.up();
  await expect(rows).toHaveCount(ids.length + 1);
  const next = await order();
  // Where the line said, and nowhere else.
  expect(next.filter((_, i) => i !== 1)).toEqual(ids);
  await expect(rows.nth(1).locator('[data-section=text]')).toBeVisible();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(order).toEqual(ids);
});

test('the phone canvas fits the screen and can switch device layouts without losing the insertion point', async ({ page }, info) => {
  test.skip(!info.project.use.hasTouch, 'Exercise the preview controls in the stacked touch editor.');
  await page.setViewportSize({ width: 320, height: 844 });
  const { frame, rows, ids, order } = await openCanvas(page, true);
  const size = page.getByRole('combobox', { name: 'Preview size' });
  const layoutWidth = () => frame.locator('html').evaluate(el => el.ownerDocument.defaultView?.innerWidth);
  await expect(size).toHaveValue('fit');
  expect((await box(size)).height).toBeGreaterThanOrEqual(44);
  await expect.poll(layoutWidth).toBe(320);
  await rows.first().locator('[data-part=title]').first().tap();
  await page.keyboard.press('Escape');
  await size.selectOption('desktop');
  await expect.poll(layoutWidth).toBe(1280);
  await size.selectOption('phone');
  await expect.poll(layoutWidth).toBe(390);
  await size.selectOption('fit');
  await page.setViewportSize({ width: 568, height: 320 });
  await expect.poll(layoutWidth).toBe(568);
  await expect.poll(async () => (await box(page.locator('iframe').first())).height).toBeGreaterThanOrEqual(2 * 44);
  const canScroll = await frame.locator('html').evaluate(el => {
    const scroller = el.ownerDocument.scrollingElement;
    if (!scroller) return false;
    scroller.scrollTop = 160;
    const scrolled = scroller.scrollTop > 0;
    scroller.scrollTop = 0;
    return scrolled;
  });
  expect(canScroll).toBe(true);
  const status = page.locator('[data-page-editor] > footer [role=status]');
  expect(await status.evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(layoutWidth).toBe(390);
  expect(await order()).toEqual(ids);
  const plus = rows.first().getByRole('button', { name: /^Add a part here, after / });
  await plus.scrollIntoViewIfNeeded();
  await expect.poll(async () => Math.min((await box(plus)).width, (await box(plus)).height)).toBeGreaterThanOrEqual(43.9);
  await plus.tap();
  const add = page.getByRole('region', { name: 'Add a section' });
  await expect(add.getByText(/^Add before “.+”$/).first()).toBeVisible();
  await add.getByRole('button', { name: /^Text A heading/ }).tap();
  await expect(rows).toHaveCount(ids.length + 1);
  expect((await order()).filter((_, i) => i !== 1)).toEqual(ids);
  await page.getByRole('button', { name: 'Undo', exact: true }).tap();
  await expect.poll(order).toEqual(ids);
});

test('clicking the plus between sections puts a new section in the marked gap', async ({ page }, info) => {
  const { frame, rows, ids, order } = await openCanvas(page, true);
  const first = rows.first();
  const plus = first.getByRole('button', { name: /^Add a part here, after / });
  await first.locator('[data-part=title]').first().click();
  await page.keyboard.press('Escape');
  await expect(first.getByRole('button', { name: /^Add a part here/ })).toHaveCount(1);
  await plus.scrollIntoViewIfNeeded();
  await expect(plus).toBeVisible();
  const addBox = await box(plus);
  expect(addBox.width).toBeGreaterThanOrEqual(43.9);
  await plus.click();
  const add = page.getByRole('region', { name: 'Add a section' });
  const expectedSpot = /^Add before “.+”$/;
  await expect(add.getByText(expectedSpot).first()).toBeAttached();
  await expect(add.getByRole('button', { name: /instead$/ })).toHaveCount(0);
  if (!info.project.use.hasTouch) {
    await expect(rows.nth(1).locator('[data-insert-mark] > span')).toHaveText(expectedSpot);
    await expect(frame.locator('[data-insert-mark]')).toBeInViewport();
    const picker = frame.getByRole('group', { name: 'Add here' });
    await expect(add.getByRole('button', { name: /Cancel|More sections/ })).toHaveCount(0);
    await scene(page, info, 'V08');
    await picker.getByRole('button', { name: 'Cancel' }).press('Escape');
    await expect(picker).toHaveCount(0);
    await expect.poll(order).toEqual(ids);
    await first.locator('[data-part=title]').first().click();
    await page.keyboard.press('Escape');
    await plus.click();
    await picker.getByRole('button', { name: 'Text', exact: true }).click();
  } else await add.getByRole('button', { name: /^Text A heading/ }).click();
  await expect(rows).toHaveCount(ids.length + 1);
  expect((await order()).filter((_, i) => i !== 1)).toEqual(ids);
  await expect(rows.nth(1).locator('[data-section=text]')).toHaveCount(1);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(order).toEqual(ids);
  // The top position is available without dragging, even on a touch screen.
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await add.getByRole('button', { name: 'Change to top of page' }).click();
  await expect(rows.first().locator('[data-insert-mark]')).toHaveCount(1);
  await add.getByRole('button', { name: /^Text A heading/ }).click();
  await expect(rows).toHaveCount(ids.length + 1);
  expect((await order()).slice(1)).toEqual(ids);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(order).toEqual(ids);
  await page.getByRole('button', { name: /^Preview/ }).click();
  await expect(frame.locator('[data-section]').first()).toBeVisible();
  await expect(frame.locator('[contenteditable], [data-bar], [data-canvas-section], [data-picture-tools]')).toHaveCount(0);
});

test('guided owner can edit directly and return to a clean preview', async ({ page }, info) => {
  await page.goto('/admin/pages/home');
  await addFirstHeading(page);
  await page.getByRole('button', { name: 'Guided', exact: true }).click();
  const frame = page.frameLocator('iframe').first();
  if ((page.viewportSize()?.width ?? 0) <= 760) {
    await expect(page.locator('aside').getByRole('button', { name: 'Full canvas' })).toHaveCount(0);
    await page.getByRole('group', { name: 'Editing view' }).getByRole('button', { name: 'Full canvas' }).click();
  }
  const heading = frame.locator('[data-canvas-section] [data-part=title][contenteditable]').first();
  if ((page.viewportSize()?.width ?? 0) > 760) {
    // Inserting text selects the new section. Return to the picker to test the idle shortcut.
    const panel = page.locator('aside').first();
    await panel.getByRole('button', { name: 'All sections', exact: true }).click();
    const shortcutBar = frame.locator('[data-first-heading] [data-bar]');
    await expect(shortcutBar).toHaveCSS('opacity', '1');
    await expect(shortcutBar.getByRole('button', { name: 'Edit heading' })).toBeInViewport();
    await panel.getByRole('button', { name: /^A heading/ }).click();
    const selected = frame.locator('[data-canvas-section][data-selected]').first();
    await expect(selected).toBeVisible();
    await expect(selected.locator('[data-bar]')).toBeHidden();
    await expect(selected.getByRole('button', { name: /^Add a part here/ })).toHaveCount(0);
    await heading.hover();
    const shortcut = selected.getByRole('button', { name: 'Edit heading', exact: true });
    await expect(shortcut).toBeVisible();
    await expect(selected.locator('[data-bar] button:visible')).toHaveCount(1);
    await shortcut.click();
    await expect(heading).toBeFocused();
    await frame.getByRole('button', { name: 'Done typing' }).click();
  }
  await heading.click();
  await expect(frame.getByRole('button', { name: 'Done typing' })).toBeVisible();
  await heading.fill('Studio hours');
  await expect(page.locator('footer')).toContainText('Draft saved', { timeout: 15000 });
  if ((page.viewportSize()?.width ?? 0) <= 760) {
    await frame.getByRole('button', { name: 'Done typing' }).click();
  }
  await page.getByRole('button', { name: /^Preview (?:update|& publish)$/ }).click();
  await expect(frame.getByText('Studio hours', { exact: true }).first()).toBeVisible();
  await expect(frame.locator('[contenteditable], [data-bar]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^(Review update|Publish)$/ })).toBeEnabled();
  await scene(page, info, 'V05');
});

test('feature cards reorder inside their own section without moving the section', async ({ page }, info) => {
  test.skip((page.viewportSize()?.width ?? 0) < 901, 'Drag a card across a desktop row.');
  const { frame, order, ids } = await openCanvas(page);
  const features = frame.locator('[data-canvas-section]:has([data-item="items.3"])').first();
  await features.evaluate(el => el.scrollIntoView({ block: 'center' }));
  await features.locator('[data-part=title]').first().click();
  await page.keyboard.press('Escape');
  const titles = features.locator('[data-part="items.title"]');
  const before = await titles.allTextContents();
  expect(before.length).toBeGreaterThanOrEqual(4);
  const grip = frame.locator('[data-item-grip="items.0"]');
  await expect(grip).toBeInViewport();
  await expect(frame.locator('[data-item-grip][data-current]')).toHaveCount(1);
  await expect(grip).toHaveAccessibleName(/^Move .+ · 1 of/);
  await expect(grip.getByText('Click or drag')).toBeVisible();
  const handle = await box(grip);
  expect(handle.y + handle.height).toBeLessThanOrEqual((await box(titles.first())).y);
  const second = frame.locator('[data-item-grip="items.1"]');
  // The scaled frame rounds a fully visible handle to a fraction below 1.
  await expect(second).toBeInViewport({ ratio: 0.99999 });
  await expect(second.locator('svg')).toBeVisible();
  await expect(second).toHaveAccessibleName(/^Move .+ · 2 of/);
  await expect(second.getByText('Click or drag')).toBeHidden();
  expect((await box(second)).width).toBeGreaterThanOrEqual(44);
  await expect(second.getByText('card', { exact: true })).toBeHidden();
  const moveHint = page.getByText(/Move a card ·/).first();
  await expect(moveHint.locator('svg')).toHaveCSS('display', 'inline-block');
  await scene(page, info, 'V09');
  await second.focus();
  await expect(second.getByText('Click or drag')).toBeVisible();
  await grip.focus();
  await expect(grip.getByText('Click or drag')).toBeVisible();
  await scene(page, info, 'V11');
  await expect(page.getByRole('button', { name: 'Next Cards' })).toBeInViewport({ ratio: 1 });
  await features.locator('[data-item="items.1"]').hover();
  await expect(second.getByText('card', { exact: true })).toBeVisible();
  await expect(grip.getByText('card', { exact: true })).toBeHidden();
  await expect(grip.locator('svg')).toBeVisible();
  await features.locator('[data-item="items.0"]').hover();
  const from = await box(grip);
  const to = await box(features.locator('[data-item="items.1"]'));
  await page.mouse.move(from.x + 10, from.y + 12);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width * 0.85, to.y + to.height / 2, { steps: 14 });
  await expect(frame.locator('[data-drop-line]')).toBeInViewport();
  await expect(frame.locator('[data-drop-line]')).toHaveAttribute('data-destination', 'Drop after ' + before[1]);
  await expect(frame.locator('[data-drop-line]')).toHaveAttribute('data-label', 'Drop after ' + before[1] + ' · Esc to cancel');
  const moving = frame.locator('[data-drop-line] + div');
  await expect(moving).toHaveText(before[0]);
  // Whole: its edges fall between pixels, so the browser's own sum can end at 0.99999.
  await expect(moving).toBeInViewport({ ratio: 0.999 });
  const chip = await box(moving);
  expect(chip.y + chip.height).toBeLessThanOrEqual((await box(titles.nth(1))).y);
  await scene(page, info, 'V06');
  await page.mouse.up();
  await expect(titles).toHaveText([before[1], before[0], ...before.slice(2)]);
  await expect.poll(order).toEqual(ids);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(titles).toHaveText(before);
  await grip.click();
  const right = frame.getByRole('button', { name: 'Move after ' + before[1], exact: true });
  await expect(right).toBeInViewport({ ratio: 0.99 });
  const action = await box(right);
  expect(Math.min(action.width, action.height)).toBeGreaterThanOrEqual(43.9);
  const menu = frame.getByRole('group', { name: 'Move ' + before[0], exact: true });
  await expect(menu).toContainText(before[0]);
  await expect(menu).toContainText('1 of ' + before.length);
  // Short card names must stay readable when the two-line destination buttons appear.
  expect(await menu.locator('span').first().evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await expect(menu.getByRole('button')).toHaveCount(3);
  await expect(frame.locator('[data-item-grip]:visible')).toHaveCount(0);
  const controls = await box(menu);
  const heading = await box(features.locator('[data-part=title]').first());
  expect(controls.y).toBeGreaterThanOrEqual(heading.y + heading.height);
  const cardTop = await features.locator('[data-item="items.0"]').evaluate(el =>
    el.getBoundingClientRect().top + parseFloat(getComputedStyle(el, '::before').top));
  expect(await menu.evaluate(el => el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(cardTop);
  expect(controls.y + controls.height).toBeLessThanOrEqual((await box(titles.first())).y + 1);
  await expect(right).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(grip).toBeFocused();
  await grip.click();
  await expect(right).toBeFocused();
  await scene(page, info, 'V10');
  await menu.getByRole('button', { name: 'Move to end' }).click();
  await expect(titles).toHaveText([...before.slice(1), before[0]]);
  await frame.locator(`[data-item-grip="items.${before.length - 1}"]`).click();
  await menu.getByRole('button', { name: 'Move to start' }).click();
  await expect(titles).toHaveText(before);
  await grip.click();
  await right.click();
  await expect(titles).toHaveText([before[1], before[0], ...before.slice(2)]);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(titles).toHaveText(before);
  await grip.press('ArrowRight');
  await expect(titles).toHaveText([before[1], before[0], ...before.slice(2)]);
  await expect(frame.locator('[data-item-grip="items.1"]')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(titles).toHaveText(before);
  for (const index of [1, before.length - 1]) {
    const handle = frame.locator(`[data-item-grip="items.${index}"]`);
    await features.locator(`[data-item="items.${index}"]`).hover();
    await handle.click();
    const moves = frame.getByRole('group', { name: 'Move ' + before[index], exact: true });
    await expect(moves.getByRole('button', { name: 'Move before' })).toBeFocused();
    await expect(moves.getByRole('button', { name: 'Move after' })).toHaveCount(index === 1 ? 1 : 0);
    await expect(moves).toBeInViewport({ ratio: 0.99 });
    await moves.getByRole('button', { name: 'Close' }).click();
    await expect(handle).toBeFocused();
  }
  await expect(titles).toHaveText(before);
  await expect.poll(order).toEqual(ids);
});

test('Preview during typing and moving keeps the draft and returns to direct editing', async ({ page }) => {
  const { frame, rows, order, ids } = await openCanvas(page, true);
  const title = rows.first().locator('[contenteditable][data-part=title]').first();
  const preview = page.locator('[data-preview-action]');
  const back = page.getByRole('button', { name: 'Back to editing', exact: true });
  await title.click();
  await title.fill('Spring opening');
  await expect(frame.getByRole('button', { name: 'Done typing' })).toBeVisible();
  await preview.click();
  await expect(frame.getByText('Spring opening', { exact: true }).first()).toBeVisible();
  await back.click();
  await expect(title).toHaveText('Spring opening');
  await rows.first().locator('[data-move=grip]').click();
  await rows.first().locator('[data-move=down]').click();
  await expect.poll(order).toEqual([ids[1], ids[0], ...ids.slice(2)]);
  const undoMove = frame.getByRole('button', { name: 'Undo move' });
  await expect(undoMove).toBeEnabled();
  await undoMove.click();
  await expect.poll(order).toEqual(ids);
  await expect(undoMove).toBeHidden();
  await expect(title).toHaveText('Spring opening');
  await expect(rows.first().locator('[data-move=grip]')).toBeFocused();
  await rows.first().locator('[data-move=down]').click();
  await expect.poll(order).toEqual([ids[1], ids[0], ...ids.slice(2)]);
  await preview.click();
  await expect(back).toBeVisible();
  await back.click();
  if ((page.viewportSize()?.width ?? 0) > 900) await expect(page.getByRole('navigation', { name: 'Editor parts' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Advanced', exact: true })).toBeVisible();
  await expect.poll(order).toEqual([ids[1], ids[0], ...ids.slice(2)]);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(order).toEqual(ids);
  await expect(title).toHaveText('Spring opening');
});

test('picture links are moved and resized by finger on a phone, and by their boxes on a computer', async ({ page }, info) => {
  // The page editor everyone gets, not the older view the other tests here start from.
  await page.addInitScript(() => localStorage.removeItem('publish-editor-view'));
  await page.goto('/admin/pages/home');
  const picture = page.frameLocator('iframe').first().locator('[data-section="scene"]').first();
  const boxes = picture.getByRole('group', { name: /^Spot \d+,/ });
  await expect(boxes.first()).toBeAttached({ timeout: 30000 });
  const choose = picture.getByText('Choose a picture link to move or resize it.');
  const photos = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: /^(Close|Cancel)$/ }) });
  const rail = page.getByRole('navigation', { name: 'Change your page' });
  /** A press on the photo itself, high up where no link lies. */
  const pressPhoto = async () => {
    const img = picture.locator('img').first();
    await img.evaluate((el) => el.scrollIntoView({ block: 'start' }));
    const at = await box(img);
    const point = { x: at.x + at.width * 0.55, y: at.y + at.height * 0.3 };
    if (info.project.use.hasTouch) await page.touchscreen.tap(point.x, point.y);
    else await page.mouse.click(point.x, point.y);
  };
  const opensPicker = async () => {
    await pressPhoto();
    await expect(photos).toBeVisible();
    await photos.getByRole('button', { name: /^(Close|Cancel)$/ }).first().click();
    await expect(photos).toHaveCount(0);
  };
  await opensPicker();
  if (!info.project.use.hasTouch) {
    await expect(choose).toBeHidden();
    const first = boxes.first();
    await first.scrollIntoViewIfNeeded();
    const was = await box(first);
    const drag = async (from: { x: number; y: number }, dx: number, dy: number) => {
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x + dx, from.y + dy, { steps: 6 });
      await page.mouse.up();
    };
    // The box from near its top left, clear of its number and corner; then the corner.
    await drag({ x: was.x + 12, y: was.y + was.height / 2 }, -40, -30);
    await expect.poll(async () => (await box(first)).x).toBeLessThan(was.x - 30);
    const corner = await box(first.getByTitle('Drag to resize'));
    const moved = await box(first);
    await drag({ x: corner.x + corner.width / 2, y: corner.y + corner.height / 2 }, -30, -20);
    await expect.poll(async () => (await box(first)).width).toBeLessThan(moved.width - 20);
    await page.getByRole('button', { name: /^Undo/ }).click();
    await expect.poll(async () => Math.abs((await box(first)).width - moved.width)).toBeLessThan(1);
    // A box was just clicked: the photo between the boxes still opens its picker.
    await opensPicker();
    // The phone view of the same editor has the chooser; back on the computer view nothing of it is left over.
    await page.getByRole('button', { name: 'Phone', exact: true }).click();
    await choose.scrollIntoViewIfNeeded();
    await picture.locator('ol button').first().click();
    await picture.getByRole('button', { name: 'Resize area' }).click();
    const resizing = page.locator('[data-designer][data-resizing]');
    await expect(resizing).not.toHaveCount(0);
    await page.getByRole('button', { name: 'Computer', exact: true }).click();
    await expect(resizing).toHaveCount(0);
    await expect(choose).toBeHidden();
    await opensPicker();
    return;
  }
  await choose.scrollIntoViewIfNeeded();
  expect(await picture.locator('ol button').count()).toBeLessThanOrEqual(3);
  await picture.locator('ol button').first().tap();
  const chosen = picture.locator('[data-active]');
  // With a link chosen, a press beside it is for the link, not the photo.
  await pressPhoto();
  await page.waitForTimeout(1000);
  await expect(photos).toHaveCount(0);
  await chosen.getByTitle('Where the phone pin sits').scrollIntoViewIfNeeded();
  const before = await box(chosen);

  // A real finger drag on the number moves the whole area.
  const number = chosen.getByTitle('Where the phone pin sits');
  await number.scrollIntoViewIfNeeded();
  const start = await box(number);
  const at = { x: start.x + start.width / 2, y: start.y + start.height / 2 };
  const finger = await page.context().newCDPSession(page);
  await finger.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
  for (let i = 1; i <= 6; i++)
    await finger.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: at.x - 6 * i, y: at.y - 4 * i }] });
  await finger.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect.poll(async () => (await box(chosen)).x).toBeLessThan(before.x - 20);

  await picture.getByRole('button', { name: 'Resize area' }).tap();
  await expect(rail).toBeHidden();
  const small = await box(chosen);
  await picture.getByRole('button', { name: '+ Larger' }).tap();
  await expect.poll(async () => (await box(chosen)).height).toBeGreaterThan(small.height + 3);
  await picture.getByRole('button', { name: 'Done resizing' }).tap();
  await expect(rail).toBeVisible();
  await page.getByRole('button', { name: /^Undo/ }).tap();
  await expect.poll(async () => Math.abs((await box(chosen)).height - small.height)).toBeLessThan(1);
  await scene(page, info, 'V12');
});

test('opening Home before its preview has arrived recovers once it loads', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  let arrive!: () => void;
  const late = new Promise<void>(resolve => { arrive = resolve; });
  await page.route('**/builder/home*', async route => {
    await late;
    await route.continue();
  });
  await page.goto('/admin/pages/home', { waitUntil: 'commit' });
  const preview = page.locator('iframe[src*="/builder/"]').first();
  const scale = () => preview.evaluate((frame: HTMLIFrameElement) =>
    Number(frame.contentDocument?.documentElement?.style.getPropertyValue('--editor-tool-scale')));
  try {
    // The editor is up and has measured its frame, with nothing in it yet to tell.
    await expect(page.getByRole('group', { name: 'Editing view' })).toBeVisible();
    await expect(preview).toBeAttached();
    expect(await scale()).toBe(0);
  } finally {
    arrive();
  }
  await expect.poll(scale).toBeGreaterThanOrEqual(1);
  await expect(page.frameLocator('iframe[src*="/builder/"]').first().locator('[data-canvas-section]').first()).toBeAttached();
  await expect(page.getByRole('group', { name: 'Editing view' })).toBeVisible();
  expect(errors).toEqual([]);
});
