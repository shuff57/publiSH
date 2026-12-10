// The owner's Stripe calls (lib/billing-stripe.ts), run against a stand-in for Stripe: which calls are
// made in what order, with what, and what happens when Stripe says no. No network, no account.
import { describe, expect, it } from 'vitest';
import { HOSTING_MONTHLY, hostingPrice } from '@/lib/hosting-plans';
import {
  StripeError,
  createCardLink,
  createSetupInvoice,
  createSubscriptionLink,
  ensureCustomer,
  isStripeLink,
  parseDollars,
  stripeMode,
  type StripeOpts,
} from '@/lib/billing-stripe';

const KEY = 'sk_test_' + 'a'.repeat(24);
const NOW = new Date('2027-01-05T12:00:00Z');

interface Call {
  path: string;
  form: Record<string, string>;
  headers: Record<string, string>;
}
/** A Stripe that answers by path: `answers[path]` is a body, or a [status, body] pair for a failure. */
function fakeStripe(answers: Record<string, unknown>) {
  const calls: Call[] = [];
  const fetchImpl = (async (url: RequestInfo | URL, init?: RequestInit) => {
    const path = String(url).replace('https://api.stripe.com/v1', '');
    calls.push({ path, form: Object.fromEntries(new URLSearchParams(String(init?.body))), headers: init?.headers as Record<string, string> });
    const a = answers[path] ?? answers[path.replace(/\/in_[a-z0-9]+\//, '/{id}/')];
    if (Array.isArray(a)) return new Response(JSON.stringify(a[1]), { status: a[0] });
    return new Response(JSON.stringify(a ?? { error: { message: `no answer for ${path}` } }), { status: a ? 200 : 404 });
  }) as typeof fetch;
  const o: StripeOpts = { key: KEY, fetchImpl, now: NOW };
  return { o, calls };
}

describe('the small helpers', () => {
  it('tells test from live from a key it does not know', () => {
    expect(stripeMode('sk_test_abc')).toBe('test');
    expect(stripeMode('rk_live_abc')).toBe('live');
    for (const bad of [undefined, '', 'pk_test_abc', 'whsec_abc', 'sk_abc']) expect(stripeMode(bad)).toBeNull();
  });

  it('reads dollars into cents, and refuses what it cannot read', () => {
    expect(parseDollars('250')).toBe(25000);
    expect(parseDollars('$1,500.50')).toBe(150050);
    expect(parseDollars('12.5')).toBe(1250);
    expect(parseDollars(' 99.99 ')).toBe(9999);
    for (const bad of ['', '0', '0.00', '-5', 'abc', '1e3', '10,00', '12.345', '10000.01', '$']) expect(parseDollars(bad), bad).toBeNull();
    expect(parseDollars('10000')).toBe(1_000_000);
  });

  it('only counts Stripe’s own pages as links', () => {
    expect(isStripeLink('https://invoice.stripe.com/i/acct_1/test_abc')).toBe(true);
    expect(isStripeLink('https://checkout.stripe.com/c/pay/cs_test_1')).toBe(true);
    expect(isStripeLink('https://billing.stripe.com/p/session/test_1')).toBe(true);
    for (const bad of ['http://checkout.stripe.com/x', 'https://stripe.com.evil.example/x', 'https://evil.example/https://checkout.stripe.com', 'javascript:alert(1)', 'not a url', '']) expect(isStripeLink(bad), bad).toBe(false);
  });

  it('prices hosting from one place: the yearly price is ten months', () => {
    expect(HOSTING_MONTHLY).toEqual({ site: 19, shop: 39 });
    expect([hostingPrice('site', 'month'), hostingPrice('site', 'year'), hostingPrice('shop', 'month'), hostingPrice('shop', 'year')]).toEqual([19, 190, 39, 390]);
  });
});

describe('the customer', () => {
  it('keeps the one on record without asking Stripe', async () => {
    const { o, calls } = fakeStripe({});
    expect(await ensureCustomer(o, { siteKey: 'testcandles', name: 'Test Candle', email: 'a@b.co', existingId: 'cus_old' })).toBe('cus_old');
    expect(calls).toHaveLength(0);
  });

  it('makes one carrying the site key, and signs the call with the key', async () => {
    const { o, calls } = fakeStripe({ '/customers': { id: 'cus_new' } });
    expect(await ensureCustomer(o, { siteKey: 'testcandles', name: 'Test Candle Co\nExtra', email: 'a@b.co', existingId: '' })).toBe('cus_new');
    expect(calls[0].form).toMatchObject({ name: 'Test Candle Co Extra', email: 'a@b.co', 'metadata[site_key]': 'testcandles' });
    expect(calls[0].headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(calls[0].headers['Idempotency-Key']).toBeTruthy();
  });
});

describe('the setup invoice', () => {
  const answers = { '/invoices': { id: 'in_draft1' }, '/invoiceitems': { id: 'ii_1' }, '/invoices/{id}/finalize': { id: 'in_draft1', hosted_invoice_url: 'https://invoice.stripe.com/i/acct_1/test_abc' } };
  const args = { customerId: 'cus_1', siteKey: 'testcandles', siteName: 'Test Candle Co', amountCents: 25000 };

  it('makes a draft first, adds the fee to that draft, then finalises it', async () => {
    const { o, calls } = fakeStripe(answers);
    expect(await createSetupInvoice(o, args)).toEqual({ invoiceId: 'in_draft1', url: 'https://invoice.stripe.com/i/acct_1/test_abc' });
    expect(calls.map((c) => c.path)).toEqual(['/invoices', '/invoiceitems', '/invoices/in_draft1/finalize']);
    // The draft takes no loose items from before, is paid on Stripe's page, and is tagged so the webhook knows it.
    expect(calls[0].form).toMatchObject({ customer: 'cus_1', collection_method: 'send_invoice', pending_invoice_items_behavior: 'exclude', 'metadata[site_key]': 'testcandles', 'metadata[kind]': 'setup' });
    // The fee goes on THAT invoice, in cents.
    expect(calls[1].form).toMatchObject({ invoice: 'in_draft1', customer: 'cus_1', amount: '25000', currency: 'usd', description: 'Setup for Test Candle Co' });
  });

  it('names the hosting terms in the invoice footer only when it is given the address', async () => {
    const without = fakeStripe(answers);
    await createSetupInvoice(without.o, args);
    expect(without.calls[0].form.footer).toBeUndefined();
    const withTerms = fakeStripe(answers);
    await createSetupInvoice(withTerms.o, { ...args, termsUrl: 'https://publish.lefthanddev.com/terms' });
    expect(withTerms.calls[0].form.footer).toBe('Hosting terms: https://publish.lefthanddev.com/terms');
  });

  it('asks Stripe the same question twice the same way within ten minutes, so a double click makes one invoice', async () => {
    const a = fakeStripe(answers);
    const b = fakeStripe(answers);
    await createSetupInvoice(a.o, args);
    await createSetupInvoice({ ...b.o, now: new Date(NOW.getTime() + 5 * 60_000) }, args);
    expect(b.calls.map((c) => c.headers['Idempotency-Key'])).toEqual(a.calls.map((c) => c.headers['Idempotency-Key']));
    // A different amount is a different question.
    const c = fakeStripe(answers);
    await createSetupInvoice(c.o, { ...args, amountCents: 30000 });
    expect(c.calls[0].headers['Idempotency-Key']).not.toBe(a.calls[0].headers['Idempotency-Key']);
  });

  it('stops if adding the fee fails, so nothing is finalised and nothing can be charged', async () => {
    const { o, calls } = fakeStripe({ ...answers, '/invoiceitems': [400, { error: { message: 'Amount too large' } }] });
    await expect(createSetupInvoice(o, args)).rejects.toMatchObject({ detail: 'Amount too large', status: 400 });
    expect(calls.map((c) => c.path)).toEqual(['/invoices', '/invoiceitems']);
  });

  it('refuses an invoice with no payment page', async () => {
    const { o } = fakeStripe({ ...answers, '/invoices/{id}/finalize': { id: 'in_draft1' } });
    await expect(createSetupInvoice(o, args)).rejects.toBeInstanceOf(StripeError);
  });
});

describe('the subscription link', () => {
  const answers = { '/checkout/sessions': { id: 'cs_test_1', url: 'https://checkout.stripe.com/c/pay/cs_test_1' } };
  const args = { customerId: 'cus_1', siteKey: 'testcandles', siteName: 'Test Candle Co', plan: 'shop' as const, interval: 'year' as const, returnUrl: 'https://publish.lefthanddev.com/pricing' };

  it('is a subscription at the plan’s price, and puts site and plan where Stripe copies them onto the subscription', async () => {
    const { o, calls } = fakeStripe(answers);
    expect(await createSubscriptionLink(o, args)).toEqual({ sessionId: 'cs_test_1', url: 'https://checkout.stripe.com/c/pay/cs_test_1' });
    expect(calls[0].form).toMatchObject({
      mode: 'subscription',
      customer: 'cus_1',
      client_reference_id: 'testcandles',
      'line_items[0][price_data][unit_amount]': '39000',
      'line_items[0][price_data][recurring][interval]': 'year',
      'line_items[0][price_data][currency]': 'usd',
      // The webhook (lib/billing-events.ts) finds the site and plan by exactly these.
      'subscription_data[metadata][site_key]': 'testcandles',
      'subscription_data[metadata][plan]': 'shop',
      success_url: 'https://publish.lefthanddev.com/pricing?thanks=1',
      cancel_url: 'https://publish.lefthanddev.com/pricing',
    });
    expect(calls[0].form['line_items[0][price_data][product_data][name]']).toContain('Shop plan');
  });

  it('puts the hosting terms above the Subscribe button only when given the address', async () => {
    const without = fakeStripe(answers);
    await createSubscriptionLink(without.o, args);
    expect(Object.keys(without.calls[0].form).some((k) => k.startsWith('custom_text'))).toBe(false);
    const withTerms = fakeStripe(answers);
    await createSubscriptionLink(withTerms.o, { ...args, termsUrl: 'https://publish.lefthanddev.com/terms' });
    expect(withTerms.calls[0].form['custom_text[submit][message]']).toBe('By subscribing you agree to the hosting terms: https://publish.lefthanddev.com/terms');
  });

  it('charges the monthly price for monthly', async () => {
    const { o, calls } = fakeStripe(answers);
    await createSubscriptionLink(o, { ...args, plan: 'site', interval: 'month' });
    expect(calls[0].form['line_items[0][price_data][unit_amount]']).toBe('1900');
  });
});

describe('the card link', () => {
  it('opens Stripe’s portal for the customer and comes back to publiSH', async () => {
    const { o, calls } = fakeStripe({ '/billing_portal/sessions': { url: 'https://billing.stripe.com/p/session/test_1' } });
    expect(await createCardLink(o, { customerId: 'cus_1', returnUrl: 'https://publish.lefthanddev.com/pricing' })).toEqual({ url: 'https://billing.stripe.com/p/session/test_1' });
    expect(calls[0].form).toEqual({ customer: 'cus_1', return_url: 'https://publish.lefthanddev.com/pricing' });
  });
});

describe('when Stripe says no', () => {
  it('reports Stripe’s own words, and never the key', async () => {
    const { o } = fakeStripe({ '/customers': [401, { error: { message: `Invalid API Key provided: ${KEY}` } }] });
    const err = await ensureCustomer(o, { siteKey: 'x', name: 'x', email: 'a@b.co', existingId: '' }).catch((e: Error) => e);
    expect(err).toBeInstanceOf(StripeError);
    expect((err as StripeError).status).toBe(401);
    expect((err as StripeError).detail).toBe('Invalid API Key provided: [key]');
    expect((err as StripeError).message).not.toContain(KEY);
  });

  it('shortens a very long message', async () => {
    const { o } = fakeStripe({ '/customers': [400, { error: { message: 'x'.repeat(2000) } }] });
    const err = await ensureCustomer(o, { siteKey: 'x', name: 'x', email: 'a@b.co', existingId: '' }).catch((e: Error) => e);
    expect((err as StripeError).detail).toHaveLength(300);
  });

  it('copes with an answer that is not JSON', async () => {
    const o: StripeOpts = { key: KEY, fetchImpl: (async () => new Response('<html>bad gateway</html>', { status: 502 })) as typeof fetch };
    await expect(ensureCustomer(o, { siteKey: 'x', name: 'x', email: 'a@b.co', existingId: '' })).rejects.toMatchObject({ status: 502, detail: 'no details' });
  });
});
