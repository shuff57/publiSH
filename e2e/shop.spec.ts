// Browsing, on a phone and on desktop: every public page renders, without console errors and
// without sideways scrolling.
import { expect, test, type Page } from '@playwright/test';
import { fixture } from './staging';
import { axeViolations } from './a11y';

function watchConsole(page: Page) {
  const problems: string[] = [];
  page.on('console', (m) => {
    // Stripe's own frames are not ours to fix.
    if (m.type() === 'error' && !/stripe\.com|js\.stripe/.test(m.location().url)) problems.push(m.text());
  });
  page.on('pageerror', (e) => problems.push(e.message));
  return problems;
}

async function noSidewaysScroll(page: Page) {
  const [scroll, client] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  expect(scroll, 'page scrolls sideways').toBeLessThanOrEqual(client);
}

const PAGES = ['/', '/maker', '/menus', '/custom', '/shipping', '/returns', '/terms', '/privacy', '/accessibility', '/cart'];

for (const path of PAGES) {
  test(`${path} renders cleanly`, async ({ page }) => {
    const problems = watchConsole(page);
    const res = await page.goto(path);
    expect(res?.status()).toBe(200);
    await expect(page.locator('h1').first()).toBeVisible();
    await noSidewaysScroll(page);
    expect(problems).toEqual([]);
    expect(await axeViolations(page)).toEqual([]);
    expect(await page.locator('meta[name="description"]').getAttribute('content')).toBeTruthy();
  });
}

test('home shows the current menu, and its pieces link to their pages', async ({ page }) => {
  await page.goto('/');
  const { name, slug } = fixture();
  const link = page.locator(`a[href="/piece/${slug}"]`).first();
  await expect(link).toBeAttached();
  await page.goto(`/piece/${slug}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
  await expect(page.getByText(/Only 50 made\. \d+ remain\./)).toBeVisible();
  // The fixture has a short line; pieces without one fall back to their story or the site default.
  await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', 'Made by the e2e tests. Not for sale.');
  await noSidewaysScroll(page);
});

test('the maker section links to the maker page', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: /Meet the maker/ }).click();
  await expect(page).toHaveURL(/\/maker$/);
  await expect(page.getByRole('heading', { name: 'How a piece is made' })).toBeVisible();
});

test('cart: add, change quantity, remove', async ({ page }) => {
  const { slug, name } = fixture();
  await page.goto(`/piece/${slug}`);
  await page.getByRole('button', { name: 'Add to cart' }).click();
  await expect(page.getByText('Added to your cart.')).toBeVisible();
  await page.goto('/cart');
  await expect(page.getByRole('link', { name })).toBeVisible();
  await page.getByRole('button', { name: 'One more' }).click();
  await expect(page.getByRole('group', { name: `Quantity of ${name}` })).toContainText('2');
  await page.getByRole('button', { name: /Remove/ }).click();
  await expect(page.getByRole('heading', { name: 'Your cart is empty' })).toBeVisible();
});

test('admin pages need a sign-in', async ({ page }) => {
  await page.goto('/admin/orders');
  await expect(page).toHaveURL(/\/login/);
});
