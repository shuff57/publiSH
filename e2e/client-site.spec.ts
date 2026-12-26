// What a client's site has and 4U3D does not: classes with days to pick, things ordered by message instead of a cart, and,
// while it is still being made, the way to ask the publiSH team to open it. Runs against the made-up site in
// client-site.json on this machine (README, "A client's site"), once open to visitors and once still closed.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { axeViolations } from './a11y';
import { ADMIN_STATE, CLIENT_SITE, fixture, stagingSql } from './staging';

/** A visitor: nobody signed in. */
const VISITOR = { cookies: [], origins: [] };
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.describe('open to visitors', () => {
  test.skip(CLIENT_SITE !== 'live', 'Needs the made-up client site, open to visitors (README, "A client’s site").');
  test.use({ storageState: VISITOR });

  test('booking asks for the day instead of choosing one, and books the day that was picked', async ({ page }, info) => {
    const slug = `e2e-class-${info.project.name}-${Date.now()}`;
    const [{ id: classId }] = stagingSql<{ id: number }>(`INSERT INTO classes (slug, name, kind, summary, price_cents, pay, seats, place, visible)
      VALUES ('${slug}', 'E2E candle class', 'class', 'Made by the e2e tests.', 4500, 'there', 3, 'The workshop', 1) RETURNING id`);
    // Three days: the first is full, the other two are open.
    const days = [10, 17, 24].map((d) => stagingSql<{ id: number }>(`INSERT INTO class_dates (class_id, starts_at, ends_at)
      VALUES (${classId}, datetime('now', 'start of day', '+${d} days', '+18 hours'), datetime('now', 'start of day', '+${d} days', '+20 hours')) RETURNING id`)[0].id);
    stagingSql(`INSERT INTO bookings (class_id, date_id, name, email, seats, status, pay, token_hash) VALUES (${classId}, ${days[0]}, 'E2E Full', 'e2e-full@example.com', 3, 'booked', 'there', 'e2e-${slug}')`);
    const sent: string[] = [];
    page.on('request', (r) => { if (r.url().endsWith('/api/classes/book')) sent.push(r.postData() ?? ''); });
    try {
      await page.goto(`/classes/${slug}`);
      const form = page.getByRole('form', { name: 'Book' });
      const day = form.getByRole('group', { name: 'Pick a day' }).getByRole('radio');
      await expect(day).toHaveCount(3);
      await expect(day.nth(0)).toBeDisabled();
      for (const n of [0, 1, 2]) await expect(day.nth(n)).not.toBeChecked();

      // Everything but the day: it says so in sight of the days, the keyboard is on the first one they can have, and nothing is sent.
      await form.getByLabel('Your name').fill('E2E Booker');
      await form.getByLabel('Your email').fill('e2e-booker@example.com');
      await form.getByRole('button', { name: 'Book my place' }).click();
      const ask = form.getByRole('alert').filter({ hasText: 'Pick a day.' });
      await expect(ask).toHaveText('Pick a day.');
      await expect(ask).toBeInViewport({ ratio: 1 });
      await expect(day.nth(1)).toBeFocused();
      await expect(day.nth(1)).toHaveAccessibleDescription('Pick a day.');
      expect(sent).toEqual([]);
      expect(await sideways(page), 'page scrolls sideways').toBeLessThanOrEqual(0);
      expect(await axeViolations(page)).toEqual([]);

      // The day they pick is the day that is said, and the day that is booked.
      await day.nth(2).check();
      await expect(ask).toHaveCount(0);
      const picked = (await form.locator('label').filter({ has: page.locator(`input[value="${days[2]}"]`) }).locator('strong').textContent())!;
      expect(picked).toMatch(/^\w+day, /);
      await expect(form.getByText(`${picked}, `)).toBeVisible();
      await form.getByRole('button', { name: 'One person more' }).click();
      await expect(form.getByText('2 people, $90.00 to pay at the class')).toBeVisible();
      await form.getByRole('button', { name: 'Book 2 places' }).click();
      await page.waitForURL(/\/booking\/[^/]+\?new=1$/);
      await expect(page.getByText(picked).first()).toBeVisible();
      expect(sent).toHaveLength(1);
      expect(stagingSql(`SELECT date_id, seats, status, name FROM bookings WHERE class_id = ${classId} AND email = 'e2e-booker@example.com'`))
        .toEqual([{ date_id: days[2], seats: 2, status: 'booked', name: 'E2E Booker' }]);
    } finally {
      stagingSql(`DELETE FROM bookings WHERE class_id = ${classId}; DELETE FROM class_dates WHERE class_id = ${classId}; DELETE FROM classes WHERE id = ${classId}`);
    }
  });

  test('“Ask to buy this” takes the product to the form, and the thank-you says what happens next', async ({ page }) => {
    // The form visitors get, from the repo it is served from. What it sends stops here, so no mail goes out.
    const embed = process.env.E2E_CONTACT_EMBED ?? path.join(__dirname, '..', '..', 'lhd-contact', 'src', 'embed.client.js');
    expect(existsSync(embed), `the contact form’s script is not at ${embed}: set E2E_CONTACT_EMBED`).toBe(true);
    const sent: Record<string, string>[] = [];
    await page.route('https://contact.lefthanddev.com/**', async (route) => {
      const r = route.request();
      const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' };
      if (new URL(r.url()).pathname === '/embed.js') return route.fulfill({ path: embed, contentType: 'text/javascript' });
      if (r.method() === 'POST') sent.push(r.postDataJSON());
      return route.fulfill({ headers, json: { ok: true } });
    });

    const piece = fixture();
    await page.goto(`/piece/${piece.slug}`);
    // Ordered by message: there is no cart to put it in.
    await expect(page.getByRole('button', { name: 'Add to cart' })).toHaveCount(0);
    await expect(page.getByText('You don’t pay now.')).toBeVisible();
    await page.getByRole('link', { name: 'Ask to buy this' }).click();
    await expect(page).toHaveURL(new RegExp(`/custom\\?piece=${piece.slug}#form$`));

    const box = page.locator('#form');
    await expect(box).toBeInViewport();
    const wanted = box.locator('[data-wanted]');
    await expect(wanted.getByRole('link', { name: piece.name })).toHaveAttribute('href', `/piece/${piece.slug}`);
    await expect(wanted).toContainText('$1');
    await expect(wanted).toContainText('You don’t pay now. We write back with how to pay.');
    const message = box.getByRole('textbox', { name: 'Message' });
    await expect(message).toHaveValue(`I would like the ${piece.name}. `);

    // How they want to get it goes into the message; changing their mind changes it there too.
    const how = box.getByRole('group', { name: 'How do you want to get it?' });
    // Nothing goes before it is answered.
    await box.getByRole('button', { name: 'Ask to buy this' }).click();
    await expect(how.getByRole('alert')).toHaveText('Not sent yet. Choose one.');
    await expect(how.getByRole('radio', { name: 'I will pick it up' })).toBeFocused();
    await how.getByRole('radio', { name: 'Please send it to me' }).check();
    await expect(how.getByRole('alert')).toHaveCount(0);
    await expect(message).toHaveValue(/ Please send it to me\. $/);
    await expect(how.getByRole('status')).toHaveText('We write back to ask where to send it. We also say what sending costs, before you pay.');
    await how.getByRole('radio', { name: 'I will pick it up' }).check();
    await expect(message).toHaveValue(`I would like the ${piece.name}. I will pick it up. `);
    await expect(how.getByRole('status')).toHaveText('We write back to say when you can pick it up.');

    // Asked without a name or an address to answer to: said beside the boxes, and nothing goes.
    const ask = box.getByRole('button', { name: 'Ask to buy this' });
    await ask.click();
    await expect(box.getByRole('alert')).toHaveText(['Type your name.', 'Type your email address, so we can write back.']);
    expect(sent).toEqual([]);
    expect(await axeViolations(page)).toEqual([]);
    await box.getByRole('textbox', { name: 'Your name' }).fill('E2E Buyer');
    const email = box.getByRole('textbox', { name: 'Your email' });
    await email.fill('e2e-buyer@example');
    await ask.click();
    // The address they meant is a button that can be read, whatever color the form service gives its own.
    const meant = box.getByRole('button', { name: 'e2e-buyer@example.com' });
    await expect(meant).toBeVisible();
    const look = await meant.evaluate((b) => { const c = getComputedStyle(b); return { text: c.color, behind: c.backgroundColor, capitals: c.textTransform }; });
    expect(look.text).not.toBe(look.behind);
    expect(look.capitals).toBe('none');
    expect(await axeViolations(page)).toEqual([]);
    await meant.click();
    await expect(email).toHaveValue('e2e-buyer@example.com');
    expect(sent).toEqual([]);
    await ask.click();

    const thanks = box.locator('.lhd-cf-done');
    await expect(thanks.locator('p')).toHaveText(['Thanks, E2E Buyer. We got your request. You have not paid anything.', 'We will write back to e2e-buyer@example.com with how to pay and how you get it.']);
    await expect(thanks).toBeInViewport({ ratio: 1 });
    // Nothing is left to answer or to press twice.
    await expect(how).toHaveCount(0);
    await expect(ask).toHaveCount(0);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ site: 'juniper', name: 'E2E Buyer', email: 'e2e-buyer@example.com' });
    expect(sent[0].message.trim()).toBe(`I would like the ${piece.name}. I will pick it up.`);
    // The message page after it is a new form, not the thank-you for the last one.
    await page.locator('footer a[href^="/custom"]').first().click();
    await expect(page).toHaveURL(/\/custom(#form)?$/);
    await expect(thanks).toHaveCount(0);
    await expect(ask).toHaveCount(0);
    await expect(message).toHaveValue('');
    expect(await sideways(page), 'page scrolls sideways').toBeLessThanOrEqual(0);
  });
});

test.describe('still being made', () => {
  test.skip(CLIENT_SITE !== 'preview', 'Needs the made-up client site while it is still closed (README, "A client’s site").');
  test.use({ storageState: ADMIN_STATE });

  /** What these tests change, kept aside and put back: the pages, the steps they are on, and whether they have asked. */
  const KEPT = ['site_pages', 'site_page_versions', 'site_profile', 'site_theme'];
  const forget = `DELETE FROM email_log WHERE kind = 'open_site'`;
  const asked = () => stagingSql<{ n: number }>(`SELECT COUNT(*) AS n FROM email_log WHERE kind = 'open_site' AND success = 1`)[0].n;
  test.beforeEach(() => {
    stagingSql(`${forget}; ${KEPT.map((t) => `DROP TABLE IF EXISTS e2e_${t}; CREATE TABLE e2e_${t} AS SELECT * FROM ${t}`).join('; ')}`);
  });
  test.afterEach(() => {
    stagingSql(`${forget}; ${KEPT.map((t) => `DELETE FROM ${t}; INSERT INTO ${t} SELECT * FROM e2e_${t}; DROP TABLE e2e_${t}`).join('; ')}`);
  });

  const ownerBar = (page: Page) => page.getByRole('complementary', { name: 'For you, the owner' });
  const CLOSED = 'Your site is still closed to visitors.';

  test('a page goes out as it is after “Open your site to everyone?”, and opening the site is asked for right there', async ({ page }) => {
    const published = () => stagingSql<{ n: number }>(`SELECT COUNT(*) AS n FROM site_pages WHERE key = 'maker' AND published IS NOT NULL`)[0].n;
    expect(published(), 'the page has been published before').toBe(0);
    await page.goto('/admin/pages/maker');
    const bar = page.locator('header').filter({ has: page.locator('[data-designer-status]') });
    await expect(page.locator('[data-designer-status]')).toHaveText('Saved. Only you can see it');
    const publish = bar.getByRole('button', { name: 'Publish to my site', exact: true });
    await publish.click();
    const ask = page.getByRole('dialog', { name: 'Open your site to everyone?' });
    await expect(ask.getByRole('listitem')).toHaveText([/^1 Your Our story page goes on your site$/, /^2 We check your site, then open it to everyone$/, /^3 We email you when it is open$/]);
    await expect(ask.getByRole('button', { name: /^(Yes, open my site|Publish and open anyway)$/ })).toBeVisible();
    expect(await axeViolations(page)).toEqual([]);
    await ask.getByRole('button', { name: 'Keep editing' }).click();
    await expect(ask).toHaveCount(0);
    expect(published()).toBe(0);

    await publish.click();
    // Only the page: opening the site is asked again, and nothing was sent.
    await ask.getByRole('button', { name: 'Put it on my site, but don’t open it yet' }).click();
    const done = page.getByRole('dialog', { name: 'Your changes are on your site' });
    await expect(done).toContainText('Only you can see it for now. Open it when you are happy with it.');
    expect(published()).toBe(1);
    expect(asked()).toBe(0);

    await done.getByRole('button', { name: 'Open my site to everyone' }).click();
    const sent = page.getByRole('dialog', { name: 'Well done!' });
    // The answer is the box's own title, said aloud and holding the keyboard.
    await expect(sent.getByRole('status')).toBeFocused();
    await expect(sent.getByRole('listitem')).toHaveText([/Your page is ready$/, /We check your site, then open it to everyone$/, /We email you when it is open$/]);
    await expect(sent.getByRole('link', { name: /^support@/ })).toHaveAttribute('href', /^mailto:support@/);
    await expect(sent.getByRole('button', { name: 'Open my site to everyone' })).toHaveCount(0);
    expect(asked()).toBe(1);

    // On the site itself the owner's bar knows it, and leads back here.
    await sent.getByRole('link', { name: 'See my site' }).click();
    await expect(ownerBar(page)).toContainText('Not open to visitors yet. You asked us to open it.');
    await ownerBar(page).getByRole('link', { name: 'Back to editing' }).click();
    await expect(page).toHaveURL(/\/admin\/pages\/maker$/);
  });

  test('“Open my site to everyone” sends one request, and every place says so afterwards', async ({ page }) => {
    await page.goto('/admin');
    await expect(page.getByText('Only you can see your site for now. After the last step, we open it to visitors.', { exact: true })).toBeVisible();
    await page.goto('/admin/open');
    const title = page.getByRole('heading', { level: 1 });
    await expect(title).toHaveText('Open your site to everyone');
    await expect(page.getByText('Visitors can’t come in yet.')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Not open yet' })).toBeVisible();

    // A look at the site first: the bar says it is closed, and leads back to this step.
    const main = page.getByRole('region', { name: 'Open your site to everyone' });
    await main.getByRole('link', { name: 'See my site' }).click();
    await expect(ownerBar(page)).toContainText(CLOSED);
    await ownerBar(page).getByRole('link', { name: 'Back to the last step' }).click();
    await expect(page).toHaveURL(/\/admin\/open$/);
    expect(await axeViolations(page)).toEqual([]);
    expect(asked()).toBe(0);

    await main.getByRole('button', { name: 'Open my site to everyone' }).click();
    await expect(title).toHaveText('We are opening your site');
    await expect(title).toBeFocused();
    await expect(page.getByText('We look at it first. We usually open it within one business day. You get an email when everyone can visit.')).toBeVisible();
    await expect(page.getByRole('link', { name: 'You asked us to open it' })).toBeVisible();
    await expect(page.getByRole('link', { name: /^support@/ })).toBeVisible();
    expect(asked()).toBe(1);

    // Still so after a reload, and there is nothing to press a second time.
    await page.reload();
    await expect(title).toHaveText('We are opening your site');
    await expect(page.getByRole('button', { name: 'Open my site to everyone' })).toHaveCount(0);
    await page.getByRole('region', { name: 'We are opening your site' }).getByRole('link', { name: 'See my site' }).click();
    await expect(ownerBar(page)).toContainText('Not open to visitors yet. You asked us to open it.');
  });

  test('the steps end at “Publish your page”, and are over once it is published', async ({ page }) => {
    await page.goto('/admin');
    await page.getByRole('link', { name: 'Start' }).click();
    const steps = page.getByRole('region', { name: 'Make it yours' });
    const title = steps.locator('[data-tour-title]');
    for (const [n, name] of ['Choose your colors', 'Change the words', 'Change a photo', 'Add a part'].entries()) {
      await expect(title).toContainText(`Step ${n + 1} of 5`);
      await expect(title).toContainText(name);
      // Publishing is the last step: until then there is one way on.
      await expect(page.getByRole('button', { name: /^Publish/ })).toHaveCount(0);
      if (n === 1) {
        // Really change something, so there is something to publish.
        const heading = page.frameLocator('iframe').first().locator('[data-canvas-section] [data-part=title]').first();
        await heading.click();
        await page.keyboard.press('ControlOrMeta+End');
        await page.keyboard.type(' today');
        // Not "Done!" while they still type, but how to finish.
        await expect(steps.getByText(/^Finished\? (Tap|Click) Done typing\.$/)).toBeVisible();
        await expect(steps.getByText('Done! Go on, or change more.')).toBeHidden();
        await page.keyboard.press('Escape');
        await expect(steps).toContainText('Done! Go on, or change more.');
      }
      await steps.getByRole('button', { name: /^Next( ?: .+)?$/ }).click();
    }
    await expect(title).toContainText('Step 5 of 5');
    await expect(title).toContainText('Publish your page');
    await expect(title).toBeFocused();
    await expect(steps).toContainText('Happy with it? Publish it, and we open your site.');
    await expect(page.locator('[data-designer-status]')).toHaveText('Saved. Only you can see it');
    expect(await sideways(page), 'page scrolls sideways').toBeLessThanOrEqual(0);
    expect(await axeViolations(page)).toEqual([]);
    // One thing to press: the steps' own button, or the editor's when that one gives way to it.
    await page.getByRole('button', { name: /^Publish( to my site)?$/ }).first().click();
    await page.getByRole('dialog', { name: 'Open your site to everyone?' }).getByRole('button', { name: 'Put it on my site, but don’t open it yet' }).click();
    const done = page.getByRole('dialog', { name: 'Your changes are on your site' });
    await expect(done).toBeVisible();
    await done.getByRole('button', { name: 'Keep editing' }).click();
    await expect(steps).toHaveCount(0);
    expect(stagingSql<{ published: string }>(`SELECT published FROM site_pages WHERE key = 'home'`)[0].published).toContain(' today');
  });
});
