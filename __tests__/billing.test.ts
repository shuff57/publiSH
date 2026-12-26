// The billing rules (lib/billing.ts): what each Stripe event changes on a ledger row, and the lapse clock
// (14 days' grace, then paused, then taken down after a hold). Pure, plus the ledger's own columns.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LAPSE_GRACE_DAYS, LAPSE_HOLD_DAYS, billingChange, lapseChange, lapseOf, type BillingEvent, type BillingPatch } from '@/lib/billing';
import { CARD_LINK_PLACEHOLDER, PASSWORD_PLACEHOLDER, applyAction, blankSite, messageFor, readLedger, stageOf, type HostedSite } from '@/lib/trials';
import { d1, openMemoryDb } from './helpers/sqlite-d1';

const at = (iso: string) => new Date(`${iso}T12:00:00Z`);
const plusDays = (day: string, n: number) => new Date(at(day).getTime() + n * 86_400_000);
const iso = (day: string) => `${day}T12:00:00.000Z`;
const customer = (over: Partial<HostedSite> = {}): HostedSite => ({
  ...blankSite('x'),
  status: 'customer',
  plan: 'shop',
  setupPaid: true,
  stripeCustomerId: 'cus_1',
  stripeSubscriptionId: 'sub_1',
  billing: 'active',
  ...over,
});
const apply = (s: HostedSite, p: BillingPatch): HostedSite => ({ ...s, ...p });
const subscribed: BillingEvent = { type: 'subscribed', plan: 'shop', customerId: 'cus_1', subscriptionId: 'sub_1' };

describe('what each event changes', () => {
  it('a paid setup invoice ticks the setup fee, once', () => {
    expect(billingChange(blankSite('x'), { type: 'setup_paid' })).toEqual({ setupPaid: true });
    expect(billingChange(customer(), { type: 'setup_paid' })).toEqual({});
  });

  it('a subscription makes the site a customer on that plan, from a trial, a lapse or a take-down', () => {
    for (const status of ['preview', 'trial', 'paused', 'taken_down'] as const) {
      const row = { ...blankSite('x'), status, pausedAt: iso('2027-01-01'), billing: 'past_due' as const, pastDueSince: iso('2026-12-01') };
      expect(apply(row, billingChange(row, subscribed))).toMatchObject({
        status: 'customer',
        plan: 'shop',
        billing: 'active',
        stripeCustomerId: 'cus_1',
        stripeSubscriptionId: 'sub_1',
        pastDueSince: null,
        pausedAt: null,
      });
    }
  });

  it('a failed payment starts the lapse clock only for a paid-up subscription, and never restarts it', () => {
    const first = apply(customer(), billingChange(customer(), { type: 'payment_failed', at: iso('2027-01-03') }));
    expect(first).toMatchObject({ billing: 'past_due', pastDueSince: iso('2027-01-03'), status: 'customer' });
    // Stripe's later retries fail too: the first date stays.
    expect(billingChange(first, { type: 'payment_failed', at: iso('2027-01-10') })).toEqual({});
    // Billed by hand, or no subscription yet: a stray failure changes nothing, so it can never pause them.
    expect(billingChange(customer({ billing: '' }), { type: 'payment_failed', at: iso('2027-01-03') })).toEqual({});
    expect(billingChange({ ...blankSite('x'), status: 'trial' }, { type: 'payment_failed', at: iso('2027-01-03') })).toEqual({});
  });

  it('paying again clears the lapse and brings back a site that billing paused or took down', () => {
    const late = customer({ billing: 'past_due', pastDueSince: iso('2027-01-03') });
    expect(apply(late, billingChange(late, { type: 'payment_recovered' }))).toMatchObject({ billing: 'active', pastDueSince: null, status: 'customer' });
    for (const status of ['paused', 'taken_down'] as const) {
      const held = customer({ status, billing: 'past_due', pastDueSince: iso('2027-01-03'), pausedAt: iso('2027-01-17') });
      expect(apply(held, billingChange(held, { type: 'payment_recovered' }))).toMatchObject({ status: 'customer', billing: 'active', pausedAt: null });
    }
  });

  it('paying again does not undo a pause the owner made by hand', () => {
    const manual = customer({ status: 'paused', billing: 'past_due', pastDueSince: iso('2027-01-03'), pausedAt: null });
    expect(billingChange(manual, { type: 'payment_recovered' })).toEqual({ billing: 'active', pastDueSince: null });
    expect(billingChange(customer(), { type: 'payment_recovered' })).toEqual({});
  });

  it('a cancelled subscription pauses a customer and deletes nothing', () => {
    const t = apply(customer(), billingChange(customer(), { type: 'canceled', at: iso('2027-02-01') }));
    expect(t).toMatchObject({ billing: 'canceled', status: 'paused', pausedAt: iso('2027-02-01') });
    // A site already taken down stays taken down.
    const down = customer({ status: 'taken_down', pausedAt: iso('2027-01-01') });
    expect(billingChange(down, { type: 'canceled', at: iso('2027-02-01') })).toEqual({ billing: 'canceled', pastDueSince: null });
  });

  it('a payment after the cancellation does not bring the site back: the subscription it paid has ended', () => {
    // Stripe sends invoice.paid for the final invoice it left open at cancellation. That is not a resumption: coming
    // back would leave a site marked paid up that Stripe will never bill again (decided 2026-12-13).
    const cancelled = customer({ status: 'paused', billing: 'canceled', pausedAt: iso('2027-02-01') });
    expect(billingChange(cancelled, { type: 'payment_recovered' })).toEqual({});
    const down = customer({ status: 'taken_down', billing: 'canceled', pausedAt: iso('2027-01-01') });
    expect(billingChange(down, { type: 'payment_recovered' })).toEqual({});
    // A new subscription is the way back, from any state.
    expect(apply(cancelled, billingChange(cancelled, subscribed))).toMatchObject({ status: 'customer', billing: 'active', pausedAt: null, pastDueSince: null });
  });

  it('a cancellation only ends a subscription on record, so a customer billed by hand is never paused by one', () => {
    expect(billingChange(customer({ billing: '', stripeSubscriptionId: '' }), { type: 'canceled', at: iso('2027-02-01') })).toEqual({});
    expect(billingChange(customer({ billing: 'canceled' }), { type: 'canceled', at: iso('2027-02-01') })).toEqual({});
    expect(billingChange(customer({ billing: 'past_due', pastDueSince: iso('2027-01-03') }), { type: 'canceled', at: iso('2027-02-01') })).toMatchObject({ billing: 'canceled', status: 'paused' });
  });

  it('a plan change moves the plan only, never the status', () => {
    expect(billingChange(customer({ plan: 'site' }), { type: 'plan_changed', plan: 'shop' })).toEqual({ plan: 'shop' });
    expect(billingChange(customer({ plan: 'shop' }), { type: 'plan_changed', plan: 'shop' })).toEqual({});
    expect(billingChange(customer({ status: 'paused', plan: 'site' }), { type: 'plan_changed', plan: 'shop' })).toEqual({ plan: 'shop' });
  });

  it('applying any event twice gives the same row', () => {
    const events: BillingEvent[] = [{ type: 'setup_paid' }, subscribed, { type: 'payment_failed', at: iso('2027-01-03') }, { type: 'payment_recovered' }, { type: 'canceled', at: iso('2027-02-01') }];
    for (const e of events) {
      const once = apply(customer(), billingChange(customer(), e));
      expect(apply(once, billingChange(once, e))).toEqual(once);
    }
  });
});

describe('the lapse clock', () => {
  const failed = (day: string) => customer({ billing: 'past_due', pastDueSince: iso(day) });

  it('counts the grace, then asks for a pause on day 14', () => {
    expect(LAPSE_GRACE_DAYS).toBe(14);
    expect(lapseOf(customer(), at('2027-01-10'))).toMatchObject({ stage: 'none' });
    expect(lapseOf(failed('2027-01-03'), at('2027-01-03'))).toMatchObject({ stage: 'grace', daysPastDue: 0, graceLeft: 14 });
    expect(lapseOf(failed('2027-01-03'), at('2027-01-16'))).toMatchObject({ stage: 'grace', daysPastDue: 13, graceLeft: 1 });
    expect(lapseOf(failed('2027-01-03'), at('2027-01-17'))).toMatchObject({ stage: 'pause_due', daysPastDue: 14, graceLeft: 0 });
    expect(lapseChange(failed('2027-01-03'), at('2027-01-16'))).toEqual({});
    expect(lapseChange(failed('2027-01-03'), at('2027-01-17'))).toEqual({ status: 'paused', pausedAt: at('2027-01-17').toISOString() });
  });

  it('holds a paused site, then asks for a take-down once the hold has run out, deleting nothing', () => {
    // Decided 2026-12-09: a 14-day hold after the pause (the owner's choice, after being offered 30 and 60).
    expect(LAPSE_HOLD_DAYS).toBe(14);
    const paused = customer({ status: 'paused', billing: 'past_due', pastDueSince: iso('2027-01-03'), pausedAt: iso('2027-01-17') });
    const due = plusDays('2027-01-17', LAPSE_HOLD_DAYS); // 31 January
    expect(lapseOf(paused, at('2027-01-20'))).toMatchObject({ stage: 'held', holdLeft: LAPSE_HOLD_DAYS - 3 });
    expect(lapseChange(paused, plusDays('2027-01-17', LAPSE_HOLD_DAYS - 1))).toEqual({});
    expect(lapseOf(paused, due)).toMatchObject({ stage: 'takedown_due', holdLeft: 0 });
    expect(lapseChange(paused, due)).toEqual({ status: 'taken_down' });
    // Taken down is the end of the clock: no further change, and the row keeps everything it had.
    const down = apply(paused, lapseChange(paused, due));
    expect(lapseChange(down, at('2027-06-01'))).toEqual({});
    expect(down).toMatchObject({ client: paused.client, plan: 'shop', setupPaid: true, stripeCustomerId: 'cus_1' });
  });

  it('a cancellation is not a lapse: no clock runs against it, however long it has been paused', () => {
    const cancelled = customer({ status: 'paused', billing: 'canceled', pausedAt: iso('2027-02-01') });
    expect(lapseOf(cancelled, plusDays('2027-02-01', LAPSE_HOLD_DAYS))).toMatchObject({ stage: 'none', daysPastDue: 0, holdLeft: null });
    expect(lapseChange(cancelled, plusDays('2027-02-01', LAPSE_HOLD_DAYS - 1))).toEqual({});
    expect(lapseChange(cancelled, plusDays('2027-02-01', LAPSE_HOLD_DAYS))).toEqual({});
    expect(lapseChange(cancelled, plusDays('2027-02-01', 365))).toEqual({});
  });

  it('never touches a trial, a customer billed by hand, or a site the owner paused by hand', () => {
    for (const row of [
      { ...blankSite('x'), status: 'trial' as const },
      customer({ billing: '' }),
      customer({ status: 'paused', billing: '' }),
      customer({ status: 'paused', billing: 'past_due', pastDueSince: iso('2020-01-01'), pausedAt: null }),
    ]) {
      expect(lapseChange(row, at('2030-01-01'))).toEqual({});
    }
  });

  it('a payment during the grace stops the clock before it reaches a pause', () => {
    const late = failed('2027-01-03');
    const paid = apply(late, billingChange(late, { type: 'payment_recovered' }));
    expect(lapseChange(paid, at('2027-03-01'))).toEqual({});
  });
});

describe('pausing by hand', () => {
  const migrations = path.join(process.cwd(), 'migrations');
  const open = (...names: string[]) => {
    const sqlite = openMemoryDb();
    for (const n of names) sqlite.exec(readFileSync(path.join(migrations, n), 'utf8'));
    return sqlite;
  };
  const all = ['0063_hosted_sites.sql', '0065_billing.sql', '0066_billing_event_order.sql'];
  const now = at('2027-01-20');

  it('a customer whose payment failed: the pause starts the hold, and paying brings the site back', async () => {
    const sqlite = open(...all);
    sqlite.exec("UPDATE hosted_sites SET billing = 'past_due', past_due_since = '2027-01-03T12:00:00.000Z', stripe_subscription_id = 'sub_1' WHERE site_key = '3d4u'");
    await applyAction(d1(sqlite), '4u3d', 'pause', null, now);
    const paused = (await readLedger(d1(sqlite))).get('4u3d')!;
    expect(paused).toMatchObject({ status: 'paused', pausedAt: now.toISOString() });
    expect(lapseOf(paused, now)).toMatchObject({ stage: 'held', holdLeft: LAPSE_HOLD_DAYS });
    // Paying afterwards puts the site back, because billing is what paused it.
    expect({ ...paused, ...billingChange(paused, { type: 'payment_recovered' }) }).toMatchObject({ status: 'customer', billing: 'active', pausedAt: null });
  });

  it('a trial, or a customer who is paid up, is paused as before: no billing clock is started', async () => {
    const sqlite = open(...all);
    sqlite.exec("INSERT INTO hosted_sites (site_key, status) VALUES ('t', 'trial')");
    await applyAction(d1(sqlite), 't', 'pause', null, now);
    await applyAction(d1(sqlite), '4u3d', 'pause', null, now);
    const ledger = await readLedger(d1(sqlite));
    expect(ledger.get('t')).toMatchObject({ status: 'paused', pausedAt: null });
    expect(ledger.get('4u3d')).toMatchObject({ status: 'paused', pausedAt: null });
  });

  it('still works on a database from before migration 0065', async () => {
    const sqlite = open('0063_hosted_sites.sql');
    sqlite.exec("INSERT INTO hosted_sites (site_key, status) VALUES ('t', 'trial')");
    await applyAction(d1(sqlite), 't', 'pause', null, now);
    await applyAction(d1(sqlite), '4u3d', 'pause', null, now);
    expect((await readLedger(d1(sqlite))).get('t')).toMatchObject({ status: 'paused' });
    expect((await readLedger(d1(sqlite))).get('4u3d')).toMatchObject({ status: 'paused' });
  });

  it('making a cancelled site live by hand clears the date its pause began, and keeps the cancellation on record', async () => {
    const sqlite = open(...all);
    sqlite.exec("UPDATE hosted_sites SET status = 'paused', billing = 'canceled', paused_at = '2027-01-01T12:00:00.000Z', stripe_subscription_id = 'sub_1' WHERE site_key = '3d4u'");
    await applyAction(d1(sqlite), '4u3d', 'customer', null, now);
    // No subscription is billed, so billing stays 'canceled'; the row must not claim to be paused since the cancellation.
    expect((await readLedger(d1(sqlite))).get('4u3d')).toMatchObject({ status: 'customer', billing: 'canceled', pausedAt: null });
  });
});

describe('what the board says about payment trouble', () => {
  const late = (daysAgo: number) => customer({ billing: 'past_due', pastDueSince: new Date(at('2027-02-01').getTime() - daysAgo * 86_400_000).toISOString() });
  const now = at('2027-02-01');

  it('offers the payment reminder through the grace, then asks for a pause, then reports the hold', () => {
    expect(stageOf(late(3), now)).toMatchObject({ label: 'Payment failed 3 days ago', tone: 'warn', message: 'payment', next: expect.stringContaining('paused in 11 days') });
    expect(stageOf(late(13), now).next).toContain('paused in 1 day.');
    expect(stageOf(late(14), now)).toMatchObject({ label: 'Payment overdue by 0 days', tone: 'alert', message: 'payment' });
    // A paying customer's site does not check its status yet, so the board must not suggest pausing works on it.
    expect(stageOf(late(14), now).next).toContain('only records it');
    // The daily check does the pause overnight; the button is for doing it sooner.
    expect(stageOf(late(14), now).next).toContain('daily check pauses the site overnight');
    expect(stageOf(late(3), now).next).not.toContain('only records it');
    expect(stageOf(late(20), now).label).toBe('Payment overdue by 6 days');
    const held = customer({ status: 'paused', billing: 'past_due', pastDueSince: iso('2027-01-10'), pausedAt: iso('2027-01-25') });
    expect(stageOf(held, now)).toMatchObject({ label: 'Paused for non-payment, nothing deleted', tone: 'alert', message: null, next: expect.stringContaining(`Held for ${LAPSE_HOLD_DAYS - 7} more days`) });
    expect(stageOf({ ...held, pausedAt: iso('2026-12-01') }, now).next).toContain('daily check takes the site down overnight');
  });

  it('a cancelled site says it was cancelled: no payment wording, and no clock to count', () => {
    const cancelled = customer({ status: 'paused', billing: 'canceled', pausedAt: iso('2027-01-01') });
    const stage = stageOf(cancelled, now);
    expect(stage).toMatchObject({ label: 'Cancelled, nothing deleted', tone: 'quiet', message: null });
    // Every billing-pause state carries the "only records it" caveat while no customer site has BILLING = "live".
    expect(stage.next).toContain('This only records it');
    expect(stage.next).not.toMatch(/payment|non-payment|held|taken down|grace/i);
    // A year later it says exactly the same thing: there is no hold running out.
    expect(stageOf({ ...cancelled, pausedAt: iso('2026-01-01') }, now)).toEqual(stage);
  });

  it('says nothing about payment for a paid-up customer, a trial or a customer billed by hand', () => {
    for (const s of [customer(), customer({ billing: '' }), { ...blankSite('x'), status: 'trial' as const }]) expect(stageOf(s, now).message).not.toBe('payment');
  });

  it('the setup note links the hosting terms only when the page is public', () => {
    const base = { siteName: 'Test Candle Co', url: 'u', editorUrl: 'e', email: 'x', endsAt: null, plan: 'site' as const };
    expect(messageFor('setup', base)).not.toContain('hosting terms');
    const linked = messageFor('setup', { ...base, termsUrl: 'https://publish.lefthanddev.com/terms' });
    expect(linked).toContain('The hosting terms you’re agreeing to are here: https://publish.lefthanddev.com/terms');
    // ...between the invoice and the closing line, not after it.
    expect(linked.indexOf('hosting terms')).toBeGreaterThan(linked.indexOf('invoice'));
    expect(linked.indexOf('hosting terms')).toBeLessThan(linked.indexOf('Once it’s settled'));
  });

  it('the payment reminder names the date the site would be paused, and has a slot (or the link) for the card page', () => {
    const base = { siteName: 'Test Candle Co', url: 'u', editorUrl: 'e', email: 'x', endsAt: null, pastDueSince: iso('2027-01-10') };
    const slot = messageFor('payment', base);
    expect(slot).toContain('by January 24, 2027');
    expect(slot).toContain(CARD_LINK_PLACEHOLDER);
    expect(slot).toContain('Nothing is deleted');
    expect(slot).not.toContain(PASSWORD_PLACEHOLDER);
    expect(messageFor('payment', { ...base, links: { card: 'https://billing.stripe.com/p/session/x' } })).toContain('update your card here: https://billing.stripe.com/p/session/x');
  });
});

describe('the ledger columns (migration 0065)', () => {
  const migrations = path.join(process.cwd(), 'migrations');
  const run = (names: string[]) => {
    const sqlite = openMemoryDb();
    for (const n of names) sqlite.exec(readFileSync(path.join(migrations, n), 'utf8'));
    return sqlite;
  };

  it('starts every site with no subscription, and reads them back', async () => {
    const sqlite = run(['0063_hosted_sites.sql', '0065_billing.sql', '0066_billing_event_order.sql']);
    const row = (await readLedger(d1(sqlite))).get('4u3d');
    expect(row).toMatchObject({ billing: '', stripeCustomerId: '', stripeSubscriptionId: '', pastDueSince: null, pausedAt: null, billingEventAt: null, plan: 'shop', setupPaid: true });
  });

  it('still reads the ledger before the migration is applied', async () => {
    const sqlite = run(['0063_hosted_sites.sql']);
    expect((await readLedger(d1(sqlite))).get('4u3d')).toMatchObject({ billing: '', stripeSubscriptionId: '', pausedAt: null, billingEventAt: null });
  });

  it('refuses a billing state it does not know, and lists an event once', () => {
    const sqlite = run(['0063_hosted_sites.sql', '0065_billing.sql', '0066_billing_event_order.sql']);
    expect(() => sqlite.exec("UPDATE hosted_sites SET billing = 'maybe' WHERE site_key = '3d4u'")).toThrow();
    sqlite.exec("INSERT INTO billing_events (event_id) VALUES ('evt_1')");
    expect(() => sqlite.exec("INSERT INTO billing_events (event_id) VALUES ('evt_1')")).toThrow();
  });
});
