// The trial rules (lib/trials.ts): two calendar months, when a reminder is due, and the messages.
import { describe, expect, it } from 'vitest';
import { AMOUNT_PLACEHOLDER, PASSWORD_PLACEHOLDER, addMonths, blankSite, daysLeft, messageFor, stageOf, type HostedSite } from '@/lib/trials';

const at = (iso: string) => new Date(`${iso}T12:00:00Z`);
const trial = (endsAt: string): HostedSite => ({ ...blankSite('x'), status: 'trial', trialStartedAt: '2026-12-09T12:00:00Z', trialEndsAt: `${endsAt}T12:00:00Z` });

describe('two months', () => {
  it('adds calendar months and clamps to the last day', () => {
    expect(addMonths(at('2026-12-09'), 2).toISOString()).toBe('2027-02-09T12:00:00.000Z');
    expect(addMonths(at('2026-12-31'), 2).toISOString()).toBe('2027-02-28T12:00:00.000Z');
    expect(addMonths(at('2028-12-31'), 2).toISOString()).toBe('2029-02-28T12:00:00.000Z');
    expect(addMonths(at('2026-11-30'), 2).toISOString()).toBe('2027-01-30T12:00:00.000Z');
  });
});

describe('where a trial stands', () => {
  const now = at('2027-01-01');
  it('is quiet early, asks for a reminder at 15 days, a last one at 5, and flags an ended trial', () => {
    expect(daysLeft('2027-02-09T12:00:00Z', now)).toBe(39);
    expect(stageOf(trial('2027-02-09'), now)).toMatchObject({ tone: 'ok', next: '', message: 'invite' });
    expect(stageOf(trial('2027-01-14'), now)).toMatchObject({ tone: 'warn', message: 'reminder', next: 'Send the reminder.' });
    expect(stageOf(trial('2027-01-04'), now)).toMatchObject({ tone: 'warn', message: 'reminder', next: 'Send the last reminder.' });
    expect(stageOf(trial('2026-12-30'), now)).toMatchObject({ tone: 'alert', message: 'ended' });
  });
  it('a paused or taken-down site says nothing is deleted', () => {
    expect(stageOf({ ...blankSite('x'), status: 'paused' }, now).label).toMatch(/nothing deleted/i);
    expect(stageOf({ ...blankSite('x'), status: 'taken_down' }, now).label).toMatch(/nothing deleted/i);
  });
  it('a customer without the setup fee paid is flagged', () => {
    expect(stageOf({ ...blankSite('x'), status: 'customer', plan: 'shop' }, now)).toMatchObject({ label: 'Shop plan', tone: 'warn' });
    expect(stageOf({ ...blankSite('x'), status: 'customer', plan: 'site', setupPaid: true }, now).tone).toBe('ok');
  });
  it('offers the setup-fee note until the fee is marked paid', () => {
    expect(stageOf({ ...blankSite('x'), status: 'customer', plan: 'shop' }, now).message).toBe('setup');
    expect(stageOf({ ...blankSite('x'), status: 'customer', plan: 'shop', setupPaid: true }, now).message).toBeNull();
  });
});

describe('the messages', () => {
  const m = { siteName: 'Test Candle Co', url: 'https://testcandles-staging.your-account.workers.dev', editorUrl: 'https://testcandles-staging.your-account.workers.dev/admin', email: 'testcandles@preview.lefthanddev.com', endsAt: '2027-02-09T12:00:00Z' };
  it('the invite carries the address, the editor address, the email, a password slot and the end date', () => {
    const t = messageFor('invite', m);
    for (const part of [m.url, m.editorUrl, m.email, PASSWORD_PLACEHOLDER, 'February 9, 2027', 'free for two months']) expect(t).toContain(part);
  });
  it('the reminder and the ended note say what happens next, and the ended note never asks them to sign in', () => {
    expect(messageFor('reminder', m)).toContain('February 9, 2027');
    expect(messageFor('ended', m)).toMatch(/Nothing is deleted/);
    expect(messageFor('ended', m)).not.toContain(PASSWORD_PLACEHOLDER);
  });
  it('the setup-fee note leaves the amount for the owner, invents no price, and never carries a login', () => {
    const site = messageFor('setup', { ...m, plan: 'site' });
    const shop = messageFor('setup', { ...m, plan: 'shop' });
    expect(site).toContain(AMOUNT_PLACEHOLDER);
    expect(site).not.toMatch(/\$\s?\d/);
    expect(site).not.toContain(PASSWORD_PLACEHOLDER);
    expect(site).toContain('its own domain and setting up your email');
    expect(site).not.toMatch(/shop/i);
    expect(shop).toContain('connecting your shop and payments');
    expect(shop).toContain('its own domain, setting up your email and connecting your shop');
  });
});
