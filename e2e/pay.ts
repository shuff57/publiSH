// Stripe sandbox checkout helpers shared by the checkout specs.
import { expect, type Page } from '@playwright/test';
import { stagingSql } from './staging';

export const buyerEmail = (tag: string) => `e2e-${tag}-${Date.now()}@example.com`;

/** Stripe renders each Element in its own iframe; find the one holding a field. */
export async function stripeField(page: Page, role: 'textbox' | 'combobox' | 'checkbox', name: string | RegExp) {
  for (let attempt = 0; attempt < 40; attempt++) {
    for (const frame of page.frames()) {
      if (!frame.url().includes('js.stripe.com')) continue;
      const loc = frame.getByRole(role, { name });
      if (await loc.count().catch(() => 0)) return loc.first();
    }
    await page.waitForTimeout(500);
  }
  throw new Error(`Stripe field not found: ${role} "${name}"`);
}

export async function payWithCard(page: Page, email: string) {
  await (await stripeField(page, 'textbox', 'Email')).fill(email);
  await (await stripeField(page, 'textbox', 'Card number')).fill('4242424242424242');
  await (await stripeField(page, 'textbox', /Expiration/)).fill('12 / 34');
  await (await stripeField(page, 'textbox', /Security code/)).fill('123');
  const zip = await stripeField(page, 'textbox', /ZIP/).catch(() => null);
  if (zip && (await zip.inputValue()) === '') await zip.fill('95926');
  // A new email offers to save it to Link; that would make the next run a "returning" buyer.
  // Stripe's styled checkbox ignores a click on the input itself; its label toggles it.
  const save = await stripeField(page, 'checkbox', /Save my information/).catch(() => null);
  if (save && (await save.isChecked())) {
    const id = await save.getAttribute('id');
    const label = save.locator(`xpath=ancestor::*[.//label[@for="${id}"]][1]//label[@for="${id}"]`).first();
    // Stripe re-renders the field while it settles; a click can land before it listens. Retry briefly.
    for (let i = 0; i < 4 && (await save.isChecked()); i++) {
      await label.click();
      await page.waitForTimeout(700);
    }
    await expect(save).not.toBeChecked();
  }
  await page.getByRole('button', { name: /^Pay/ }).click();
  await page.waitForURL(/\/checkout\/success\/\d+/, { timeout: 60_000 });
  return Number(page.url().match(/success\/(\d+)/)![1]);
}

/** The webhook marks the order paid a moment after the redirect. */
export async function waitPaid(orderId: number) {
  for (let i = 0; i < 30; i++) {
    const [row] = stagingSql<{ status: string; paid_at: string | null }>(`SELECT status, paid_at FROM orders WHERE id = ${orderId}`);
    if (row?.paid_at) return row;
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`Order #${orderId} was never marked paid (webhook?)`);
}

