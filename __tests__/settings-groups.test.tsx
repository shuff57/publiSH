import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {} }) }));

import SettingsForm from '@/components/admin-ui/SettingsForm';
import styles from '@/components/admin-ui/Settings.module.css';
import AdminsCard from '@/components/admin-ui/AdminsCard';
import AdminPasswordForm from '@/components/admin-ui/AdminPasswordForm';
import SettingsGroup, { SETTINGS_GROUPS, SettingsJump } from '@/components/admin-ui/SettingsGroup';
import { PAYMENT_STEPS, PAYMENTS_LIVE_LINE, PAYMENTS_MODE_LINE, paymentsButtonLabel, paymentsStatusLine } from '@/components/admin-ui/settings-payments';
import type { ShopSettings } from '@/lib/catalog-types';

const root = process.cwd();
const read = (p: string) => readFileSync(path.join(root, p), 'utf8');

const settings = {
  shippingFlat: 6, freeShippingOver: 100, pickupEnabled: true, pickupNote: '', pickupDetails: '', makerEmail: 'me@example.com', salesCountMin: 5,
} as unknown as ShopSettings;

describe('Settings page groups', () => {
  it('names the groups in page order with real headings', () => {
    expect(SETTINGS_GROUPS.map((g) => g.title)).toEqual(['Selling', 'Delivery', 'Email', 'Your shop page', 'Account and admins', 'Taxes', 'More tools']);
    const out = renderToStaticMarkup(<SettingsGroup id="settings-delivery"><p>inside</p></SettingsGroup>);
    expect(out).toMatch(/<section id="settings-delivery"[^>]*aria-labelledby="settings-delivery-title"/);
    expect(out).toMatch(/<h2 id="settings-delivery-title"[^>]*>Delivery<\/h2>/);
    expect(out).toContain('<p>inside</p>');
  });

  it('has a jump list of anchor links, one per group', () => {
    const out = renderToStaticMarkup(createElement(SettingsJump));
    expect(out).toContain('<nav');
    expect(out).toContain('aria-label="Settings sections"');
    for (const g of SETTINGS_GROUPS) expect(out).toContain(`href="#${g.id}"`);
  });

  it('the form keeps its groups, ids and fields, and the save bar is its own in-column class', () => {
    const out = renderToStaticMarkup(createElement(SettingsForm, { settings, top: createElement('i', { id: 'top-probe' }) }));
    expect(out.indexOf('top-probe')).toBeLessThan(out.indexOf('id="settings-delivery"'));
    expect(out.indexOf('id="settings-delivery"')).toBeLessThan(out.indexOf('id="settings-email"'));
    expect(out.indexOf('id="settings-email"')).toBeLessThan(out.indexOf('id="settings-page"'));
    for (const id of ['st-maker', 'st-flat', 'st-free', 'st-note', 'st-details', 'st-sales']) expect(out).toContain(`id="${id}"`);
    for (const t of ['Shipping', 'Local pickup', 'Your email', 'Sales counts']) expect(out).toContain(t);
    expect(out).toContain('Save settings');
    expect(out).toContain(`class="${styles.saveBar}"`);
    expect(read('components/admin-ui/SettingsForm.tsx')).toContain("fetch('/api/admin/settings'");
  });

  it('the save bar sits in the form column, not fixed across the viewport', () => {
    const css = read('components/admin-ui/Settings.module.css');
    const bar = css.match(/\.saveBar \{([^}]*)\}/)![1];
    expect(bar).toContain('position: sticky');
    expect(bar).not.toContain('position: fixed');
    expect(bar).toContain('justify-content: flex-end');
    expect(css).toMatch(/\.page \{[^}]*max-width: 760px/);
    expect(css).toMatch(/@media \(max-width: 767px\)[\s\S]*?\.saveBar \{[^}]*bottom: calc\(60px \+ env\(safe-area-inset-bottom\)\)/);
  });

  it('Your password and Admins are two plain cards, with no shared form shell or pull-up margin', () => {
    const pw = renderToStaticMarkup(createElement(AdminPasswordForm));
    const admins = renderToStaticMarkup(createElement(AdminsCard, { initial: { admins: [{ id: 1, email: 'a@example.com' }], invites: [], you: 1 } }));
    for (const out of [pw, admins]) {
      expect(out.match(/<section/g)).toHaveLength(1);
      expect(out).not.toContain('margin-top:-64px');
      expect(out).not.toContain('padding-bottom:0');
    }
    expect(pw).toContain('Your password');
    expect(admins).toContain('Admins');
    expect(read('components/admin-ui/AdminPasswordForm.tsx')).not.toContain('marginTop');
    // the page gives each its own card inside the account group
    const page = read('app/(admin)/admin/settings/page.tsx');
    expect(page).toMatch(/<SettingsGroup id="settings-account">\s*<AdminPasswordGate \/>\s*<AdminsCard/);
  });
});

describe('Settings page: payments card wording', () => {
  it('names the designated seller to an admin who has no button', () => {
    for (const status of ['start', 'pending', 'requirements_due'] as const) {
      expect(paymentsStatusLine(status, false, 'Seller@Example.com ')).toBe(
        'Only Seller@Example.com can set up payments here. Ask them to sign in and choose Set up with Stripe.',
      );
    }
  });

  it('keeps today’s lines for the seller, a finished setup, a down connection, and no configured seller', () => {
    expect(paymentsStatusLine('start', true, 'a@b.co')).toMatch(/^Stripe will guide you through setting up your account/);
    expect(paymentsStatusLine('pending', true, 'a@b.co')).toMatch(/Continue on Stripe/);
    expect(paymentsStatusLine('ready', false, 'a@b.co')).toMatch(/^Card payments are ready/);
    expect(paymentsStatusLine('unavailable', false, 'a@b.co')).toMatch(/temporarily unavailable/);
    expect(paymentsStatusLine('start', false, '')).toMatch(/^Stripe will guide you/);
    expect(paymentsStatusLine('start', false, undefined)).toMatch(/^Stripe will guide you/);
  });

  it('only suggests a checkout test when Stripe is explicitly in test mode', () => {
    expect(paymentsStatusLine('ready', false, 'seller@example.test', 'test')).toContain('place a test order using a Stripe test card');
    for (const mode of ['live', undefined] as const) {
      expect(paymentsStatusLine('ready', false, 'seller@example.test', mode)).toBe('Card payments are ready.');
    }
  });

  it('uses plain words for the mode and keeps the seller’s buttons and the anchor', () => {
    expect(PAYMENTS_MODE_LINE).toBe('Test mode: no real payments.');
    const page = read('app/(admin)/admin/settings/page.tsx');
    expect(page).not.toContain('Stripe sandbox');
    expect(page).toContain("{connect?.mode === 'live' ? PAYMENTS_LIVE_LINE : PAYMENTS_MODE_LINE}");
    expect(PAYMENTS_LIVE_LINE).toBe('Live mode: customers pay real money.');
    expect(page).toContain('id="stripe-connect"');
    expect(page).toContain('label={paymentsButtonLabel(stripe)}');
    expect(paymentsButtonLabel('start')).toBe('Set up with Stripe');
    expect(paymentsButtonLabel('pending')).toBe('Continue on Stripe');
    expect(paymentsButtonLabel('restart')).toBe('Set up with Stripe again');
    expect(page).toContain("connect?.mode === 'live' ? 'Open shop' : 'Open test shop'");
    // No test-mode words left in the steps a live seller reads.
    for (const line of Object.values(PAYMENT_STEPS)) expect(line).not.toMatch(/sandbox|test order/);
    expect(page).toContain('paymentsStatusLine(stripe, canOnboard, connect?.email, connect?.mode)');
  });
});
