// What an owner sees of their own site: the bar along the bottom that leads back to the admin ("See it on my site",
// components/OwnerLook.tsx), and a new logo, which waits for Publish like everything else (components/admin-ui/LogoPanel.tsx).
// The logo test puts the menus back as they were.
import { expect, test, type FrameLocator, type Page } from '@playwright/test';
import { axeViolations } from './a11y';
import { ADMIN_STATE, fixture, stagingSql } from './staging';

test.use({ storageState: ADMIN_STATE });

const ownerBar = (page: Page) => page.getByRole('complementary', { name: 'For you, the owner' });

test('the bar along the bottom leads the owner back, covers nothing, and nobody else gets it', async ({ page, browser }) => {
  const piece = fixture();
  const from = `/admin/pieces/${piece.pieceId}`;
  await page.goto(from);
  await page.getByRole('link', { name: 'See it on my site' }).click();
  await expect(page).toHaveURL(new RegExp(`/piece/${piece.slug}$`));
  const bar = ownerBar(page);
  await expect(bar).toBeVisible();
  await expect(bar).toContainText('Only you see this bar.');

  // Along the bottom edge from side to side, with buttons big enough for a thumb.
  const window = await page.evaluate(() => ({ width: document.documentElement.clientWidth, height: innerHeight }));
  const at = (await bar.boundingBox())!;
  expect(at.x).toBeCloseTo(0, 0);
  expect(at.width).toBeCloseTo(window.width, 0);
  expect(at.y + at.height).toBeCloseTo(window.height, 0);
  const back = bar.getByRole('link', { name: 'Back to this product' });
  const close = bar.getByRole('button', { name: 'Close this bar' });
  for (const button of [back, close]) {
    const size = (await button.boundingBox())!;
    expect(Math.min(size.width, size.height)).toBeGreaterThanOrEqual(44);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'page scrolls sideways').toBeLessThanOrEqual(0);
  expect(await axeViolations(page)).toEqual([]);

  // At the end of the page its last link can be seen over the bar.
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  const last = page.locator('footer').last().getByRole('link').last();
  await expect(last).toBeInViewport();
  const end = (await last.boundingBox())!;
  expect(end.y + end.height).toBeLessThanOrEqual((await bar.boundingBox())!.y);

  // A visitor, and the owner in another tab, look at the page without it.
  const visitor = await (await browser.newContext({ storageState: { cookies: [], origins: [] } })).newPage();
  const other = await page.context().newPage();
  for (const who of [visitor, other]) {
    await who.goto(`/piece/${piece.slug}`);
    await expect(who.getByRole('heading', { level: 1, name: piece.name })).toBeVisible();
    await who.waitForLoadState('networkidle');
    await expect(ownerBar(who)).toHaveCount(0);
  }
  await visitor.context().close();
  await other.close();

  // It stays while they look around, and leads back to where they were.
  await page.goto('/');
  await expect(bar).toBeVisible();
  await back.click();
  await expect(page).toHaveURL(new RegExp(`${from}$`));
  await expect(page.getByRole('heading', { level: 1, name: piece.name })).toBeVisible();

  // Closed, it stays closed.
  await page.getByRole('link', { name: 'See it on my site' }).click();
  await close.click();
  await expect(bar).toHaveCount(0);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  await page.waitForLoadState('networkidle');
  await expect(bar).toHaveCount(0);
});

test('a picked logo shows in the editor, and on every page for visitors only after Publish', async ({ page, browser, baseURL }, info) => {
  test.setTimeout(240_000); // Home is kept for a minute, and is looked at twice.
  const headers = { Origin: new URL(baseURL!).origin };
  const menus = async () => (await (await page.request.get('/api/admin/site-menus')).json()).data as { revision: string };
  const before = await menus();
  const visitor = await (await browser.newContext({ storageState: { cookies: [], origins: [] } })).newPage();
  const inner = `/piece/${fixture().slug}`;
  /** The picture and the words at the top of a page. */
  const read = async (where: Page | FrameLocator) => {
    const brand = where.locator('header [data-part="header-brand"]');
    await expect(brand).toBeVisible();
    const logo = brand.locator('img[data-uploaded]');
    return { logo: (await logo.count()) ? await logo.getAttribute('src') : null, name: (await brand.locator('span').allTextContents()).join('') };
  };
  /** As a visitor gets it now. */
  const top = async (path = inner) => { await visitor.goto(`${path}?t=${Date.now()}`); return read(visitor); };
  // Each Worker isolate keeps the menus for 15 seconds (lib/site-menus.ts), and a visitor's Home is kept for a minute
  // (lib/edge-cache.ts), so look again until the change is there.
  const KEPT = 16_000;
  const SOON = { timeout: 30_000, intervals: [1500] };
  const HOME = { timeout: 75_000, intervals: [1500] };
  // A page of its own, so no page of the shop is touched.
  const stamp = `${info.project.name} ${Date.now()}`;
  const made = await page.request.post('/api/admin/pages', { headers, data: { title: `Logo check ${stamp}`, slug: `logo-check-${stamp.replace(' ', '-')}` } });
  expect(made.status(), await made.text()).toBe(200);
  const { key } = (await made.json()).data as { key: string };
  try {
    expect((await top()).logo).toBeNull();
    await page.goto(`/admin/pages/${key}`);
    const shown = page.frameLocator('iframe').first();
    await page.getByRole('navigation', { name: 'Change your page' }).getByRole('button', { name: 'Logo', exact: true }).click();
    const panel = page.locator('aside').filter({ has: page.getByRole('heading', { name: 'Your logo', exact: true }) });
    await expect(panel).toBeVisible();
    const message = panel.getByRole('status').filter({ hasText: /^(Done|Your business name)/ });
    const status = page.locator('[data-designer-status]');
    const saved = () => expect(status).toHaveText('Saved. Only you can see it');
    /** A plain picture of this size, picked from the device. */
    const pick = async (width: number, height: number) => {
      const png = await page.evaluate(([w, h]) => {
        const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
        const g = c.getContext('2d')!;
        g.fillStyle = '#7a3b12';
        g.fillRect(0, 0, w, h);
        return c.toDataURL('image/png').split(',')[1];
      }, [width, height]);
      await panel.locator('input[type=file]:not([capture])').first().setInputFiles({ name: `logo-${width}.png`, mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
    };
    const publish = async () => {
      await page.locator('[data-publish]').click();
      const ask = page.getByRole('dialog', { name: /^Publish (your changes|this page)\?$/ });
      await expect(ask).toContainText('Your new logo shows on every page.');
      await ask.getByRole('button', { name: /^(Yes, publish|Publish anyway)$/ }).click();
      await expect(page.getByRole('status').filter({ hasText: 'Published! Your site is up to date' })).toBeVisible({ timeout: 15_000 });
      await page.getByRole('button', { name: 'Keep editing' }).click();
    };

    // A wide one has the name in it, so it takes the name's place. The owner sees it at once.
    await pick(600, 150);
    await expect(message).toHaveText('Done! Every page gets it when you publish.');
    const name = panel.getByRole('checkbox', { name: 'Show my business name next to it' });
    await expect(name).not.toBeChecked();
    await expect.poll(async () => (await read(shown)).logo).not.toBeNull();
    const wide = await read(shown);
    expect(wide.name).toBe('');
    await expect(shown.locator('header img[data-uploaded]')).toHaveJSProperty('complete', true);
    expect(await shown.locator('header img[data-uploaded]').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    expect(await axeViolations(page)).toEqual([]);

    // Visitors do not, also once every short-lived copy of the menus has run out. It waits through a reload.
    await saved();
    await page.waitForTimeout(KEPT);
    expect((await top()).logo).toBeNull();
    await page.reload();
    await expect.poll(async () => (await read(shown)).logo).toBe(wide.logo);

    // Publishing that one page puts it at the top of all of them.
    await publish();
    await expect.poll(async () => (await top()).logo, SOON).toBe(wide.logo);
    expect((await read(visitor)).name).toBe('');
    expect((await top('/maker')).logo).toBe(wide.logo);
    await expect(status).toHaveText('Saved. On your site');

    // A square one is a mark: the name stays beside it. Going back to the published one leaves nothing to publish.
    await expect(panel.or(page.getByRole('navigation', { name: 'Change your page' })).first()).toBeVisible();
    if (!(await panel.isVisible())) await page.getByRole('navigation', { name: 'Change your page' }).getByRole('button', { name: 'Logo', exact: true }).click();
    await expect(panel).toBeVisible();
    await pick(200, 200);
    await expect(name).toBeChecked();
    await expect.poll(async () => (await read(shown)).logo).not.toBe(wide.logo);
    await panel.getByRole('button', { name: 'Go back to the logo on my site' }).click();
    await expect.poll(async () => (await read(shown)).logo).toBe(wide.logo);
    await expect(status).toHaveText('Saved. On your site');
    await pick(200, 200);
    await expect(message).toHaveText('Done! Every page gets it when you publish.');
    await expect.poll(async () => (await read(shown)).logo).not.toBe(wide.logo);
    const square = await read(shown);
    expect(square.name).toMatch(/\S/);
    await saved();
    await publish();
    await expect.poll(async () => (await top()).logo, SOON).toBe(square.logo);
    expect((await read(visitor)).name).toBe(square.name);
    // Home too, once its copy for visitors has run out.
    await expect.poll(async () => (await top('/')).logo, HOME).toBe(square.logo);
  } finally {
    stagingSql(`DELETE FROM site_page_versions WHERE page_key = '${key}'; DELETE FROM site_pages WHERE key = '${key}'`);
    const back = await page.request.put('/api/admin/site-menus', { headers, data: { ...before, revision: (await menus()).revision } });
    expect(back.status(), await back.text()).toBe(200);
    // The next spec gets the site as it was.
    await expect.poll(async () => (await top()).logo, SOON).toBeNull();
    await expect.poll(async () => (await top('/')).logo, HOME).toBeNull();
    await visitor.context().close();
  }
});
